import fs from "fs";
import { signalHit } from "./detector-signals";
import { regexRuleField, ruleIdField } from "../../rules/provenance";
import { getRuleEngine } from "../../rules";
import path from "path";

import { detectTsOutboundHttp } from "./typescript-outbound-http";
import { apiGroupOfFile, apiGroupOfName, isApplicationReceiver } from "./route-groups";
import {
  defaultServiceNameFromLiteralPublicUrl,
  shouldIgnoreExternalHttpUrl,
} from "../../classifier/external-url-third-party";
import type { ImportLike, PatternContext } from "../../patterns/engine";
import type { UnifiedPatternConfig } from "../config";
import type { RawFinding } from "../../core/types/detection";
import type { SourceLocation } from "../../core/types/file";
import {
  buildThirdPartyUrlHostPatterns,
  createLocationFromLine,
  dedupeLocations,
  findLineMatches,
  contentRegexHits,
  ruleFieldAtLocation,
  findLinesWhere,
  inferServiceFromUrl,
  locationsForContentRegexes,
  locationsForMatchingImports,
  locationsForSubstrings,
  sourceOf,
} from "./helpers";

function importMatchesFragment(imp: ImportLike, fragment: string): boolean {
  return (
    imp.module === fragment ||
    imp.module.includes(fragment) ||
    imp.names.some((name) => name === fragment || name.includes(fragment))
  );
}

function matchingImportLocations(
  ctx: PatternContext,
  fragments: readonly string[],
): SourceLocation[] {
  if (fragments.length === 0) return [];
  return locationsForMatchingImports(ctx.file, ctx.imports, (imp) =>
    fragments.some((fragment) => importMatchesFragment(imp, fragment)),
  );
}

/** The lines of a file that give the address of a site in its metadata (a rule of the external-hosts pack): links, not calls. */
function siteMetadataLines(filePath: string, language: string, content: string): Set<number> {
  if (!content.includes("://")) return new Set();
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const lines = content.split("\n");
  const found = pack.matchLines({ path: filePath, lines }, { language, filter: (rule) => rule.outcome.role === "site_metadata_url" });
  return new Set(found.map((match) => match.evidence.startLine));
}

export function detectTypeScriptJavaScriptExternalApisFromHttpClients(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (
    (ctx.language !== "typescript" && ctx.language !== "javascript") ||
    !ctx.includeThirdPartyHttpLinePatterns
  ) {
    return [];
  }

  const content = ctx.file.content ?? "";
  const findings: RawFinding[] = [];
  const urlHostPatterns = buildThirdPartyUrlHostPatterns(config);

  // Request calls resolved on the AST (fetch, axios, got, ky ...; DATAP-818). The line
  // regexes below only fill in lines the AST detector did not handle.
  const resolved = detectTsOutboundHttp({ filePath: ctx.file.path, content, config });
  findings.push(...resolved.findings);
  const covered = (line: number): boolean =>
    resolved.coveredSpans.some((span) => line >= span.startLine && line <= span.endLine);

  const siteMetadata = siteMetadataLines(ctx.file.path, ctx.language, content);
  for (const client of config.thirdParty.httpClients) {
    const findingsFromThisClient: RawFinding[] = [];
    for (const regex of client.callRegexes) {
      const httpMatches = findLineMatches(content, regex);
      for (const { line, match } of httpMatches) {
        if (covered(line) || siteMetadata.has(line)) continue;
        const [, clientName, methodMaybe, url] = match;
        if (shouldIgnoreExternalHttpUrl(url)) {
          continue;
        }
        const method =
          typeof methodMaybe === "string"
            ? methodMaybe.toUpperCase()
            : undefined;

        const hostService = inferServiceFromUrl(url, urlHostPatterns);
        const serviceName =
          hostService?.serviceName ??
          defaultServiceNameFromLiteralPublicUrl(url);

        findingsFromThisClient.push({
          pattern: client.patternId,
          name: url,
          confidence: client.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          ...ruleIdField(regexRuleField(regex), hostService?.ruleId),
          properties: {
            client: clientName,
            url,
            httpMethod: method,
            ...(serviceName ? { serviceName } : {}),
          },
        });
      }
    }
    if (isListOfLinksRatherThanIntegrations(findingsFromThisClient, client.maximumDistinctHostsPerFile)) {
      continue;
    }
    findings.push(...findingsFromThisClient);
  }

  return findings;
}

