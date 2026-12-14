import type { PatternContext } from "../engine";
import { CALL_SHAPES, callNamesRegex } from "../../rules/call-names";
import type { UnifiedPatternConfig } from "../config";
import { defaultServiceNameFromLiteralPublicUrl } from "../../classifier/external-url-third-party";
import type { RawFinding } from "../../core/types/detection";
import { regexRuleField, ruleIdField } from "../../rules/provenance";
import {
  buildThirdPartyUrlHostPatterns,
  createLocationFromLine,
  dedupeLocations,
  findLineMatches,
  inferServiceFromUrl,
  locationsForContentRegexes,
  locationsForMatchingImports,
  sourceOf,
  spansOrFileStart,
} from "./helpers";
import { apiGroupOfFile, apiGroupOfName, firstResourceSegment, joinPaths, receiverBefore } from "./route-groups";

/**
 * Match a Go import path against a configured path, exactly or as a path
 * prefix. The prefix rule is what makes module major versions and
 * sub-packages work: `github.com/jackc/pgx` matches
 * `github.com/jackc/pgx/v5/pgxpool`.
 */
function importMatchesPath(importPath: string, want: string): boolean {
  if (!want) return false;
  return importPath === want || importPath.startsWith(`${want}/`);
}

function hasAnyImport(ctx: PatternContext, paths: string[]): boolean {
  return importLocations(ctx, paths).length > 0;
}

function importLocations(ctx: PatternContext, paths: string[]) {
  if (paths.length === 0) return [];
  return locationsForMatchingImports(ctx.file, ctx.imports, (imp) =>
    paths.some((want) => importMatchesPath(imp.module, want)),
  );
}

function callNameLineRegex(callNames: string[]): RegExp {
  return callNamesRegex(callNames, CALL_SHAPES.go);
}

const callNameRegex = callNameLineRegex;

export function detectGoDatabaseConnectionsFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "go") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const db of config.go.dbClients) {
    const hasImport = hasAnyImport(ctx, db.importPaths);
    const hasCall =
      db.callNames.length > 0 && callNameLineRegex(db.callNames).test(content);

    if (!hasImport && !hasCall) continue;

    let emitted = false;

    if (db.callNames.length > 0) {
      const regex = callNameLineRegex(db.callNames);
      for (const { line, match } of findLineMatches(content, regex)) {
        emitted = true;
        findings.push({
          pattern: db.patternId,
          name: db.id,
          confidence: db.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          properties: {
            client: db.id,
            databaseType: db.databaseType,
          },
        });
      }
    }

    if (!emitted) {
      for (const location of spansOrFileStart(
        ctx.file,
        importLocations(ctx, db.importPaths),
      )) {
        findings.push({
          pattern: db.patternId,
          name: db.id,
          confidence: db.confidence,
          location,
          properties: {
            client: db.id,
            databaseType: db.databaseType,
          },
        });
      }
    }
  }

  // `database/sql` names its engine in the first argument of sql.Open.
  const sqlOpen = config.go.sqlOpen;
  if (sqlOpen) {
    const lines = content.split(/\r?\n/);
    const seenDrivers = new Set<string>();

    for (let i = 0; i < lines.length; i += 1) {
      const match = sqlOpen.regex.exec(lines[i]);
      if (!match) continue;

      const driver = (match[1] ?? "").trim();
      if (!driver || seenDrivers.has(driver)) continue;
      seenDrivers.add(driver);

      const databaseType =
        sqlOpen.drivers[driver.toLowerCase()] ?? sqlOpen.defaultDatabaseType;

      findings.push({
        pattern: sqlOpen.patternId,
        name: `${sqlOpen.name}:${driver}`,
        confidence: sqlOpen.confidence,
        location: {
          filePath: ctx.file.path,
          startLine: i + 1,
          endLine: i + 1,
          code: lines[i].trim(),
        },
        ...regexRuleField(sqlOpen.regex),
        properties: {
          client: sqlOpen.name,
          databaseType,
          driver,
        },
      });
    }
  }

  return findings;
}

