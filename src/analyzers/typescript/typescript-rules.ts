/**
 * The TypeScript/JavaScript detection config, built from the rule packs (DATAP-1004 step 2b).
 * The regexes and facts live in patterns/*.rules.yaml; this module only joins them into the
 * typed view the detectors read.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, envConfigLists, regexesByRouteKind, regexesFor, rulesFor } from "../shared/detection-rules";

/** Normalized config entries (after validation); patternId is guaranteed valid. */
export interface WithPatternId {
  patternId: PatternId;
}

export interface RouteRegexConfig {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
  routeKind?: string;
}

export interface RouteFrameworkConfig extends WithPatternId {
  id: string;
  imports: string[];
  routeCallRegexes: RegExp[];
  controllerDecoratorRegexes: RegExp[];
  routeDecoratorRegexes: RegExp[];
  routeRegexes: RouteRegexConfig[];
  /** Rules that read a controller class, a file path or an app creation instead of a route line, by `route_kind`. */
  routeKindRegexes: Record<string, RegExp[]>;
  confidence: number;
}

export interface DbClientConfig extends WithPatternId {
  id: string;
  databaseType: string;
  importModules: string[];
  creationRegexes: RegExp[];
  /** Confidence when a creation regex matches; import-only uses confidence - 0.2 (min 0.5). */
  confidence: number;
}

export interface AuthLibraryConfig extends WithPatternId {
  id: string;
  importFragments: string[];
  callRegexes: RegExp[];
  contentRegexes: RegExp[];
  filePathRegex?: RegExp;
  componentSubType?: string;
  strategy?: string;
  confidence: number;
}

export interface ServerlessHandlerConfig extends WithPatternId {
  id: string;
  importModules: string[];
  handlerRegexes: RegExp[];
  typeNames: string[];
  confidence: number;
}

/**
 * A raw HTTP library whose request URLs the TS/JS AST detector resolves (DATAP-818). Its
 * line regexes then stay off, so the library is never reported as a destination.
 */
export interface RawHttpClientConfig {
  /** Import specifiers that load it (`axios`, `node-fetch`). */
  modules: string[];
  /** The default import is itself a request function (`axios(url)`, `got(url)`). */
  callable: boolean;
  /** Named exports that are request functions (`fetch` from undici). */
  namedFunctions: string[];
  /** Factory methods returning a configured instance (`axios.create`, `got.extend`). */
  instanceFactories: string[];
  /** Option keys that hold the instance base URL (`baseURL`, `prefixUrl`). */
  baseUrlKeys: string[];
}

export interface ExternalApiClientConfig extends WithPatternId {
  id: string;
  clientName: string;
  importFragments: string[];
  callRegexes: RegExp[];
  confidence: number;
  rawHttp?: RawHttpClientConfig;
}

export interface ConfigLoaderConfig extends WithPatternId {
  id: string;
  importFragments: string[];
  callRegexes: RegExp[];
  name: string;
  confidence: number;
}

export interface ConfigKeyConfig extends WithPatternId {
  name: string;
  confidence: number;
}

export interface HeuristicsConfig {
  processEnv: { regex: RegExp; confidence: number };
  sqlKeyword: {
    regex: RegExp;
    patternId: PatternId;
    confidence: number;
  };
  nextRouteHandler: { regex: RegExp; confidence: number; segmentRegexes: RegExp[] };
  configKeyAccess: { regex: RegExp };
}

export interface TypeScriptPatternConfig {
  routes: {
    frameworks: RouteFrameworkConfig[];
  };
  dbClients: DbClientConfig[];
  auth: {
    libraries: AuthLibraryConfig[];
  };
  serverless: {
    handlers: ServerlessHandlerConfig[];
  };
  externalApis: {
    httpClients: ExternalApiClientConfig[];
  };
  configLoaders: ConfigLoaderConfig[];
  heuristics: HeuristicsConfig;
  envVariables: {
    importantKeys: string[];
  };
  configKeys: {
    keys: ConfigKeyConfig[];
  };
}


const LANGUAGE = "typescript";

function onlyRegex(rules: ReturnType<typeof rulesFor>, role: string): RegExp | undefined {
  return rulesFor(rules, role)[0]?.regexes[0];
}