function isListOfLinksRatherThanIntegrations(
  findingsFromOneClientInOneFile: readonly RawFinding[],
  maximumDistinctHostsPerFile: number | undefined,
): boolean {
  if (maximumDistinctHostsPerFile === undefined) return false;
  const distinctHosts = new Set<string>();
  for (const finding of findingsFromOneClientInOneFile) {
    const url = finding.properties?.url;
    if (typeof url !== "string") continue;
    try {
      const host = new URL(url).hostname.toLowerCase();
      distinctHosts.add(host.startsWith("www.") ? host.slice(4) : host);
    } catch {
      continue;
    }
  }
  return distinctHosts.size > maximumDistinctHostsPerFile;
}

/** The route segment group of a Next.js route file (`users` for `app/api/users/[id]/route.ts`), by the rules of the pack. */
function nextRouteSegment(normalizedPath: string, segmentRegexes: readonly RegExp[]): string | undefined {
  for (const regex of segmentRegexes) {
    const raw = regex.exec(normalizedPath)?.[1];
    if (!raw) continue;
    const dot = raw.lastIndexOf(".");
    const segment = dot > 0 ? raw.slice(0, dot) : raw;
    if (!segment || segment.toLowerCase() === "route" || segment.toLowerCase() === "index") continue;
    return segment;
  }
  return undefined;
}

export function detectTypeScriptRoutesFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (
    (ctx.language !== "typescript" && ctx.language !== "javascript") ||
    !ctx.normalizedPath
  ) {
    return [];
  }

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];
  const tsCfg = config.typescript;
  const lines = content.split(/\r?\n/);

  for (const fw of tsCfg.routes.frameworks) {
    const hasFrameworkImport =
      fw.imports.length === 0
        ? false
        : fw.imports.some((mod) =>
            (ctx.imports ?? []).some(
              (imp) =>
                imp.module === mod ||
                imp.module.includes(mod) ||
                imp.names.some((name) => name === mod || name.includes(mod)),
            ),
          );

    if (!hasFrameworkImport) continue;

    if (fw.id === "express") {
      // A route on the application object of the file that creates the application stays in the
      // application hub. A route on a router, or on an application object passed into a route
      // module, belongs to that module: one API per router file (components round 2).
      const createsApp = (fw.routeKindRegexes["app_creation"] ?? []).some((appRegex) => appRegex.test(content));
      for (const regex of fw.routeCallRegexes) {
        const matches = findLineMatches(content, regex);
        for (const { line, match } of matches) {
          const [, receiver, method, path] = match;
          const onApplication = createsApp && isApplicationReceiver(receiver);
          const upperMethod =
            typeof method === "string" && method.toUpperCase
              ? method.toUpperCase()
              : "GET";

          findings.push({
            pattern: fw.patternId,
            name: `${upperMethod} ${path}`,
            confidence: fw.confidence,
            location: createLocationFromLine(ctx.file, line, match[0]),
            ...regexRuleField(regex),
            properties: {
              framework: "express",
              httpMethods: [upperMethod],
              path,
              handlerType: "route_handler",
              ...(onApplication ? {} : apiGroupOfFile(ctx.file.path)),
            },
          });
        }
      }
    } else if (fw.id === "nest") {
      // One controller class is one API: a route decorator belongs to the controller above it.
      const controllers: Array<{ line: number; group: Record<string, unknown> }> = [];
      const classRegexes = fw.routeKindRegexes["controller_class_name"] ?? [];
      for (const regex of fw.controllerDecoratorRegexes) {
        for (const { line, match } of findLineMatches(content, regex)) {
          let className: string | undefined;
          for (let offset = 0; offset < 8 && className === undefined; offset += 1) {
            const text = lines[line - 1 + offset] ?? "";
            for (const classRegex of classRegexes) {
              className = classRegex.exec(text)?.[1];
              if (className) break;
            }
          }
          const basePath = match[1];
          const source = className ?? (basePath ? basePath.split("/").filter(Boolean).pop() : undefined);
          controllers.push({
            line,
            group: source ? apiGroupOfName(ctx.file.path, source) : apiGroupOfFile(ctx.file.path),
          });
        }
      }
      controllers.sort((a, b) => a.line - b.line);
      const controllerAbove = (line: number): Record<string, unknown> => {
        let found: Record<string, unknown> = {};
        for (const controller of controllers) {
          if (controller.line <= line) found = controller.group;
        }
        return found;
      };
      for (const regex of fw.controllerDecoratorRegexes) {
        const controllerMatches = findLineMatches(content, regex);
        for (const { line, match } of controllerMatches) {
          const [, basePath] = match;
          findings.push({
            pattern: fw.patternId,
            name: `NEST_CONTROLLER ${basePath || "/"}`,
            confidence: fw.confidence,
            location: createLocationFromLine(ctx.file, line, match[0]),
            ...regexRuleField(regex),
            properties: {
              framework: "nest",
              httpMethods: [],
              path: basePath || "/",
              ...controllerAbove(line),
            },
          });
        }
      }

      for (const regex of fw.routeDecoratorRegexes) {
        const decoratorMatches = findLineMatches(content, regex);
        for (const { line, match } of decoratorMatches) {
          const [, method, routePath] = match;
          const upperMethod =
            typeof method === "string" && method.toUpperCase
              ? method.toUpperCase()
              : "GET";

          findings.push({
            pattern: fw.patternId,
            name: `${upperMethod} ${routePath || "/"}`,
            confidence: fw.confidence,
            location: createLocationFromLine(ctx.file, line, match[0]),
            ...regexRuleField(regex),
            properties: {
              framework: "nest",
              httpMethods: [upperMethod],
              path: routePath || "/",
              handlerType: "controller_action",
              ...controllerAbove(line),
            },
          });
        }
      }
    }

    if (fw.routeRegexes.length > 0) {
      for (const routeRegex of fw.routeRegexes) {
        if (routeRegex.routeKind !== undefined) continue;
        for (let i = 0; i < lines.length; i += 1) {
          const text = lines[i]?.trim() ?? "";
          if (!text) continue;

          const match = routeRegex.regex.exec(text);
          if (!match) continue;

          const rawMethod =
            routeRegex.methodGroup != null
              ? match[routeRegex.methodGroup]
              : routeRegex.defaultMethod;
          const method = rawMethod ? rawMethod.toUpperCase() : undefined;
          const routePath =
            routeRegex.pathGroup != null
              ? match[routeRegex.pathGroup]
              : undefined;

          findings.push({
            pattern: fw.patternId,
            name: method
              ? `${method} ${routePath ?? fw.id}`.trim()
              : `${fw.id.toUpperCase()} ${routePath ?? "service"}`.trim(),
            confidence: fw.confidence,
            location: createLocationFromLine(ctx.file, i + 1, text),
            ...regexRuleField(routeRegex.regex),
            properties: {
              framework: fw.id,
              httpMethods: method ? [method] : [],
              ...(routePath ? { path: routePath } : {}),
              handlerType: "grpc_service",
            },
          });
        }
      }
    }
  }

  const normalizedPath = ctx.normalizedPath.toLowerCase();
  if (
    normalizedPath.includes("pages/api/") ||
    normalizedPath.endsWith("route.ts") ||
    normalizedPath.endsWith("route.js")
  ) {
    const { regex, confidence, segmentRegexes } = tsCfg.heuristics.nextRouteHandler;
    const handlerMatches = findLineMatches(content, regex);
    // One API per route segment group: `app/api/users/[id]/route.ts` and `app/api/users/route.ts` are the Users API.
    const segment = nextRouteSegment(ctx.normalizedPath, segmentRegexes);
    const nextGroup = segment !== undefined ? apiGroupOfName("next", segment) : {};

    for (const { line, match } of handlerMatches) {
      findings.push({
        pattern: "express_route",
        name: "Route handler",
        confidence,
        location: createLocationFromLine(ctx.file, line, match[0]),
        ...regexRuleField(regex),
        properties: {
          framework: "next_or_react_route",
          httpMethods: [],
          path: undefined,
          ...nextGroup,
        },
      });
    }
  }

  findings.push(...detectServiceStackClientCalls(ctx, content));

  return findings;
}

let angularUiScanRoot: string | undefined;
const angularPackageCache = new Map<string, boolean>();

/** Scan root used to see whether a relative path sits in an Angular package. */
export function setAngularUiScanRoot(root: string | undefined): void {
  angularUiScanRoot = root;
  angularPackageCache.clear();
}

