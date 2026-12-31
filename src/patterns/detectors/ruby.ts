import { instanceProperties } from "../../classifier/instance-group";
import type { PatternContext } from "../engine";
import type { UnifiedPatternConfig } from "../config";
import type { RawFinding } from "../../core/types/detection";
import type { RuleProvenance } from "../../core/types/provenance";
import { regexRuleField } from "../../rules/provenance";
import { detectRailsRouteGroups } from "./ruby-routes";

function sourceOf(ctx: PatternContext): string {
  return ctx.strippedContent ?? ctx.file.content ?? "";
}

function normalizedPathOf(ctx: PatternContext): string {
  return (ctx.normalizedPath ?? ctx.file.path).replace(/\\/g, "/");
}

function pathMatches(
  normalizedPath: string,
  regex: RegExp | undefined,
): boolean {
  if (!regex) return true;
  return regex.test(normalizedPath);
}

function pushLineFinding(
  findings: RawFinding[],
  ctx: PatternContext,
  opts: {
    pattern: RawFinding["pattern"];
    name: string;
    confidence: number;
    lineIndex: number;
    lineText: string;
    properties?: Record<string, unknown>;
    rules?: RuleProvenance;
  },
): void {
  findings.push({
    pattern: opts.pattern,
    name: opts.name,
    confidence: opts.confidence,
    location: {
      filePath: ctx.file.path,
      startLine: opts.lineIndex + 1,
      endLine: opts.lineIndex + 1,
      code: opts.lineText.trim(),
    },
    ...(opts.rules ?? {}),
    properties: { ...(opts.properties ?? {}) },
  });
}

export function detectRubyDatabaseYmlPatterns(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  return detectRubyDatabaseYmlFromConfig(ctx, config);
}

export function detectRubyDatabaseYmlFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  const normalizedPath = normalizedPathOf(ctx);
  const dbYml = config.ruby.databaseYml;
  if (!pathMatches(normalizedPath, dbYml.filePathRegex)) return [];

  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];
  let currentDatabaseName: string | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i];
    const dbNameMatch = dbYml.databaseNameRegex.exec(text);
    if (dbNameMatch) {
      currentDatabaseName = dbNameMatch[1];
    }

    const adapterMatch = dbYml.adapterRegex.exec(text);
    if (!adapterMatch) continue;

    const adapter = adapterMatch[1].toLowerCase();
    const databaseType = dbYml.drivers[adapter] ?? "sql";

    let databaseName = currentDatabaseName;
    if (!databaseName) {
      for (let j = Math.max(0, i - 6); j < i; j += 1) {
        const prior = dbYml.databaseNameRegex.exec(lines[j]);
        if (prior) databaseName = prior[1];
      }
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j += 1) {
        const next = dbYml.databaseNameRegex.exec(lines[j]);
        if (next) {
          databaseName = next[1];
          break;
        }
      }
    }

    findings.push({
      pattern: dbYml.patternId,
      name: databaseName ?? adapter,
      confidence: dbYml.confidence,
      location: {
        filePath: ctx.file.path,
        startLine: i + 1,
        endLine: i + 1,
        code: text.trim(),
      },
      ...regexRuleField(
        dbYml.adapterRegex,
        databaseName ? dbYml.databaseNameRegex : undefined,
      ),
      properties: {
        client: databaseName ?? adapter,
        databaseType,
        adapter,
        framework: "rails",
      },
    });
  }

  return findings;
}

export function detectRubyRoutesFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "ruby") return [];

  const normalizedPath = normalizedPathOf(ctx);
  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const fw of config.ruby.routes.frameworks) {
    if (!pathMatches(normalizedPath, fw.filePathRegex)) continue;
    // One finding per route statement, each with the controller it belongs to (components round 1).
    findings.push(...detectRailsRouteGroups(ctx, fw, lines));
  }

  return findings;
}

