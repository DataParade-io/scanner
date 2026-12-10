/**
 * The C and C++ detection config, built from the rule packs (DATAP-1004 step 2b). The regexes
 * and facts live in patterns/*.rules.yaml; this module joins them into the typed view the
 * detector reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesFor, rulesFor } from "../shared/detection-rules";

export interface CppRouteRegex {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
}

export interface CppDbClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  /** Package-manager names (vcpkg/Conan/CMake), matched against manifests. */
  packageNames: string[];
  includeHeaders: string[];
  callNames: string[];
  callNamePrefixes: string[];
  contentRegexes: RegExp[];
  confidence: number;
}

export interface CppAuthLibraryConfig {
  id: string;
  patternId: PatternId;
  packageNames: string[];
  includeHeaders: string[];
  callNames: string[];
  contentRegexes: RegExp[];
  strategy?: string;
  confidence: number;
}

export interface CppRouteFrameworkConfig {
  id: string;
  patternId: PatternId;
  includeHeaders: string[];
  routeRegexes: CppRouteRegex[];
  confidence: number;
}

export interface CppHttpClientConfig {
  id: string;
  patternId: PatternId;
  clientName: string;
  includeHeaders: string[];
  callNames: string[];
  callNamePrefixes: string[];
  urlRegex: RegExp;
  confidence: number;
}

export interface CppPatternConfig {
  dbClients: CppDbClientConfig[];
  auth: {
    libraries: CppAuthLibraryConfig[];
  };
  routes: {
    frameworks: CppRouteFrameworkConfig[];
  };
  envConfig: {
    envVariable?: {
      patternId: PatternId;
      regex: RegExp;
      confidence: number;
    };
    configFile?: {
      patternId: PatternId;
      fileNameRegex: RegExp;
      name: string;
      confidence: number;
    };
  };
  externalApis: {
    httpClients: CppHttpClientConfig[];
  };
}


const LANGUAGE = "cpp";

/** Header paths and package names are compared case-insensitively, so the config holds them in lower case. */
const lower = (values: string[]): string[] => values.map((v) => v.toLowerCase());

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`C++ rule packs: ${what} has no regex`);
  return regex;
}

function build(): CppPatternConfig {
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const envVariable = env.find((e) => e.entry.group === "env_variable");
  const configFile = env.find((e) => e.entry.group === "config_file");

  return {
    dbClients: dbs.map(({ entry, rules }) => ({
      id: entry.id,
      patternId: entry.pattern_id,
      databaseType: entry.database_type,
      packageNames: lower(entry.packages),
      includeHeaders: lower(entry.imports),
      callNames: entry.call_names,
      callNamePrefixes: entry.call_name_prefixes,
      contentRegexes: regexesFor(rules, "content"),
      confidence: entry.confidence,
    })),
    auth: {
      libraries: auth.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        packageNames: lower(entry.packages),
        includeHeaders: lower(entry.imports),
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
        includeHeaders: lower(entry.imports),
        routeRegexes: rulesFor(rules, "route_pattern").flatMap((rule) =>
          rule.regexes.map((regex) => ({
            regex,
            methodGroup: rule.outcome.method_group,
            pathGroup: rule.outcome.path_group,
            defaultMethod: rule.outcome.default_method,
          })),
        ),
        confidence: entry.confidence,
      })),
    },
    envConfig: {
      envVariable: envVariable && {
        patternId: envVariable.entry.pattern_id,
        regex: required(regexesFor(envVariable.rules, "env_variable")[0], "env variable"),
        confidence: envVariable.entry.confidence,
      },
      configFile: configFile && {
        patternId: configFile.entry.pattern_id,
        fileNameRegex: required(regexesFor(configFile.rules, "file_name")[0], "config file name"),
        name: configFile.entry.name ?? "cpp_config",
        confidence: configFile.entry.confidence,
      },
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        includeHeaders: lower(entry.imports),
        callNames: entry.call_names,
        callNamePrefixes: entry.call_name_prefixes,
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        confidence: entry.confidence,
      })),
    },
  };
}

let cachedConfig: CppPatternConfig | undefined;

/** The C and C++ detection config, built once from the rule packs. */
export function loadCppPatternConfig(): CppPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