export function detectGoAuthFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "go") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const lib of config.go.auth.libraries) {
    const hasImport = hasAnyImport(ctx, lib.importPaths);
    const hasCall =
      lib.callNames.length > 0 && callNameLineRegex(lib.callNames).test(content);
    const matchesContent =
      lib.contentRegexes.length > 0 &&
      lib.contentRegexes.some((re) => re.test(content));

    if (!hasImport && !hasCall && !matchesContent) continue;

    let emitted = false;

    for (const regex of lib.contentRegexes) {
      for (const { line, match } of findLineMatches(content, regex)) {
        emitted = true;
        findings.push({
          pattern: lib.patternId,
          name: lib.id,
          confidence: lib.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          ...regexRuleField(regex),
          properties: {
            ...(lib.strategy ? { strategy: lib.strategy } : {}),
          },
        });
      }
    }

    if (lib.callNames.length > 0) {
      const regex = callNameLineRegex(lib.callNames);
      for (const { line, match } of findLineMatches(content, regex)) {
        emitted = true;
        findings.push({
          pattern: lib.patternId,
          name: lib.id,
          confidence: lib.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          properties: {
            ...(lib.strategy ? { strategy: lib.strategy } : {}),
          },
        });
      }
    }

    if (!emitted) {
      for (const location of spansOrFileStart(
        ctx.file,
        importLocations(ctx, lib.importPaths),
      )) {
        findings.push({
          pattern: lib.patternId,
          name: lib.id,
          confidence: lib.confidence,
          location,
          properties: {
            ...(lib.strategy ? { strategy: lib.strategy } : {}),
          },
        });
      }
    }
  }

  return findings;
}

export function detectGoEnvAndConfigFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "go") return [];

  const envCfg = config.go.envConfig;
  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  if (envCfg.envVariable) {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = envCfg.envVariable.regex.exec(line);
      if (!match) continue;

      const key = match[1];
      findings.push({
        pattern: envCfg.envVariable.patternId,
        name: key ? `os.Getenv(${key})` : "env_variable",
        confidence: envCfg.envVariable.confidence,
        location: {
          filePath: ctx.file.path,
          startLine: i + 1,
          endLine: i + 1,
          code: line.trim(),
        },
        ...regexRuleField(envCfg.envVariable.regex),
        properties: key ? { key } : {},
      });
    }
  }

  if (envCfg.configLoaders) {
    for (const loader of envCfg.configLoaders.loaders) {
      const hasImport = hasAnyImport(ctx, loader.importPaths);
      const hasCall =
        loader.callNames.length > 0 &&
        callNameRegex(loader.callNames).test(content);

      if (!hasImport && !hasCall) continue;

      const callLocations =
        loader.callNames.length > 0
          ? locationsForContentRegexes(ctx.file, content, [
              callNameRegex(loader.callNames),
            ])
          : [];

      for (const location of spansOrFileStart(
        ctx.file,
        dedupeLocations([
          ...importLocations(ctx, loader.importPaths),
          ...callLocations,
        ]),
      )) {
        findings.push({
          pattern: envCfg.configLoaders.patternId,
          name: loader.id,
          confidence: envCfg.configLoaders.confidence,
          location,
          properties: {},
        });
      }
    }
  }

  if (envCfg.configFile) {
    const normalizedPath = (ctx.normalizedPath ?? ctx.file.path).toLowerCase();
    if (envCfg.configFile.fileNameRegex.test(normalizedPath)) {
      findings.push({
        pattern: envCfg.configFile.patternId,
        name: envCfg.configFile.name,
        confidence: envCfg.configFile.confidence,
        location: {
          filePath: ctx.file.path,
          startLine: 1,
          endLine: 1,
        },
        ...regexRuleField(envCfg.configFile.fileNameRegex),
        properties: {},
      });
    }
  }

  return findings;
}

function indentOf(raw: string): number {
  let n = 0;
  while (n < raw.length && (raw[n] === " " || raw[n] === "\t")) n += 1;
  return n;
}

/**
 * The path prefix that each line of a Go file sits under: the routes of a `r.Route("/users", func(r) { ... })`
 * block (found by indentation, as gofmt writes it), and the variables that hold a group
 * (`users := api.Group("/users")`, `sub := r.PathPrefix("/x").Subrouter()`). The rules of the pack
 * say what a block and a group declaration look like.
 */
function goRoutePrefixes(
  lines: readonly string[],
  kinds: Record<string, RegExp[]>,
): { blockPrefixAt(lineIndex: number): string; variablePrefix(variable: string | undefined): string } {
  const variables = new Map<string, string>();
  const blockPrefixes: string[] = new Array(lines.length).fill("");
  const stack: Array<{ indent: number; prefix: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]!;
    if (!raw.trim()) {
      blockPrefixes[i] = stack.length > 0 ? stack[stack.length - 1]!.prefix : "";
      continue;
    }
    const indent = indentOf(raw);
    while (stack.length > 0 && indent <= stack[stack.length - 1]!.indent) stack.pop();
    blockPrefixes[i] = stack.length > 0 ? stack[stack.length - 1]!.prefix : "";
    const text = raw.trim();
    for (const regex of kinds["group_block"] ?? []) {
      const prefix = regex.exec(text)?.[1];
      if (prefix === undefined) continue;
      stack.push({ indent, prefix: joinPaths(blockPrefixes[i]!, prefix) });
      break;
    }
    for (const regex of kinds["group_declaration"] ?? []) {
      const declared = regex.exec(text);
      if (!declared?.[1] || declared[3] === undefined) continue;
      const parent = variables.get(declared[2] ?? "") ?? "";
      variables.set(declared[1], joinPaths(joinPaths(blockPrefixes[i]!, parent), declared[3]));
      break;
    }
  }
  return {
    blockPrefixAt: (lineIndex) => blockPrefixes[lineIndex] ?? "",
    variablePrefix: (variable) => (variable ? variables.get(variable) ?? "" : ""),
  };
}