export function detectRubyAuthFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "ruby") return [];

  const normalizedPath = normalizedPathOf(ctx);
  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];

  // The class a finding sits in, so that every finding of the strategy that a class declares (bcrypt calls next to
  // has_secure_password) joins that class's auth service.
  const classOfFinding = new Map<RawFinding, string>();
  const declared = new Set<string>();

  // The class that each line sits in, read with the class rules of every auth library.
  const classAtLine: Array<string | undefined> = [];
  let openClass: string | undefined;
  for (const text of lines) {
    for (const lib of config.ruby.auth.libraries) {
      for (const scope of lib.classScopeRegexes) {
        const opened = scope.exec(text)?.[1];
        if (opened) openClass = opened;
      }
    }
    classAtLine.push(openClass);
  }

  for (const lib of config.ruby.auth.libraries) {
    if (lib.filePathRegex && !pathMatches(normalizedPath, lib.filePathRegex)) {
      continue;
    }

    for (let i = 0; i < lines.length; i += 1) {
      const text = lines[i];
      const currentClass = classAtLine[i];
      const matchedRegex = lib.contentRegexes.find((regex) => regex.test(text));
      if (!matchedRegex) continue;
      // The credentials of a model are its own auth service: two models with `devise` are two auth strategies.
      const perClass = currentClass !== undefined && lib.perClassRegexes.some((regex) => regex.test(text));

      pushLineFinding(findings, ctx, {
        pattern: lib.patternId,
        name: lib.id,
        confidence: lib.confidence,
        lineIndex: i,
        lineText: text,
        rules: regexRuleField(matchedRegex),
        properties: {
          framework: "rails",
          ...(lib.strategy ? { strategy: lib.strategy } : {}),
        },
      });
      const finding = findings[findings.length - 1]!;
      if (currentClass !== undefined && lib.strategy) {
        classOfFinding.set(finding, currentClass);
        if (perClass) declared.add(`${currentClass}::${lib.strategy}`);
      }
    }
  }

  for (const [finding, className] of classOfFinding) {
    const strategy = finding.properties?.strategy;
    if (typeof strategy === "string" && declared.has(`${className}::${strategy}`)) {
      Object.assign(finding.properties ?? {}, instanceProperties({ key: `${ctx.file.path}::${className}`, name: className }));
    }
  }

  return findings;
}

export function detectRubyCacheFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "ruby") return [];

  const normalizedPath = normalizedPathOf(ctx);
  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const client of config.ruby.cache.clients) {
    if (
      client.filePathRegex &&
      !pathMatches(normalizedPath, client.filePathRegex)
    ) {
      continue;
    }

    for (let i = 0; i < lines.length; i += 1) {
      const text = lines[i];
      const matchedRegex = client.contentRegexes.find((regex) =>
        regex.test(text),
      );
      if (!matchedRegex) continue;

      pushLineFinding(findings, ctx, {
        pattern: client.patternId,
        name: client.id,
        confidence: client.confidence,
        lineIndex: i,
        lineText: text,
        rules: regexRuleField(matchedRegex),
        properties: {
          client: client.databaseType,
          databaseType: client.databaseType,
          framework: "rails",
          ...(client.componentSubType
            ? { componentSubType: client.componentSubType }
            : {}),
        },
      });
    }
  }

  return findings;
}

export function detectRubyServicesFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "ruby") return [];

  const normalizedPath = normalizedPathOf(ctx);
  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const svc of config.ruby.services) {
    if (!pathMatches(normalizedPath, svc.filePathRegex)) continue;

    for (let i = 0; i < lines.length; i += 1) {
      const text = lines[i];
      const match = svc.classRegex.exec(text);
      if (!match) continue;

      const className = match[1];
      pushLineFinding(findings, ctx, {
        pattern: svc.patternId,
        name: className,
        confidence: svc.confidence,
        lineIndex: i,
        lineText: text,
        rules: regexRuleField(svc.classRegex),
        properties: {
          framework: "rails",
          ...(svc.componentSubType
            ? { componentSubType: svc.componentSubType }
            : {}),
        },
      });
    }
  }

  return findings;
}

export function detectRubyExternalApisFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "ruby") return [];

  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const client of config.ruby.externalApis.httpClients) {
    for (let i = 0; i < lines.length; i += 1) {
      const text = lines[i];
      const matchedRegexes = client.contentRegexes.filter((regex) =>
        regex.test(text),
      );
      if (matchedRegexes.length === 0) continue;

      const url = client.urlRegex.exec(text)?.[1];
      if (!url) continue;
      pushLineFinding(findings, ctx, {
        pattern: client.patternId,
        name: `${client.clientName} ${url}`,
        confidence: client.confidence,
        lineIndex: i,
        lineText: text,
        rules: regexRuleField(...matchedRegexes, client.urlRegex),
        properties: {
          client: client.clientName,
          httpClient: client.id,
          url,
        },
      });
    }
  }

  return findings;
}

export function detectRubyDatabaseConnectionsFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "ruby") return [];

  return [...detectRubyCacheFromConfig(ctx, config)];
}
