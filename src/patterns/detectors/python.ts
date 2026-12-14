import type { ImportLike, PatternContext } from "../engine";
import { detectorSignals } from "./detector-signals";
import { regexRuleField, ruleIdField } from "../../rules/provenance";
import { traceRules } from "../../rules/trace";
import type { UnifiedPatternConfig } from "../config";
import {
  defaultServiceNameFromLiteralPublicUrl,
  urlMatchesOrganizationDomains,
} from "../../classifier/external-url-third-party";
import { getActiveOrganizationDomains } from "../../classifier/organization-domains-scan-scope";
import type { RawFinding } from "../../core/types/detection";
import type { SourceLocation } from "../../core/types/file";
import {
  buildThirdPartyUrlHostPatterns,
  dedupeLocations,
  inferServiceFromUrl,
  contentRegexHits,
  ruleFieldAtLocation,
  locationsForMatchingImports,
  locationsForSubstrings,
  sourceOf,
  spansOrFileStart,
} from "./helpers";
import { detectPythonOutboundHttp, type RawHttpLibrary } from "./python-outbound-http";
import { apiGroupOfFile, apiGroupOfName, firstResourceSegment, isApplicationReceiver } from "./route-groups";
import { drfViewClassOfRoute } from "./drf-views";

/** A router object of a Flask or FastAPI file (a Blueprint, an APIRouter) and the name of the API it makes. */
interface DeclaredRouter {
  variable: string;
  name?: string;
}

/** The text between the parentheses of the call that starts at `openIndex`, over up to ten lines. */
function callArguments(lines: readonly string[], startLine: number, openIndex: number): string {
  let depth = 0;
  let text = "";
  for (let i = startLine; i < Math.min(lines.length, startLine + 10); i += 1) {
    const line = i === startLine ? lines[i]!.slice(openIndex) : lines[i]!;
    for (const ch of line) {
      if (ch === "(") depth += 1;
      if (ch === ")") {
        depth -= 1;
        if (depth === 0) return text.slice(1);
      }
      text += ch;
    }
    text += "\n";
  }
  return text.slice(1);
}

/**
 * The routers a file declares: `users = Blueprint("users", __name__)`, `router = APIRouter(prefix="/users")`.
 * The rules of the pack say what a declaration looks like (variable in group 1, a literal name in group 2),
 * what in its arguments names the API (a prefix, a tag) and which routers are only containers.
 */
function declaredRouters(
  lines: readonly string[],
  kinds: Record<string, RegExp[]>,
): Map<string, DeclaredRouter> {
  const routers = new Map<string, DeclaredRouter>();
  const declarations = kinds["router_declaration"] ?? [];
  if (declarations.length === 0) return routers;
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]!;
    for (const regex of declarations) {
      const match = regex.exec(text);
      if (!match?.[1]) continue;
      const open = text.indexOf("(", match.index + match[0].length - 1);
      const args = open >= 0 ? callArguments(lines, i, open) : "";
      let name: string | undefined;
      for (const prefixRegex of kinds["router_prefix"] ?? []) {
        const prefix = prefixRegex.exec(args)?.[1];
        const segment = prefix ? firstResourceSegment(prefix) : undefined;
        if (segment) name = segment;
        if (name) break;
      }
      if (!name) {
        for (const tagRegex of kinds["router_tag"] ?? []) {
          name = tagRegex.exec(args)?.[1];
          if (name) break;
        }
      }
      if (!name && match[2]) name = match[2];
      routers.set(match[1], { variable: match[1], ...(name ? { name } : {}) });
      break;
    }
  }
  return routers;
}

function pythonImportLocations(
  ctx: PatternContext,
  modules: readonly string[],
): SourceLocation[] {
  if (modules.length === 0) return [];
  return locationsForMatchingImports(ctx.file, ctx.imports, (imp: ImportLike) =>
    modules.some((mod) => imp.module.includes(mod)),
  );
}