function packageDependsOnAngularCore(filePath: string): boolean {
  if (!angularUiScanRoot) return false;
  const root = path.resolve(angularUiScanRoot);
  let dir = path.dirname(path.resolve(root, filePath));
  while (true) {
    const cached = angularPackageCache.get(dir);
    if (cached !== undefined) return cached;
    const manifestPath = path.join(dir, "package.json");
    if (fs.existsSync(manifestPath)) {
      let depends = false;
      try {
        const pkg = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        depends = Boolean(
          pkg.dependencies?.["@angular/core"] ||
          pkg.devDependencies?.["@angular/core"],
        );
      } catch {
        depends = false;
      }
      angularPackageCache.set(dir, depends);
      return depends;
    }
    if (dir === root) return false;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

function isAngularUiSource(ctx: PatternContext): boolean {
  const normalized = (ctx.normalizedPath ?? ctx.file.path)
    .replace(/\\/g, "/")
    .toLowerCase();
  if (normalized.endsWith(".component.ts")) return true;
  const underApp =
    normalized.includes("/src/app/") || normalized.startsWith("src/app/");
  if (!underApp) return false;
  return packageDependsOnAngularCore(ctx.file.path);
}

function importsServiceStackClient(ctx: PatternContext): boolean {
  return (ctx.imports ?? []).some(
    (imp) =>
      imp.module === "@servicestack/client" ||
      imp.module.includes("@servicestack/client"),
  );
}

function detectServiceStackClientCalls(
  ctx: PatternContext,
  content: string,
): RawFinding[] {
  if (!importsServiceStackClient(ctx)) return [];
  const findings: RawFinding[] = [];
  for (const { line, value: hit } of findLinesWhere(content, (text) =>
    signalHit(text, "ts_servicestack_client_call"),
  )) {
    const requestType = hit.value;
    if (!requestType) continue;
    findings.push({
      pattern: "external_api_call",
      name: requestType,
      confidence: 0.85,
      location: createLocationFromLine(ctx.file, line, hit.matched),
      ...ruleIdField(hit.ruleId),
      properties: {
        link: "servicestack_request",
        requestType,
        client: "servicestack",
      },
    });
  }
  return findings;
}

export function detectTypeScriptDatabaseFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (
    (ctx.language !== "typescript" && ctx.language !== "javascript") ||
    !ctx.normalizedPath
  ) {
    return [];
  }

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];
  const tsCfg = config.typescript;

  for (const client of tsCfg.dbClients) {
    const importLocations = matchingImportLocations(ctx, client.importModules);
    const hasImport = importLocations.length > 0;
    const seenSpans = new Set<string>();

    for (const regex of client.creationRegexes) {
      const matches = findLineMatches(content, regex);
      for (const { line, match } of matches) {
        const matchedSnippet = String(match[0] ?? "").toLowerCase();
        const hasClientHintInSnippet =
          matchedSnippet.includes(client.id.toLowerCase()) ||
          matchedSnippet.includes(client.databaseType.toLowerCase());
        if (!hasImport && !hasClientHintInSnippet) {
          continue;
        }
        const location = createLocationFromLine(ctx.file, line, match[0]);
        const spanKey = `${location.startLine}:${location.endLine}`;
        if (seenSpans.has(spanKey)) continue;
        seenSpans.add(spanKey);
        findings.push({
          pattern: client.patternId,
          name: client.id,
          confidence: client.confidence,
          location,
          ...regexRuleField(regex),
          properties: {
            client: client.id,
            databaseType: client.databaseType,
          },
        });
      }
    }

    for (const location of importLocations) {
      const spanKey = `${location.startLine}:${location.endLine}`;
      if (seenSpans.has(spanKey)) continue;
      seenSpans.add(spanKey);
      findings.push({
        pattern: client.patternId,
        name: client.id,
        confidence: Math.max(0.5, client.confidence - 0.2),
        location,
        properties: {
          client: client.id,
          databaseType: client.databaseType,
        },
      });
    }
  }

  const hasAnyDbClientImport = tsCfg.dbClients.some(
    (client) => matchingImportLocations(ctx, client.importModules).length > 0,
  );

  if (hasAnyDbClientImport) {
    for (const location of locationsForContentRegexes(ctx.file, content, [
      tsCfg.heuristics.sqlKeyword.regex,
    ])) {
      findings.push({
        pattern: tsCfg.heuristics.sqlKeyword.patternId,
        name: "sql_query_detected",
        confidence: tsCfg.heuristics.sqlKeyword.confidence,
        location,
        ...regexRuleField(tsCfg.heuristics.sqlKeyword.regex),
        properties: { hint: "raw_sql_keyword" },
      });
    }
  }

  return findings;
}

