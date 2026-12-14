/**
 * The Go detection config, built from the rule packs (DATAP-1004 step 2b). The regexes and
 * facts live in patterns/*.rules.yaml; this module joins them into the typed view the detector
 * reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesByRouteKind, regexesFor, rulesFor } from "../shared/detection-rules";

export interface GoRouteRegex {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
  routeKind?: string;
}

export interface GoDbClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  importPaths: string[];
  callNames: string[];
  confidence: number;
}

export interface GoAuthLibraryConfig {
  id: string;
  patternId: PatternId;
  importPaths: string[];
  callNames: string[];
  contentRegexes: RegExp[];
  strategy?: string;
  confidence: number;
}

export interface GoRouteFrameworkConfig {
  id: string;
  patternId: PatternId;
  importPaths: string[];
  routeRegexes: GoRouteRegex[];
  /** Rules that read a route group (a block or a variable that carries a path prefix), by `route_kind`. */
  routeKindRegexes: Record<string, RegExp[]>;
  confidence: number;
}

export interface GoServerlessHandlerConfig {
  id: string;
  patternId: PatternId;
  importPaths: string[];
  callNames: string[];
  confidence: number;
}

export interface GoConfigLoader {
  id: string;
  importPaths: string[];
  callNames: string[];
}

export interface GoHttpClientConfig {
  id: string;
  patternId: PatternId;
  clientName: string;
  importPaths: string[];
  callNames: string[];
  callNameSuffixes: string[];
  urlRegex: RegExp;
  confidence: number;
}

export interface GoPatternConfig {
  dbClients: GoDbClientConfig[];
  sqlOpen?: {
    patternId: PatternId;
    regex: RegExp;
    name: string;
    confidence: number;
    /** Driver name (as passed to `sql.Open`) → component `databaseType`. */
    drivers: Record<string, string>;
    defaultDatabaseType: string;
  };
  auth: {
    libraries: GoAuthLibraryConfig[];
  };
  routes: {
    frameworks: GoRouteFrameworkConfig[];
  };
  serverless: {
    handlers: GoServerlessHandlerConfig[];
  };
  envConfig: {
    envVariable?: {
      patternId: PatternId;
      regex: RegExp;
      confidence: number;
    };
    configLoaders?: {
      patternId: PatternId;
      confidence: number;
      loaders: GoConfigLoader[];
    };
    configFile?: {
      patternId: PatternId;
      fileNameRegex: RegExp;
      name: string;
      confidence: number;
    };
  };
  externalApis: {
    httpClients: GoHttpClientConfig[];
  };
}


const LANGUAGE = "go";

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`Go rule packs: ${what} has no regex`);
  return regex;
}

function build(): GoPatternConfig {
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const serverless = entriesWithRules("serverless-handlers", "serverless_handler", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const sqlOpen = dbs.find((d) => d.entry.id === "sql_open");
  const envVariable = env.find((e) => e.entry.group === "env_variable");
  const loaders = env.filter((e) => e.entry.group === "config_loader");
  const configFile = env.find((e) => e.entry.group === "config_file");

  return {
    dbClients: dbs
      .filter((d) => d.entry.id !== "sql_open")
      .map(({ entry }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        databaseType: entry.database_type,
        importPaths: entry.imports,
        callNames: entry.call_names,
        confidence: entry.confidence,
      })),
    sqlOpen: sqlOpen && {
      patternId: sqlOpen.entry.pattern_id,
      regex: required(regexesFor(sqlOpen.rules, "connection_string")[0], "sql_open"),
      name: sqlOpen.entry.name ?? "database_sql",
      confidence: sqlOpen.entry.confidence,
      drivers: { ...(sqlOpen.entry.drivers ?? {}) },
      defaultDatabaseType: sqlOpen.entry.default_database_type ?? "sql",
    },
    auth: {
      libraries: auth.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importPaths: entry.imports,
        callNames: entry.call_names,
        contentRegexes: regexesFor(rules, "content"),
        strategy: entry.strategy,
        confidence: entry.confidence,
      })),
    },
    routes: {
      frameworks: routes.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importPaths: entry.imports,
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
    serverless: {
      handlers: serverless.map(({ entry }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importPaths: entry.imports,
        callNames: entry.call_names,
        confidence: entry.confidence,
      })),
    },
    envConfig: {
      envVariable: envVariable && {
        patternId: envVariable.entry.pattern_id,
        regex: required(regexesFor(envVariable.rules, "env_variable")[0], "env variable"),
        confidence: envVariable.entry.confidence,
      },
      configLoaders:
        loaders.length > 0
          ? {
              patternId: loaders[0]!.entry.pattern_id,
              confidence: loaders[0]!.entry.confidence,
              loaders: loaders.map(({ entry }) => ({ id: entry.id, importPaths: entry.imports, callNames: entry.call_names })),
            }
          : undefined,
      configFile: configFile && {
        patternId: configFile.entry.pattern_id,
        fileNameRegex: required(regexesFor(configFile.rules, "file_name")[0], "config file name"),
        name: configFile.entry.name ?? "go_config",
        confidence: configFile.entry.confidence,
      },
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        importPaths: entry.imports,
        callNames: entry.call_names,
        callNameSuffixes: entry.call_name_suffixes,
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        confidence: entry.confidence,
      })),
    },
  };
}

let cachedConfig: GoPatternConfig | undefined;

/** The Go detection config, built once from the rule packs. */
export function loadGoPatternConfig(): GoPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
