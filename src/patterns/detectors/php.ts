import type { PatternContext } from "../engine";
import { regexRuleField, ruleIdField } from "../../rules/provenance";
import { normalizePhpCallee, phpCallNamesRegex } from "../../rules/call-names";
import type { UnifiedPatternConfig } from "../config";
import type { PhpRouteFrameworkConfig, PhpRouteRegex } from "../../analyzers/php/php-rules";
import { apiGroupDisplayName, apiGroupProperties } from "../../classifier/api-group";
import { detectorSignals } from "./detector-signals";
import { defaultServiceNameFromLiteralPublicUrl } from "../../classifier/external-url-third-party";
import type { RawFinding } from "../../core/types/detection";
import type { SourceLocation } from "../../core/types/file";
import {
  buildThirdPartyUrlHostPatterns,
  contentRegexHits,
  ruleFieldAtLocation,
  createLocationFromLine,
  dedupeLocations,
  findLineMatches,
  inferServiceFromUrl,
  locationsForContentRegexes,
  locationsForMatchingImports,
  sourceOf,
  spansOrFileStart,
} from "./helpers";

/**
 * Match a PHP `use` namespace against a configured prefix.
 * `Illuminate\Database` matches `Illuminate\Database\Eloquent\Model`.
 */
function namespaceMatches(importPath: string, want: string): boolean {
  if (!want) return false;
  if (importPath === want) return true;
  return (
    importPath.startsWith(`${want}\\`) || importPath.endsWith(`\\${want}`)
  );
}

function namespaceLocations(
  ctx: PatternContext,
  namespaces: string[],
): SourceLocation[] {
  if (namespaces.length === 0) return [];
  return locationsForMatchingImports(ctx.file, ctx.imports, (imp) =>
    namespaces.some((want) => namespaceMatches(imp.module, want)),
  );
}

function hasAnyNamespace(ctx: PatternContext, namespaces: string[]): boolean {
  return namespaceLocations(ctx, namespaces).length > 0;
}

/**
 * Composer package names use `/` (`guzzlehttp/guzzle`). That keeps them
 * disjoint from PSR namespaces (`GuzzleHttp\Client`), which use `\`.
 */
function packageLocations(
  ctx: PatternContext,
  packageNames: string[],
): SourceLocation[] {
  if (packageNames.length === 0) return [];
  return locationsForMatchingImports(ctx.file, ctx.imports, (imp) => {
    if (!imp.module.includes("/")) return false;
    return packageNames.some(
      (want) => imp.module === want || imp.module.startsWith(`${want}/`),
    );
  });
}

function hasAnyPackageName(ctx: PatternContext, packageNames: string[]): boolean {
  return packageLocations(ctx, packageNames).length > 0;
}

function presenceLocations(
  ctx: PatternContext,
  namespaces: string[],
  packageNames: string[],
): SourceLocation[] {
  return dedupeLocations([
    ...namespaceLocations(ctx, namespaces),
    ...packageLocations(ctx, packageNames),
  ]);
}

function callNameRegex(callNames: string[]): RegExp {
  return phpCallNamesRegex(callNames);
}

/** Normalize `new \Foo` → `new Foo` so FQCN builtins match configured call names. */
const normalizeCallee = normalizePhpCallee;

function calleeMatches(
  callee: string,
  callNames: string[],
  suffixes: string[],
): boolean {
  const normalized = normalizeCallee(callee);
  if (
    callNames.some(
      (name) =>
        normalized === name ||
        callee === name ||
        normalized.endsWith(name) ||
        callee.endsWith(name),
    )
  ) {
    return true;
  }
  return suffixes.some(
    (suffix) => normalized.endsWith(suffix) || callee.endsWith(suffix),
  );
}

export function detectPhpDatabaseConnectionsFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "php") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const db of config.php.dbClients) {
    const hasImport = hasAnyNamespace(ctx, db.importNamespaces);
    const hasPackage = hasAnyPackageName(ctx, db.packageNames);
    const hasCall =
      db.callNames.length > 0 && callNameRegex(db.callNames).test(content);

    const gated =
      db.importNamespaces.length > 0 || db.packageNames.length > 0;
    if (gated) {
      if (!hasImport && !hasPackage) continue;
    } else if (!hasCall && db.contentRegexes.length === 0) {
      continue;
    }

    let emitted = false;

    for (const regex of db.contentRegexes) {
      for (const { line, match } of findLineMatches(content, regex)) {
        emitted = true;
        findings.push({
          pattern: db.patternId,
          name: db.id,
          confidence: db.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          ...regexRuleField(regex),
          properties: {
            client: db.id,
            databaseType: db.databaseType,
          },
        });
      }
    }

    if (db.callNames.length > 0) {
      for (const callName of db.callNames) {
        const regex = callNameRegex([callName]);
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
    }

    if (!emitted) {
      for (const location of spansOrFileStart(
        ctx.file,
        presenceLocations(ctx, db.importNamespaces, db.packageNames),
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

  const pdoDsn = config.php.pdoDsn;
  if (pdoDsn) {
    const lines = content.split(/\r?\n/);
    const seenDrivers = new Set<string>();

    for (let i = 0; i < lines.length; i += 1) {
      const match = pdoDsn.regex.exec(lines[i]);
      if (!match) continue;

      const dsn = (match[1] ?? "").trim();
      const driver = dsn.split(":")[0]?.toLowerCase() ?? "";
      if (!driver || seenDrivers.has(driver)) continue;
      seenDrivers.add(driver);

      const databaseType =
        pdoDsn.drivers[driver] ?? pdoDsn.defaultDatabaseType;

      findings.push({
        pattern: pdoDsn.patternId,
        name: `${pdoDsn.name}:${driver}`,
        confidence: pdoDsn.confidence,
        ...regexRuleField(pdoDsn.regex),
        location: {
          filePath: ctx.file.path,
          startLine: i + 1,
          endLine: i + 1,
          code: lines[i].trim(),
        },
        properties: {
          client: pdoDsn.name,
          databaseType,
          driver,
          dsn,
        },
      });
    }
  }

  return findings;
}

export function detectPhpAuthFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "php") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const lib of config.php.auth.libraries) {
    const hasImport = hasAnyNamespace(ctx, lib.importNamespaces);
    const hasPackage = hasAnyPackageName(ctx, lib.packageNames);
    const hasCall =
      lib.callNames.length > 0 && callNameRegex(lib.callNames).test(content);
    const matchesContent =
      lib.contentRegexes.length > 0 &&
      lib.contentRegexes.some((re) => re.test(content));

    const importGated =
      lib.importNamespaces.length > 0 || lib.packageNames.length > 0;

    if (!hasImport && !hasPackage && !hasCall && !matchesContent) continue;
    if (importGated && !hasImport && !hasPackage && matchesContent) continue;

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
      for (const callName of lib.callNames) {
        const regex = callNameRegex([callName]);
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
    }

    if (!emitted) {
      for (const location of spansOrFileStart(
        ctx.file,
        presenceLocations(ctx, lib.importNamespaces, lib.packageNames),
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

export function detectPhpEnvAndConfigFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "php") return [];

  const envCfg = config.php.envConfig;
  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  if (envCfg.envVariable) {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = envCfg.envVariable.regex.exec(line);
      if (!match) continue;

      const key = match[1] || match[2];
      findings.push({
        pattern: envCfg.envVariable.patternId,
        name: key ? `env(${key})` : "env_variable",
        confidence: envCfg.envVariable.confidence,
        ...regexRuleField(envCfg.envVariable.regex),
        location: {
          filePath: ctx.file.path,
          startLine: i + 1,
          endLine: i + 1,
          code: line.trim(),
        },
        properties: key ? { key } : {},
      });
    }
  }

  if (envCfg.configLoaders) {
    for (const loader of envCfg.configLoaders.loaders) {
      const hasImport = hasAnyNamespace(ctx, loader.importNamespaces);
      const hasPackage = hasAnyPackageName(ctx, loader.packageNames);
      const hasCall =
        loader.callNames.length > 0 &&
        callNameRegex(loader.callNames).test(content);

      if (!hasImport && !hasPackage && !hasCall) continue;

      const callLocations =
        loader.callNames.length > 0
          ? locationsForContentRegexes(ctx.file, content, [
              callNameRegex(loader.callNames),
            ])
          : [];

      for (const location of spansOrFileStart(
        ctx.file,
        dedupeLocations([
          ...presenceLocations(ctx, loader.importNamespaces, loader.packageNames),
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
        ...regexRuleField(envCfg.configFile.fileNameRegex),
        location: {
          filePath: ctx.file.path,
          startLine: 1,
          endLine: 1,
        },
        properties: {},
      });
    }
  }

  return findings;
}

/** The controller class that a route line names (`OrderController::class`), when the framework has a rule for it. */
function controllerReferenceOf(
  rules: PhpRouteRegex[],
  text: string,
): { controller: string; rule: PhpRouteRegex } | undefined {
  for (const rule of rules) {
    const controller = rule.pathGroup ? rule.regex.exec(text)?.[rule.pathGroup] : undefined;
    if (controller) return { controller, rule };
  }
  return undefined;
}

function withoutPhpExtension(base: string): string {
  return base.endsWith(".php") ? base.slice(0, -4) : base;
}

/** A controller action class is one API: keyed by its file, named by its path under Controller/ (Account Login API). */
function actionClassGroupProperties(
  filePath: string,
  className: string | undefined,
  pathRule: PhpRouteRegex | undefined,
): Record<string, unknown> {
  const posixPath = filePath.split("\\").join("/");
  const fromPath = pathRule?.pathGroup ? pathRule.regex.exec(posixPath)?.[pathRule.pathGroup] : undefined;
  const name = apiGroupDisplayName(fromPath ?? className ?? withoutPhpExtension(posixPath.slice(posixPath.lastIndexOf("/") + 1)));
  return apiGroupProperties({ key: posixPath.toLowerCase(), name });
}

/**
 * The class a route names, resolved through the `use` imports of the route file: two controllers with one short name in
 * two namespaces (`Api\Client\Servers\StartupController`, `Api\Admin\Servers\StartupController`) are two APIs, and the
 * namespace under `Controllers` is part of the name (`Client Servers Startup API`), as a Rails namespace is.
 */
function groupPropertiesOf(controller: string | undefined, imports: PatternContext["imports"]): Record<string, unknown> {
  if (!controller) return {};
  const imported = (imports ?? []).find((imp) => {
    const segments = imp.module.split("\\");
    return segments[segments.length - 1] === controller;
  });
  if (!imported) {
    return apiGroupProperties({ key: controller.toLowerCase(), name: apiGroupDisplayName(controller, ["Controller"]) });
  }
  const segments = imported.module.split("\\").filter(Boolean);
  const under = segments.lastIndexOf("Controllers");
  const named = (under >= 0 ? segments.slice(under + 1) : [controller]).filter(
    (segment, index, all) => index === all.length - 1 || !detectorSignals().has(segment.toLowerCase(), "route_prefix_segment"),
  );
  return apiGroupProperties({ key: imported.module.toLowerCase(), name: apiGroupDisplayName(named.join("/"), ["Controller"]) });
}

/**
 * A class that the rules name as a controller (a WordPress REST controller) is one API: its class
 * line and the route registrations of its file are its locations.
 */
function detectPhpControllerClassRoutes(
  ctx: PatternContext,
  fw: PhpRouteFrameworkConfig,
  lines: string[],
): RawFinding[] {
  const classRule = fw.routeRegexes.find((r) => r.routeKind === "controller_class");
  if (!classRule?.pathGroup) return [];
  const callRule = fw.routeRegexes.find((r) => r.routeKind === "route_call");

  const findings: RawFinding[] = [];
  let current: { name: string } | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]!.trim();
    if (!text) continue;
    const declared = classRule.regex.exec(text)?.[classRule.pathGroup];
    const isCall = !declared && current !== undefined && callRule?.regex.test(text) === true;
    if (!declared && !isCall) continue;
    if (declared) current = { name: declared };
    const name = current!.name;
    findings.push({
      pattern: fw.patternId,
      name,
      confidence: fw.confidence,
      ...regexRuleField(declared ? classRule.regex : callRule?.regex),
      location: { filePath: ctx.file.path, startLine: i + 1, endLine: i + 1, code: text },
      properties: {
        framework: fw.id,
        httpMethods: [],
        routeKind: declared ? "controller_class" : "route_call",
        ...apiGroupProperties({ key: name.toLowerCase(), name }),
      },
    });
  }
  return findings;
}

export function detectPhpRoutesFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "php") return [];

  const strippedLines = sourceOf(ctx).split(/\r?\n/);
  // Symfony @Route annotations live inside docblocks, which stripping removes.
  // Scan raw source for that framework only; attributes survive hash-comment stripping.
  const rawLines = (ctx.file.content ?? "").split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const fw of config.php.routes.frameworks) {
    const gated =
      fw.importNamespaces.length > 0 || fw.packageNames.length > 0;
    const supportsFramework =
      !gated ||
      hasAnyNamespace(ctx, fw.importNamespaces) ||
      hasAnyPackageName(ctx, fw.packageNames);
    if (!supportsFramework) continue;

    const lines = fw.id === "symfony" ? rawLines : strippedLines;

    // Controller classes and route calls of a framework that groups its routes by controller (WordPress REST).
    findings.push(...detectPhpControllerClassRoutes(ctx, fw, lines));
    const controllerReferences = fw.routeRegexes.filter((r) => r.routeKind === "controller_reference");
    const controllerPath = fw.routeRegexes.find((r) => r.routeKind === "controller_path");

    for (const routeRegex of fw.routeRegexes) {
      if (routeRegex.routeKind !== undefined && routeRegex.routeKind !== "controller_action_class") continue;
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
        const controllerReference = controllerReferenceOf(controllerReferences, text);

        findings.push({
          pattern: fw.patternId,
          name,
          confidence: fw.confidence,
          ...regexRuleField(routeRegex.regex, controllerReference?.rule.regex),
          location: {
            filePath: ctx.file.path,
            startLine: i + 1,
            endLine: i + 1,
            code: text,
          },
          properties: {
            framework: fw.id,
            httpMethods: method ? [method] : [],
            ...(routePath ? { path: routePath } : {}),
            ...groupPropertiesOf(controllerReference?.controller, ctx.imports),
            ...(routeRegex.routeKind === "controller_action_class"
              ? actionClassGroupProperties(ctx.file.path, routePath, controllerPath)
              : {}),
          },
        });
      }
    }
  }

  return findings;
}

export function detectPhpServerlessHandlersFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "php") return [];

  const findings: RawFinding[] = [];

  for (const handler of config.php.serverless.handlers) {
    const hasImport = hasAnyNamespace(ctx, handler.importNamespaces);
    const hasPackage = hasAnyPackageName(ctx, handler.packageNames);
    if (!hasImport && !hasPackage) continue;

    for (const location of spansOrFileStart(
      ctx.file,
      presenceLocations(ctx, handler.importNamespaces, handler.packageNames),
    )) {
      findings.push({
        pattern: handler.patternId,
        name: handler.id,
        confidence: handler.confidence,
        location,
        properties: {
          framework: handler.id,
        },
      });
    }
  }

  return findings;
}

export function detectPhpExternalApisFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "php") return [];

  const calls = ctx.moduleLevelCalls ?? [];
  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];
  const urlHostPatterns = buildThirdPartyUrlHostPatterns(config);

  for (const client of config.php.externalApis.httpClients) {
    const gated =
      client.importNamespaces.length > 0 || client.packageNames.length > 0;
    const supportsClient =
      !gated ||
      hasAnyNamespace(ctx, client.importNamespaces) ||
      hasAnyPackageName(ctx, client.packageNames);
    if (!supportsClient) continue;

    let emitted = false;
    const seenKeys = new Set<string>();
    const clientFindings: RawFinding[] = [];

    for (const call of calls) {
      const callee = call.callee ?? "";
      if (!calleeMatches(callee, client.callNames, client.callNameSuffixes)) {
        continue;
      }

      const snippet = call.argumentsSnippet ?? "";
      const match = client.urlRegex.exec(snippet);
      const url = match?.[1];

      const hostService = inferServiceFromUrl(url, urlHostPatterns);
      const serviceName =
        hostService?.serviceName ??
        defaultServiceNameFromLiteralPublicUrl(url) ??
        client.clientName;

      const dedupeKey = `${client.clientName}|${url ?? ""}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      clientFindings.push({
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
      emitted = true;
    }

    // Prefer URL-bearing findings when both empty-URL and URL hits exist
    // (e.g. curl_init + curl_setopt with CURLOPT_URL).
    const hasUrlFinding = clientFindings.some((f) => f.properties.url);
    let kept = hasUrlFinding
      ? clientFindings.filter((f) => f.properties.url)
      : clientFindings;

    // Multiline calls often leave the URL off the callee line; pull it from content.
    if (kept.length > 0 && !kept.some((f) => f.properties.url)) {
      const urlMatch = client.urlRegex.exec(content);
      const url = urlMatch?.[1];
      if (url) {
        const hostService = inferServiceFromUrl(url, urlHostPatterns);
        const serviceName =
          hostService?.serviceName ??
          defaultServiceNameFromLiteralPublicUrl(url) ??
          client.clientName;
        kept = [
          {
            ...kept[0],
            ...ruleIdField(kept[0], hostService?.ruleId),
            properties: {
              ...kept[0].properties,
              url,
              ...(serviceName ? { serviceName } : {}),
            },
          },
        ];
      }
    }

    findings.push(...kept);

    // Fallback: import/package present and callNames appear in content
    // (covers curl_setopt where the URL is on a separate line).
    if (!emitted && client.callNames.length > 0) {
      const callLocations = locationsForContentRegexes(ctx.file, content, [
        callNameRegex(client.callNames),
      ]);
      if (callLocations.length > 0 || callNameRegex(client.callNames).test(content)) {
        const urlMatch = client.urlRegex.exec(content);
        const url = urlMatch?.[1];
        const hostService = inferServiceFromUrl(url, urlHostPatterns);
        const serviceName =
          hostService?.serviceName ??
          defaultServiceNameFromLiteralPublicUrl(url) ??
          client.clientName;
        const urlHits = contentRegexHits(ctx.file, content, [client.urlRegex]);
        const urlLocations = dedupeLocations(urlHits.map((hit) => hit.location));

        for (const location of spansOrFileStart(
          ctx.file,
          dedupeLocations([...callLocations, ...urlLocations]),
        )) {
          findings.push({
            pattern: client.patternId,
            name: `${client.clientName}_call`,
            confidence: client.confidence,
            location,
            ...ruleIdField(ruleFieldAtLocation(urlHits, location), hostService?.ruleId),
            properties: {
              ...(url ? { url } : {}),
              ...(serviceName ? { serviceName } : {}),
            },
          });
        }
        emitted = true;
      }
    }

    // SDK presence (e.g. aws_s3): gated import/package alone emits when opted in.
    if (!emitted && client.emitOnPresence && gated) {
      const presence = presenceLocations(
        ctx,
        client.importNamespaces,
        client.packageNames,
      );
      if (presence.length > 0) {
        for (const location of presence) {
          findings.push({
            pattern: client.patternId,
            name: `${client.clientName}_client`,
            confidence: client.confidence,
            location,
            properties: {
              serviceName: client.clientName,
              client: client.id,
            },
          });
        }
      }
    }
  }

  return findings;
}