export function detectTypeScriptAuthFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (
    (ctx.language !== "typescript" && ctx.language !== "javascript") ||
    !ctx.normalizedPath
  ) {
    return [];
  }

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];
  const tsCfg = config.typescript;

  for (const lib of tsCfg.auth.libraries) {
    if (lib.filePathRegex && !lib.filePathRegex.test(ctx.normalizedPath)) {
      continue;
    }

    if (lib.id === "bearer_token_header" && isAngularUiSource(ctx)) {
      continue;
    }

    if (lib.contentRegexes.length > 0) {
      for (const regex of lib.contentRegexes) {
        const contentMatches = findLineMatches(content, regex);
        for (const { line, match } of contentMatches) {
          findings.push({
            pattern: lib.patternId,
            name: match[1] ?? lib.id,
            confidence: lib.confidence,
            location: createLocationFromLine(ctx.file, line, match[0]),
            ...regexRuleField(regex),
            properties: {
              ...(lib.strategy ? { strategy: lib.strategy } : {}),
              ...(lib.componentSubType
                ? { componentSubType: lib.componentSubType }
                : {}),
            },
          });
        }
      }
      if (lib.importFragments.length === 0) {
        continue;
      }
    }

    const libraryImportLocations = matchingImportLocations(
      ctx,
      lib.importFragments,
    );
    const hasLibraryImport = libraryImportLocations.length > 0;

    if (!hasLibraryImport) continue;

    if (lib.id === "passport") {
      let emittedSpecific = false;

      for (const regex of lib.callRegexes) {
        const passportMatches = findLineMatches(content, regex);
        for (const { line, match } of passportMatches) {
          const [, strategy] = match;
          emittedSpecific = true;
          findings.push({
            pattern: lib.patternId,
            name: `passport:${strategy}`,
            confidence: lib.confidence,
            location: createLocationFromLine(ctx.file, line, match[0]),
            ...regexRuleField(regex),
            properties: {
              library: "passport",
              strategy,
            },
          });
        }
      }

      if (!emittedSpecific) {
        for (const location of libraryImportLocations) {
          findings.push({
            pattern: lib.patternId,
            name: "passport",
            confidence: lib.confidence - 0.15,
            location,
            properties: {
              library: "passport",
            },
          });
        }
      }
    } else if (lib.id === "jsonwebtoken") {
      const callLocations = locationsForSubstrings(ctx.file, content, [
        "jwt.sign(",
        "jwt.verify(",
      ]);
      if (callLocations.length === 0) continue;
      for (const location of dedupeLocations([
        ...libraryImportLocations,
        ...callLocations,
      ])) {
        findings.push({
          pattern: lib.patternId,
          name: "jwt",
          confidence: lib.confidence,
          location,
          properties: {
            library: "jsonwebtoken",
            ...(lib.strategy ? { strategy: lib.strategy } : {}),
          },
        });
      }
    } else if (lib.id === "nest_auth") {
      const guardLocations = locationsForSubstrings(ctx.file, content, [
        "UseGuards(",
      ]);
      if (guardLocations.length === 0) continue;
      for (const location of dedupeLocations([
        ...libraryImportLocations,
        ...guardLocations,
      ])) {
        findings.push({
          pattern: lib.patternId,
          name: "nest_auth_guard",
          confidence: lib.confidence,
          location,
          properties: {
            library: "nestjs_auth",
          },
        });
      }
    } else if (lib.id === "oauth2") {
      for (const location of libraryImportLocations) {
        findings.push({
          pattern: lib.patternId,
          name: lib.id,
          confidence: lib.confidence,
          location,
          properties: {
            library: lib.id,
            ...(lib.strategy ? { strategy: lib.strategy } : {}),
          },
        });
      }
    }
  }

  return findings;
}

export function detectTypeScriptEnvAndConfigFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (
    (ctx.language !== "typescript" && ctx.language !== "javascript") ||
    !ctx.normalizedPath
  ) {
    return [];
  }

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];
  const tsCfg = config.typescript;

  const { regex: envRegex, confidence: envConfidence } =
    tsCfg.heuristics.processEnv;
  const envMatches = findLineMatches(content, envRegex);

  for (const { line, match } of envMatches) {
    const [, key] = match;
    findings.push({
      pattern: "env_variable",
      name: `process.env.${key}`,
      confidence: envConfidence,
      location: createLocationFromLine(ctx.file, line, match[0]),
      ...regexRuleField(envRegex),
      properties: {
        key,
      },
    });
  }

  const knownKeys = new Set(tsCfg.configKeys.keys.map((k) => k.name));
  if (knownKeys.size > 0) {
    const configRegex = tsCfg.heuristics.configKeyAccess.regex;
    const configMatches = findLineMatches(content, configRegex);

    for (const { line, match } of configMatches) {
      const [, key] = match;
      if (!knownKeys.has(key)) continue;
      const keyConfig = tsCfg.configKeys.keys.find((k) => k.name === key);
      const confidence = keyConfig?.confidence ?? 0.8;

      findings.push({
        pattern: keyConfig?.patternId ?? "config_file",
        name: `config.${key}`,
        confidence,
        location: createLocationFromLine(ctx.file, line, match[0]),
        ...regexRuleField(configRegex),
        properties: {
          key,
        },
      });
    }
  }

  for (const loader of tsCfg.configLoaders) {
    const importLocations = matchingImportLocations(
      ctx,
      loader.importFragments,
    );
    if (importLocations.length === 0) continue;

    const callHits = contentRegexHits(ctx.file, content, loader.callRegexes);
    const callLocations = dedupeLocations(callHits.map((hit) => hit.location));
    if (loader.callRegexes.length > 0 && callLocations.length === 0) continue;

    for (const location of dedupeLocations([
      ...importLocations,
      ...callLocations,
    ])) {
      findings.push({
        pattern: loader.patternId,
        name: loader.name,
        confidence: loader.confidence,
        location,
        ...ruleFieldAtLocation(callHits, location),
        properties: {
          loader: loader.id,
        },
      });
    }
  }

  return findings;
}

export function detectTypeScriptServerlessHandlersFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "typescript" && ctx.language !== "javascript") {
    return [];
  }

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const handler of config.typescript.serverless.handlers) {
    const hasImport =
      handler.importModules.length === 0
        ? false
        : handler.importModules.some((mod) =>
            (ctx.imports ?? []).some(
              (imp) =>
                imp.module === mod ||
                imp.module.includes(mod) ||
                imp.names.some((name) => name === mod || name.includes(mod)),
            ),
          );
    const hasTypeSignal = handler.typeNames.some((typeName) =>
      content.includes(typeName),
    );

    for (const regex of handler.handlerRegexes) {
      const matches = findLineMatches(content, regex);
      for (const { line, match } of matches) {
        if (!hasImport && !hasTypeSignal) continue;

        findings.push({
          pattern: handler.patternId,
          name: `${handler.id} handler`,
          confidence: handler.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          ...regexRuleField(regex),
          properties: {
            framework: handler.id,
            handler: "handler",
            handlerType: "serverless_handler",
          },
        });
      }
    }
  }

  return findings;
}

export function detectTypeScriptExternalApisFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "typescript" && ctx.language !== "javascript") {
    return [];
  }

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const client of config.typescript.externalApis.httpClients) {
    // Raw HTTP libraries are resolved per request call by the AST detector when line
    // patterns run; a library-named `axios_call` would read as a destination (DATAP-818).
    if (client.rawHttp && ctx.includeThirdPartyHttpLinePatterns) continue;
    const hasClientImport =
      client.importFragments.length === 0 ||
      client.importFragments.some((frag) =>
        (ctx.imports ?? []).some(
          (imp) =>
            imp.module === frag ||
            imp.module.includes(frag) ||
            imp.names.some((name) => name === frag || name.includes(frag)),
        ),
      );
    if (!hasClientImport) continue;

    for (const regex of client.callRegexes) {
      const matches = findLineMatches(content, regex);
      for (const { line, match } of matches) {
        findings.push({
          pattern: client.patternId,
          name: `${client.clientName}_call`,
          confidence: client.confidence,
          location: createLocationFromLine(ctx.file, line, match[0]),
          ...regexRuleField(regex),
          properties: {
            client: client.clientName,
          },
        });
      }
    }
  }

  return findings;
}