export function detectGoRoutesFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "go") return [];

  const lines = sourceOf(ctx).split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const fw of config.go.routes.frameworks) {
    const supportsFramework =
      fw.importPaths.length === 0 || hasAnyImport(ctx, fw.importPaths);
    if (!supportsFramework) continue;

    const prefixes = goRoutePrefixes(lines, fw.routeKindRegexes);
    for (const routeRegex of fw.routeRegexes) {
      if (routeRegex.routeKind !== undefined) continue;
      for (let i = 0; i < lines.length; i += 1) {
        const text = lines[i].trim();
        if (!text) continue;

        const match = routeRegex.regex.exec(text);
        if (!match) continue;

        const rawMethod =
          routeRegex.methodGroup != null
            ? match[routeRegex.methodGroup]
            : routeRegex.defaultMethod;
        const method = rawMethod ? rawMethod.toUpperCase() : undefined;
        const routePath =
          routeRegex.pathGroup != null ? match[routeRegex.pathGroup] : undefined;

        const name = method
          ? `${method} ${routePath ?? ""}`.trim()
          : `${fw.id.toUpperCase()}_ROUTE ${routePath ?? ""}`.trim();

        // One API per resource: the first path segment under the group prefixes of the block and the
        // group variable. A route with no segment (a root path) belongs to the API of its file.
        const fullPath = joinPaths(
          joinPaths(prefixes.blockPrefixAt(i), prefixes.variablePrefix(receiverBefore(text, match.index))),
          routePath ?? "",
        );
        const resource = routePath !== undefined ? firstResourceSegment(fullPath) : undefined;
        const group = routePath === undefined ? {} : resource ? apiGroupOfName("go", resource) : apiGroupOfFile(ctx.file.path);

        findings.push({
          pattern: fw.patternId,
          name,
          confidence: fw.confidence,
          location: {
            filePath: ctx.file.path,
            startLine: i + 1,
            endLine: i + 1,
            code: text,
          },
          ...regexRuleField(routeRegex.regex),
          properties: {
            framework: fw.id,
            httpMethods: method ? [method] : [],
            ...(routePath ? { path: routePath } : {}),
            ...group,
          },
        });
      }
    }
  }

  return findings;
}

export function detectGoServerlessHandlersFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "go") return [];

  const calls = ctx.moduleLevelCalls ?? [];
  const findings: RawFinding[] = [];

  for (const handler of config.go.serverless.handlers) {
    const hasImport = hasAnyImport(ctx, handler.importPaths);
    if (!hasImport) continue;

    for (const call of calls) {
      const callee = call.callee ?? "";
      if (!handler.callNames.some((name) => callee === name)) continue;

      findings.push({
        pattern: handler.patternId,
        name: `${handler.id} ${callee}`,
        confidence: handler.confidence,
        location: call.location,
        properties: {
          framework: handler.id,
          handler: callee,
        },
      });
    }
  }

  return findings;
}

export function detectGoExternalApisFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "go") return [];

  const calls = ctx.moduleLevelCalls ?? [];
  if (calls.length === 0) return [];

  const findings: RawFinding[] = [];
  const urlHostPatterns = buildThirdPartyUrlHostPatterns(config);

  for (const client of config.go.externalApis.httpClients) {
    const supportsClient =
      client.importPaths.length === 0 || hasAnyImport(ctx, client.importPaths);
    if (!supportsClient) continue;

    for (const call of calls) {
      const callee = call.callee ?? "";
      const matchesCallName = client.callNames.some((name) => callee === name);
      const matchesSuffix = client.callNameSuffixes.some((suffix) =>
        callee.endsWith(suffix),
      );
      if (!matchesCallName && !matchesSuffix) continue;

      const snippet = call.argumentsSnippet ?? "";
      const match = client.urlRegex.exec(snippet);
      const url = match?.[1];

      const hostService = inferServiceFromUrl(url, urlHostPatterns);
      const serviceName =
        hostService?.serviceName ??
        defaultServiceNameFromLiteralPublicUrl(url) ??
        client.clientName;

      findings.push({
        pattern: client.patternId,
        name: `${client.clientName}_call`,
        confidence: client.confidence,
        location: call.location,
        ...ruleIdField(hostService?.ruleId),
        properties: {
          ...(url ? { url } : {}),
          ...(serviceName ? { serviceName } : {}),
        },
      });
    }
  }

  return findings;
}