export function detectPythonDatabaseConnectionsFromImportsAndContent(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "python") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  for (const db of config.python.dbClients) {
    const importLocations = pythonImportLocations(ctx, db.importModules);
    const callRegex = db.callRegex;
    const callHits = callRegex ? contentRegexHits(ctx.file, content, [callRegex]) : [];
    const callLocations = dedupeLocations(callHits.map((hit) => hit.location));
    const hasImport = importLocations.length > 0;
    // The same per-line reading as the locations, so a rule anchored at the start of a line (`^DATABASES =`) gates too.
    const hasCall = callHits.length > 0;

    if (db.importModules.length > 0) {
      // Driver declares import modules — require the import to be present.
      // Without this, a shared callName (e.g. "connect") cross-fires on
      // every driver that lists it, even when only one driver is imported.
      if (!hasImport) {
        continue;
      }
    } else if (!hasCall && !db.heuristics.usesObjectsAttribute) {
      continue;
    }

    if (db.heuristics.usesObjectsAttribute && !content.includes(".objects.")) {
      continue;
    }

    const objectLocations = db.heuristics.usesObjectsAttribute
      ? locationsForSubstrings(ctx.file, content, [".objects."])
      : [];

    for (const location of spansOrFileStart(
      ctx.file,
      dedupeLocations([
        ...importLocations,
        ...callLocations,
        ...objectLocations,
      ]),
    )) {
      findings.push({
        pattern: db.patternId,
        name: db.id,
        confidence: db.confidence,
        location,
        ...ruleFieldAtLocation(callHits, location),
        properties: {
          client: db.id,
          databaseType: db.databaseType,
        },
      });
    }
  }

  return findings;
}

export function detectPythonAuthFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "python") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  const authConfig = config.python.auth;

  if (authConfig.jwt) {
    const importLocations = pythonImportLocations(
      ctx,
      authConfig.jwt.importModules,
    );
    const jwtHits = contentRegexHits(ctx.file, content, authConfig.jwt.contentRegexes);
    const contentLocations = dedupeLocations(jwtHits.map((hit) => hit.location));
    const matchesContent = authConfig.jwt.contentRegexes.some((re) =>
      re.test(content),
    );

    if (importLocations.length > 0 || matchesContent) {
      for (const location of spansOrFileStart(
        ctx.file,
        dedupeLocations([...importLocations, ...contentLocations]),
      )) {
        findings.push({
          pattern: authConfig.jwt.patternId,
          name: "jwt_auth",
          confidence: authConfig.jwt.confidence,
          location,
          ...ruleFieldAtLocation(jwtHits, location),
          properties: {
            strategy: authConfig.jwt.strategy ?? "jwt",
          },
        });
      }
    }
  }

  for (const dec of authConfig.decorators) {
    const re = dec.callRegex;
    if (!re.test(content)) continue;

    for (const location of spansOrFileStart(
      ctx.file,
      dedupeLocations(contentRegexHits(ctx.file, content, [re]).map((hit) => hit.location)),
    )) {
      findings.push({
        pattern: dec.patternId,
        name: "auth_decorator",
        confidence: dec.confidence,
        location,
        ...regexRuleField(re),
        properties: {},
      });
    }
  }

  const contentLines = content.split(/\r?\n/);
  const outgoing = authConfig.libraries.some((lib) => lib.outgoingHeader)
    ? new Set(outboundHttpFor(ctx, config).outgoingRequestLines)
    : new Set<number>();
  for (const lib of authConfig.libraries) {
    const importLocations = pythonImportLocations(ctx, lib.importModules);
    const libHits = contentRegexHits(ctx.file, content, lib.contentRegexes);
    let contentLocations = dedupeLocations(libHits.map((hit) => hit.location));
    if (lib.outgoingHeader) {
      const before = contentLocations.length;
      contentLocations = contentLocations.filter(
        (loc) => !outgoing.has(loc.startLine) && !isOutgoingHeaderDictLine(contentLines[loc.startLine - 1]),
      );
      // Every match is a header sent on an outbound request: nothing to report.
      if (before > 0 && contentLocations.length === 0 && importLocations.length === 0) continue;
    }
    const hasImport = importLocations.length > 0;
    const matchesContent = lib.contentRegexes.some((re) => re.test(content));
    if (!hasImport && !matchesContent) continue;

    for (const location of spansOrFileStart(
      ctx.file,
      dedupeLocations([...importLocations, ...contentLocations]),
    )) {
      findings.push({
        pattern: lib.patternId,
        name: lib.id,
        confidence: lib.confidence,
        location,
        ...ruleFieldAtLocation(libHits, location),
        properties: {
          ...(lib.strategy ? { strategy: lib.strategy } : {}),
        },
      });
    }
  }

  return findings;
}

export function detectPythonEnvAndConfigFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "python") return [];

  const content = sourceOf(ctx);
  const findings: RawFinding[] = [];

  const envCfg = config.python.envConfig;

  if (envCfg.envVariable) {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = envCfg.envVariable.regex.exec(line);
      if (!match) continue;

      const keyMatch = line.match(/['"]([^'"]+)['"]/);
      const key = keyMatch?.[1];

      findings.push({
        pattern: envCfg.envVariable.patternId,
        name: key ? `os.environ[${key}]` : "env_variable",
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

  if (envCfg.djangoSettings) {
    if (ctx.file.path.endsWith(envCfg.djangoSettings.fileSuffix)) {
      findings.push({
        pattern: envCfg.djangoSettings.patternId,
        name: envCfg.djangoSettings.name,
        confidence: envCfg.djangoSettings.confidence,
        location: {
          filePath: ctx.file.path,
          startLine: 1,
          endLine: 1,
        },
        properties: {},
      });
    }
  }

  if (envCfg.dotenvConfig) {
    const requiresOsImport = envCfg.dotenvConfig.requiresOsImport;
    const osLocations = locationsForMatchingImports(
      ctx.file,
      ctx.imports,
      (imp) => imp.module === "os" || imp.names.includes("os"),
    );
    const hasOsImport = requiresOsImport
      ? ctx.imports
        ? osLocations.length > 0
        : true
      : true;
    const contentLocations = locationsForSubstrings(ctx.file, content, [
      envCfg.dotenvConfig.contentSubstring,
    ]);

    if (hasOsImport && content.includes(envCfg.dotenvConfig.contentSubstring)) {
      for (const location of spansOrFileStart(
        ctx.file,
        dedupeLocations([...osLocations, ...contentLocations]),
      )) {
        findings.push({
          pattern: envCfg.dotenvConfig.patternId,
          name: envCfg.dotenvConfig.name,
          confidence: envCfg.dotenvConfig.confidence,
          location,
          properties: {},
        });
      }
    }
  }

  return findings;
}

export function detectPythonRoutesFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "python") return [];

  const imports = ctx.imports ?? [];
  const functions = ctx.functions ?? [];
  const content = sourceOf(ctx);
  const lines = content.split(/\r?\n/);
  const normalizedLowerPath = (ctx.normalizedPath ?? ctx.file.path).toLowerCase();

  const findings: RawFinding[] = [];
  const hasDjangoImport = imports.some((imp: { module: string | string[]; }) =>
    imp.module.includes("django."),
  );
  const hasDrfImport = imports.some(
    (imp: { module: string | string[]; names: string | string[]; }) =>
      imp.module.includes("rest_framework") ||
      imp.names.includes("api_view") ||
      imp.names.includes("APIView") ||
      imp.names.includes("ViewSet") ||
      imp.names.includes("ModelViewSet"),
  );

  for (const fw of config.python.routes.frameworks) {
    const hasImport =
      fw.importModules.length === 0
        ? true
        : fw.importModules.some((mod) =>
            imports.some((imp: { module: string | string[]; }) => imp.module.includes(mod)),
          );

    let isUrlsFile = false;
    if (fw.urlsFileSuffix) {
      isUrlsFile = normalizedLowerPath.endsWith(fw.urlsFileSuffix.toLowerCase());
    }

    const supportsFramework = hasImport || isUrlsFile;
    if (!supportsFramework) continue;

    if (fw.id === "django_urls" && fw.pathRegex) {
      const drfClassLines = new Set<string>();
      // Line-based route detection in urls.py
      for (let i = 0; i < lines.length; i += 1) {
        let text = lines[i].trim();
        let match = fw.pathRegex.exec(text);
        // path(\n    "users/",\n    views.users) writes the route string on a later line (comment lines between).
        if (!match && (fw.routeKindRegexes["path_open"] ?? []).some((open) => open.test(text))) {
          let joined = text;
          for (let next = i + 1; next < Math.min(lines.length, i + 4); next += 1) {
            const more = lines[next]!.trim();
            if (more.startsWith("#")) continue;
            joined = `${joined} ${more}`;
            match = fw.pathRegex.exec(joined);
            if (match) {
              text = joined;
              break;
            }
          }
        }
        if (!match) continue;

        const routePath = match[2] ?? match[1];
        const {
          value: { isClassBasedView, isDrfRouterPath },
          ruleIds: signalRuleIds,
        } = traceRules(() => ({
          isClassBasedView: detectorSignals().has(text, "py_django_as_view"),
          isDrfRouterPath: detectorSignals().has(text, "py_drf_router_call"),
        }));

        // The routes of one urls file are one API (the Django app). An include() only mounts another urls file.
        const mountsInclude = (fw.routeKindRegexes["include_mount"] ?? []).some((regex) => regex.test(text));
        // A DRF view class is a REST endpoint: its routes are the API of their resource, as the list and
        // detail routes of one viewset are. A path that names no resource is the API of its view class.
        const openIndex = lines[i]!.indexOf("(");
        const callText = openIndex >= 0 ? callArguments(lines, i, openIndex) : text;
        const { value: drfView, ruleIds: drfRuleIds } = traceRules(() =>
          detectorSignals().has(callText, "py_django_as_view") ? drfViewClassOfRoute(ctx.file.path, imports, callText) : undefined,
        );
        if (drfView) {
          const resource = firstResourceSegment(routePath ?? "");
          const group = apiGroupOfName("drf", resource ?? drfView.name);
          findings.push({
            pattern: fw.patternId,
            name: `DRF_ROUTE ${routePath}`,
            confidence: fw.confidence,
            location: { filePath: ctx.file.path, startLine: i + 1, endLine: i + 1, code: text },
            ...ruleIdField(regexRuleField(fw.pathRegex), signalRuleIds, drfRuleIds),
            properties: { framework: "drf", httpMethods: [], path: routePath, handlerType: "class_based_view", handler: drfView.name, ...group },
          });
          const classKey = `${drfView.filePath}:${drfView.line}`;
          if (!drfClassLines.has(classKey)) {
            drfClassLines.add(classKey);
            findings.push({
              pattern: fw.patternId,
              name: drfView.name,
              confidence: fw.confidence,
              location: { filePath: drfView.filePath, startLine: drfView.line, endLine: drfView.line, code: drfView.code },
              ...ruleIdField(drfRuleIds),
              properties: { framework: "drf", httpMethods: [], handlerType: "drf_view_class", controller: drfView.name, ...group },
            });
          }
          continue;
        }
        findings.push({
          pattern: fw.patternId,
          name: `DJANGO_ROUTE ${routePath}`,
          confidence: fw.confidence,
          location: {
            filePath: ctx.file.path,
            startLine: i + 1,
            endLine: i + 1,
            code: text,
          },
          ...ruleIdField(regexRuleField(fw.pathRegex), signalRuleIds),
          properties: {
            framework: isDrfRouterPath ? "drf" : "django",
            httpMethods: [],
            path: routePath,
            ...(isClassBasedView ? { handlerType: "class_based_view" } : {}),
            ...(isDrfRouterPath ? { handlerType: "viewset_route" } : {}),
            ...(mountsInclude ? {} : apiGroupOfFile(ctx.file.path)),
          },
        });
      }

      // DRF router-style registration detection:
      // router.register("users", UserViewSet, basename="user")
      if (
        normalizedLowerPath.endsWith("urls.py") &&
        (hasDrfImport || content.includes("router.register("))
      ) {
        for (let i = 0; i < lines.length; i += 1) {
          const text = lines[i].trim();
          const {
            value: { routePath, viewsetName },
            ruleIds: registerRuleIds,
          } = traceRules(() => ({
            routePath: detectorSignals().value(text, "py_drf_router_register_path"),
            viewsetName: detectorSignals().value(text, "py_drf_router_register_viewset"),
          }));
          if (routePath === undefined || viewsetName === undefined) continue;

          findings.push({
            pattern: fw.patternId,
            name: `DRF_ROUTE ${routePath}`,
            confidence: fw.confidence,
            location: {
              filePath: ctx.file.path,
              startLine: i + 1,
              endLine: i + 1,
              code: text,
            },
            ...ruleIdField(registerRuleIds),
            properties: {
              framework: "drf",
              httpMethods: [],
              path: routePath,
              handlerType: "viewset_route",
              handler: viewsetName,
              // A viewset is a resource: one API per viewset.
              ...apiGroupOfName("drf", viewsetName),
            },
          });
        }
      }

      continue;
    }

    if (fw.id === "grpc" && fw.pathRegex) {
      for (let i = 0; i < lines.length; i += 1) {
        const text = lines[i]?.trim() ?? "";
        const match = fw.pathRegex.exec(text);
        if (!match) continue;

        const routePath = match[1] ?? match[2];
        findings.push({
          pattern: fw.patternId,
          name: `GRPC ${routePath ?? "service"}`,
          confidence: fw.confidence,
          location: {
            filePath: ctx.file.path,
            startLine: i + 1,
            endLine: i + 1,
            code: text,
          },
          ...regexRuleField(fw.pathRegex),
          properties: {
            framework: fw.id,
            httpMethods: ["RPC"],
            ...(routePath ? { path: routePath } : {}),
            handlerType: "grpc_service",
          },
        });
      }
      continue;
    }

    // A route on a router object (Blueprint, APIRouter) belongs to that router: one API per router.
    const routers = declaredRouters(lines, fw.routeKindRegexes);
    const handledRouteLines = new Set<number>();
    const routerDecorators = fw.routeKindRegexes["router_decorator"] ?? [];
    if ((fw.id === "flask" || fw.id === "fastapi") && routerDecorators.length > 0) {
      for (const fn of functions) {
        const startIndex = fn.location.startLine - 1;
        for (let i = startIndex; i >= Math.max(0, startIndex - 10); i -= 1) {
          const decoratorText = lines[i]?.trim() ?? "";
          let decorated: RegExpExecArray | null = null;
          let decoratorRegex: RegExp | undefined;
          for (const regex of routerDecorators) {
            decorated = regex.exec(decoratorText);
            if (decorated) {
              decoratorRegex = regex;
              break;
            }
          }
          if (!decorated) continue;
          const [, receiver, verb, routePath, firstMethod] = decorated;
          if (!receiver || !verb) continue;
          const router = routers.get(receiver);
          if (!router && isApplicationReceiver(receiver)) continue;
          handledRouteLines.add(fn.location.startLine);
          // `.route` takes its method from methods=[...] (GET by default); `.get`, `.post` name it.
          const method = (firstMethod ?? (detectorSignals().has(verb.toLowerCase(), "route_generic_verb") ? "GET" : verb)).toUpperCase();
          findings.push({
            pattern: fw.patternId,
            name: `${method} ${routePath ?? fn.name}`,
            confidence: fw.confidence,
            location: fn.location,
            ...regexRuleField(decoratorRegex),
            properties: {
              framework: fw.id,
              httpMethods: [method],
              path: routePath,
              ...(router?.name ? apiGroupOfName(ctx.file.path, `${router.name}`) : apiGroupOfFile(ctx.file.path)),
            },
          });
          break;
        }
      }
    }

    // Decorator-based frameworks (FastAPI, Flask, Starlette, Bottle)
    for (const fn of functions) {
      if (handledRouteLines.has(fn.location.startLine)) continue;
      if (fw.id === "fastapi") {
        const hasDecorator = fn.decorators.some((d: string) =>
          fw.decoratorPrefixes.some((prefix) => d.startsWith(prefix)),
        );
        if (!hasDecorator) continue;

        const decorator = fn.decorators.find((d: string) => d.startsWith("app."));
        const startLine = fn.location.startLine;
        const {
          value: { decoratorMethod, path },
          ruleIds: fastapiRuleIds,
        } = traceRules(() => {
          const decoratorMethod = decorator ? detectorSignals().value(decorator, "py_fastapi_decorator_method") : undefined;
          let path: string | undefined;
          if (startLine > 1) {
            const decoratorLine = lines[startLine - 2]?.trim();
            const decoratorPath = decoratorLine
              ? detectorSignals().value(decoratorLine, "py_fastapi_decorator_path")
              : undefined;
            if (decoratorPath !== undefined) {
              path = decoratorPath;
            }
          }
          return { decoratorMethod, path };
        });
        const method = decoratorMethod?.toUpperCase() ?? "GET";

        const displayPath = path ?? fn.name;

        findings.push({
          pattern: fw.patternId,
          name: `${method} ${displayPath}`,
          confidence: fw.confidence,
          location: fn.location,
          ...ruleIdField(fastapiRuleIds),
          properties: {
            framework: fw.id,
            httpMethods: [method],
            path,
          },
        });
      } else if (fw.id === "flask") {
        const hasDecorator = fn.decorators.some((d: string) =>
          fw.decoratorPrefixes.some((prefix) => d.startsWith(prefix)),
        );
        if (!hasDecorator) continue;

        const startLine = fn.location.startLine;
        const { value: path, ruleIds: flaskRuleIds } = traceRules(() => {
          let found: string | undefined;
          if (startLine > 1) {
            const decoratorLine = lines[startLine - 2]?.trim();
            const flaskPath = decoratorLine
              ? detectorSignals().value(decoratorLine, "py_flask_route_path")
              : undefined;
            if (flaskPath !== undefined) {
              found = flaskPath;
            }
          }
          return found;
        });

        const name =
          path != null && path.length > 0
            ? `GET ${path}`
            : `FLASK_ROUTE ${fn.name}`;

        findings.push({
          pattern: fw.patternId,
          name,
          confidence: fw.confidence,
          location: fn.location,
          ...ruleIdField(flaskRuleIds),
          properties: {
            framework: fw.id,
            httpMethods: path ? ["GET"] : [],
            path,
          },
        });
      } else if (fw.id === "starlette") {
        const hasDecorator = fn.decorators.some((d: string) =>
          fw.decoratorPrefixes.some((prefix) => d.startsWith(prefix)),
        );
        if (!hasDecorator) continue;

        findings.push({
          pattern: fw.patternId,
          name: `STARLETTE_ROUTE ${fn.name}`,
          confidence: fw.confidence,
          location: fn.location,
          properties: {
            framework: fw.id,
            httpMethods: [],
          },
        });
      } else if (fw.id === "bottle") {
        const hasDecorator = fn.decorators.some((d: string) =>
          fw.decoratorNames.some((name) => d === name),
        );
        if (!hasDecorator) continue;

        findings.push({
          pattern: fw.patternId,
          name: `BOTTLE_ROUTE ${fn.name}`,
          confidence: fw.confidence,
          location: fn.location,
          properties: {
            framework: fw.id,
            httpMethods: [],
          },
        });
      }
    }
  }

  // DRF function-based views (e.g. @api_view(["GET"]))
  if (hasDrfImport) {
    for (const fn of functions) {
      const hasApiViewDecorator = fn.decorators.some((d: string) => d === "api_view");
      if (!hasApiViewDecorator) continue;

      const startLine = fn.location.startLine;
      const decoratorLine = startLine > 1 ? lines[startLine - 2]?.trim() ?? "" : "";
      const methodsMatch = decoratorLine.match(/\[\s*([^\]]+)\]/);
      const httpMethods =
        methodsMatch?.[1]
          ?.split(",")
          .map((method: string) => method.replace(/['"`\s]/g, "").toUpperCase())
          .filter(Boolean) ?? [];

      findings.push({
        pattern: "express_route",
        name:
          httpMethods.length > 0
            ? `${httpMethods[0]} ${fn.name}`
            : `DRF_ROUTE ${fn.name}`,
        confidence: 0.85,
        location: fn.location,
        properties: {
          framework: "drf",
          httpMethods,
          handlerType: "function_based_view",
        },
      });
    }
  }

  return findings;
}

function outboundHttpFor(ctx: PatternContext, config: UnifiedPatternConfig) {
  const libraries: RawHttpLibrary[] = config.python.externalApis.httpClients
    .filter((client) => client.clientConstructors.length > 0)
    .map((client) => ({
      name: client.clientName,
      importModules: client.importModules,
      constructors: client.clientConstructors,
      patternId: client.patternId,
      confidence: client.confidence,
    }));
  return detectPythonOutboundHttp({
    filePath: ctx.file.path,
    content: ctx.file.content ?? "",
    libraries,
    config,
  });
}

/**
 * Drop the `openai` import finding when every OpenAI client in the file is built with a
 * `base_url` on another provider's host (OpenRouter, Cerebras ...): the code imports the
 * OpenAI SDK but does not call OpenAI (DATAP-818).
 */
export function dropRedirectedOpenAiImportFindings(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
  findings: RawFinding[],
): RawFinding[] {
  if (ctx.language !== "python") return findings;
  if (!outboundHttpFor(ctx, config).openAiClientsRedirected) return findings;
  return findings.filter(
    (f) =>
      !(
        f.pattern === "external_api_call" &&
        f.properties?.client === "openai" &&
        f.properties?.serviceName === "openai"
      ),
  );
}

export function detectPythonExternalApisFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "python") return [];

  const imports = ctx.imports ?? [];
  const calls = ctx.moduleLevelCalls ?? [];
  const findings: RawFinding[] = [];

  // Raw HTTP libraries (httpx, requests, aiohttp): resolve each request call's destination
  // in the same file; the library itself is never the destination (DATAP-818).
  findings.push(...outboundHttpFor(ctx, config).findings);

  if (calls.length === 0) return findings;

  const urlHostPatterns = buildThirdPartyUrlHostPatterns(config);

  for (const client of config.python.externalApis.httpClients) {
    if (client.clientConstructors.length > 0) continue;
    const hasImport =
      client.importModules.length === 0
        ? true
        : client.importModules.some((mod) =>
            imports.some(
              (imp: { module: string | string[]; names: string | string[]; }) => imp.module.includes(mod) || imp.names.includes(mod),
            ),
          );

    if (!hasImport) continue;

    for (const call of calls) {
      const callee = call.callee ?? "";
      const matchesConfiguredCallName =
        client.callNames.length > 0 &&
        client.callNames.some((name) => callee === name);
      const matchesClientPrefix =
        client.callNames.length === 0 &&
        callee.startsWith(`${client.clientName}.`);
      if (!matchesClientPrefix && !matchesConfiguredCallName) continue;

      const snippet = call.argumentsSnippet ?? "";
      const match = client.urlRegex.exec(snippet);
      const url = match?.[1];
      const orgDomains = getActiveOrganizationDomains();
      if (
        url &&
        orgDomains &&
        orgDomains.length > 0 &&
        urlMatchesOrganizationDomains(url, orgDomains)
      ) {
        continue;
      }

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
          url,
          ...(serviceName ? { serviceName } : {}),
        },
      });
    }
  }

  return findings;
}

export function detectPythonServerlessHandlersFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  if (ctx.language !== "python") return [];

  const imports = ctx.imports ?? [];
  const functions = ctx.functions ?? [];
  const content = sourceOf(ctx);
  const lines = content.split(/\r?\n/);
  const findings: RawFinding[] = [];

  for (const handler of config.python.serverless.handlers) {
    const hasImport =
      handler.importModules.length === 0
        ? false
        : handler.importModules.some((mod) =>
            imports.some((imp: { module: string }) =>
              imp.module.includes(mod),
            ),
          );

    for (const fn of functions) {
      const lineText = lines[fn.location.startLine - 1] ?? "";
      const nameRegexesMatched = handler.functionNameRegexes.filter((re) =>
        re.test(lineText),
      );
      const matchesFunctionName = nameRegexesMatched.length > 0;
      const decoratorMatch = fn.decorators.find((decorator) =>
        handler.decoratorNames.some(
          (name) => decorator === name || decorator.startsWith(`${name}(`),
        ),
      );

      if (!matchesFunctionName && !decoratorMatch) continue;
      if (!hasImport && !decoratorMatch) continue;

      findings.push({
        pattern: handler.patternId,
        name: decoratorMatch
          ? `${handler.id} ${decoratorMatch}`
          : `${handler.id} ${fn.name}`,
        confidence: handler.confidence,
        location: fn.location,
        ...regexRuleField(...nameRegexesMatched),
        properties: {
          framework: handler.id,
          handler: fn.name,
          handlerType: "serverless_handler",
        },
      });
    }
  }

  return findings;
}


/**
 * A line that builds an `Authorization` header to send (`{"Authorization": f"Bearer {token}"}`)
 * rather than reading one from a request. The header dict is often built away from the
 * request call (a `_headers()` helper or a module constant), so the request line alone
 * does not show it is outbound.
 */
function isOutgoingHeaderDictLine(line: string | undefined): boolean {
  return line !== undefined && detectorSignals().has(line, "py_outgoing_authorization_header");
}