function build(): TypeScriptPatternConfig {
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const serverless = entriesWithRules("serverless-handlers", "serverless_handler", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const heuristic = <K extends "route" | "db_client" | "env_config">(list: ReturnType<typeof entriesWithRules<K>>, id: string, role: string) => {
    const found = list.find((e) => (e.entry as { id: string }).id === id);
    if (!found) throw new Error(`TypeScript heuristic "${id}" is missing from the rule packs`);
    const regex = onlyRegex(found.rules as never, role);
    if (!regex) throw new Error(`TypeScript heuristic "${id}" has no ${role} rule`);
    return { regex, confidence: found.entry.confidence, patternId: found.entry.pattern_id as PatternId };
  };

  const sqlKeyword = heuristic(dbs, "sql_keyword", "sql_keyword");
  const nextRouteHandler = heuristic(routes, "next_route_handler", "handler_export");
  const processEnv = heuristic(env, "process_env", "env_variable");
  const configKeyAccess = heuristic(env, "config_key_access", "config_key_access");

  const envSettings = envConfigLists(LANGUAGE);

  return {
    routes: {
      frameworks: routes
        .filter((r) => r.entry.id !== "next_route_handler")
        .map(({ entry, rules }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          imports: entry.imports,
          routeCallRegexes: regexesFor(rules, "call"),
          controllerDecoratorRegexes: regexesFor(rules, "controller_decorator"),
          routeDecoratorRegexes: regexesFor(rules, "route_decorator"),
          routeRegexes: rulesFor(rules, "route_pattern").flatMap((rule) =>
            rule.regexes.map((regex) => ({
              regex,
              methodGroup: rule.outcome.method_group,
              pathGroup: rule.outcome.path_group,
              defaultMethod: rule.outcome.default_method,
              routeKind: rule.outcome.route_kind,
            })),
          ),
          routeKindRegexes: regexesByRouteKind(rules),
          confidence: entry.confidence,
        })),
    },
    dbClients: dbs
      .filter((d) => d.entry.id !== "sql_keyword")
      .map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        databaseType: entry.database_type,
        importModules: entry.imports,
        creationRegexes: regexesFor(rules, "creation"),
        confidence: entry.confidence,
      })),
    auth: {
      libraries: auth.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importFragments: entry.imports,
        callRegexes: regexesFor(rules, "call"),
        contentRegexes: regexesFor(rules, "content"),
        filePathRegex: onlyRegex(rules, "file_path"),
        componentSubType: entry.component_sub_type,
        strategy: entry.strategy,
        confidence: entry.confidence,
      })),
    },
    serverless: {
      handlers: serverless.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importModules: entry.imports,
        handlerRegexes: regexesFor(rules, "handler"),
        typeNames: entry.type_names,
        confidence: entry.confidence,
      })),
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        importFragments: entry.imports,
        callRegexes: regexesFor(rules, "call"),
        confidence: entry.confidence,
        ...(entry.raw_http
          ? {
              rawHttp: {
                modules: entry.raw_http.modules,
                callable: entry.raw_http.callable,
                namedFunctions: entry.raw_http.named_functions,
                instanceFactories: entry.raw_http.instance_factories,
                baseUrlKeys: entry.raw_http.base_url_keys,
              },
            }
          : {}),
      })),
    },
    configLoaders: env
      .filter((e) => e.entry.group === "config_loader")
      .map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importFragments: entry.imports,
        callRegexes: regexesFor(rules, "call"),
        name: entry.name ?? entry.id,
        confidence: entry.confidence,
      })),
    heuristics: {
      processEnv: { regex: processEnv.regex, confidence: processEnv.confidence },
      sqlKeyword,
      nextRouteHandler: {
        regex: nextRouteHandler.regex,
        confidence: nextRouteHandler.confidence,
        segmentRegexes: regexesFor(routes.find((r) => r.entry.id === "next_route_handler")?.rules ?? [], "file_path"),
      },
      configKeyAccess: { regex: configKeyAccess.regex },
    },
    envVariables: { importantKeys: envSettings.importantKeys },
    configKeys: { keys: envSettings.configKeys },
  };
}

let cachedConfig: TypeScriptPatternConfig | undefined;

/** The TypeScript detection config, built once from the rule packs. */
export function loadTypeScriptPatternConfig(): TypeScriptPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
