/**
 * The PHP detection config, built from the rule packs (DATAP-1004 step 2b). The regexes and
 * facts live in patterns/*.rules.yaml; this module joins them into the typed view the detector
 * reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesFor, rulesFor } from "../shared/detection-rules";

export interface PhpRouteRegex {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
  /** What the rule reads (`controller_class`, `route_call`, `controller_reference`) when it is not a route line. */
  routeKind?: string;
}

export interface PhpDbClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  importNamespaces: string[];
  packageNames: string[];
  callNames: string[];
  contentRegexes: RegExp[];
  confidence: number;
}

export interface PhpAuthLibraryConfig {
  id: string;
  patternId: PatternId;
  importNamespaces: string[];
  packageNames: string[];
  callNames: string[];
  contentRegexes: RegExp[];
  strategy?: string;
  confidence: number;
}

export interface PhpRouteFrameworkConfig {
  id: string;
  patternId: PatternId;
  importNamespaces: string[];
  packageNames: string[];
  routeRegexes: PhpRouteRegex[];
  confidence: number;
}

export interface PhpServerlessHandlerConfig {
  id: string;
  patternId: PatternId;
  importNamespaces: string[];
  packageNames: string[];
  callNames: string[];
  confidence: number;
}

export interface PhpConfigLoader {
  id: string;
  importNamespaces: string[];
  packageNames: string[];
  callNames: string[];
}

export interface PhpHttpClientConfig {
  id: string;
  patternId: PatternId;
  clientName: string;
  importNamespaces: string[];
  packageNames: string[];
  callNames: string[];
  callNameSuffixes: string[];
  urlRegex: RegExp;
  confidence: number;
  /** When true, gated import/package alone emits a finding (SDK presence). */
  emitOnPresence: boolean;
}

export interface PhpPatternConfig {
  dbClients: PhpDbClientConfig[];
  pdoDsn?: {
    patternId: PatternId;
    regex: RegExp;
    name: string;
    confidence: number;
    drivers: Record<string, string>;
    defaultDatabaseType: string;
  };
  auth: {
    libraries: PhpAuthLibraryConfig[];
  };
  routes: {
    frameworks: PhpRouteFrameworkConfig[];
  };
  serverless: {
    handlers: PhpServerlessHandlerConfig[];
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
      loaders: PhpConfigLoader[];
    };
    configFile?: {
      patternId: PatternId;
      fileNameRegex: RegExp;
      name: string;
      confidence: number;
    };
  };
  externalApis: {
    httpClients: PhpHttpClientConfig[];
  };
}


const LANGUAGE = "php";

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`PHP rule packs: ${what} has no regex`);
  return regex;
}

function build(): PhpPatternConfig {
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const serverless = entriesWithRules("serverless-handlers", "serverless_handler", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const pdo = dbs.find((d) => d.entry.id === "pdo_dsn");
  const envVariable = env.find((e) => e.entry.group === "env_variable");
  const loaders = env.filter((e) => e.entry.group === "config_loader");
  const configFile = env.find((e) => e.entry.group === "config_file");

  return {
    dbClients: dbs
      .filter((d) => d.entry.id !== "pdo_dsn")
      .map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        databaseType: entry.database_type,
        importNamespaces: entry.imports,
        packageNames: entry.packages,
        callNames: entry.call_names,
        contentRegexes: regexesFor(rules, "content"),
        confidence: entry.confidence,
      })),
    pdoDsn: pdo && {
      patternId: pdo.entry.pattern_id,
      regex: required(regexesFor(pdo.rules, "connection_string")[0], "pdo_dsn"),
      name: pdo.entry.name ?? "pdo_dsn",
      confidence: pdo.entry.confidence,
      drivers: { ...(pdo.entry.drivers ?? {}) },
      defaultDatabaseType: pdo.entry.default_database_type ?? "sql",
    },
    auth: {
      libraries: auth.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importNamespaces: entry.imports,
        packageNames: entry.packages,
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
        importNamespaces: entry.imports,
        packageNames: entry.packages,
        routeRegexes: [...rulesFor(rules, "route_pattern"), ...rulesFor(rules, "path_pattern")].flatMap((rule) =>
          rule.regexes.map((regex) => ({
            regex,
            methodGroup: rule.outcome.method_group,
            pathGroup: rule.outcome.path_group,
            defaultMethod: rule.outcome.default_method,
            routeKind: rule.outcome.route_kind,
          })),
        ),
        confidence: entry.confidence,
      })),
    },
    serverless: {
      handlers: serverless.map(({ entry }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importNamespaces: entry.imports,
        packageNames: entry.packages,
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
              loaders: loaders.map(({ entry }) => ({
                id: entry.id,
                importNamespaces: entry.imports,
                packageNames: entry.packages,
                callNames: entry.call_names,
              })),
            }
          : undefined,
      configFile: configFile && {
        patternId: configFile.entry.pattern_id,
        fileNameRegex: required(regexesFor(configFile.rules, "file_name")[0], "config file name"),
        name: configFile.entry.name ?? "php_config",
        confidence: configFile.entry.confidence,
      },
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        importNamespaces: entry.imports,
        packageNames: entry.packages,
        callNames: entry.call_names,
        callNameSuffixes: entry.call_name_suffixes,
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        confidence: entry.confidence,
        emitOnPresence: entry.emit_on_presence,
      })),
    },
  };
}

let cachedConfig: PhpPatternConfig | undefined;

/** The PHP detection config, built once from the rule packs. */
export function loadPhpPatternConfig(): PhpPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
