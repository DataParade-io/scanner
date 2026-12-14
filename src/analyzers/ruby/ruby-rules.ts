/**
 * The Ruby / Rails detection config, built from the rule packs (DATAP-1004 step 2b). The regexes
 * and facts live in patterns/*.rules.yaml; this module joins them into the typed view the
 * detector reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesByRouteKind, regexesFor, rulesFor } from "../shared/detection-rules";

export interface RubyRouteRegex {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
  routeKind?: string;
  /** The API group a statement declares by itself (an engine such as Doorkeeper). */
  groupName?: string;
}

export interface RubyDatabaseYmlConfig {
  patternId: PatternId;
  filePathRegex: RegExp;
  adapterRegex: RegExp;
  databaseNameRegex: RegExp;
  confidence: number;
  drivers: Record<string, string>;
}

export interface RubyRouteFrameworkConfig {
  id: string;
  patternId: PatternId;
  filePathRegex: RegExp;
  routeRegexes: RubyRouteRegex[];
  confidence: number;
}

export interface RubyAuthLibraryConfig {
  id: string;
  patternId: PatternId;
  filePathRegex?: RegExp;
  contentRegexes: RegExp[];
  /** Content lines that declare the credentials of one class (`devise :x`, `has_secure_password`): one auth service per class. */
  perClassRegexes: RegExp[];
  /** Lines that open a class (group 1 is its name), so a declaration knows which class it sits in. */
  classScopeRegexes: RegExp[];
  strategy?: string;
  confidence: number;
}

export interface RubyCacheClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  componentSubType?: string;
  filePathRegex?: RegExp;
  contentRegexes: RegExp[];
  confidence: number;
}

export interface RubyServiceConfig {
  id: string;
  patternId: PatternId;
  componentSubType?: string;
  filePathRegex: RegExp;
  classRegex: RegExp;
  confidence: number;
}

export interface RubyExternalHttpClientConfig {
  id: string;
  patternId: PatternId;
  clientName: string;
  contentRegexes: RegExp[];
  urlRegex: RegExp;
  confidence: number;
}

export interface RubyPatternConfig {
  databaseYml: RubyDatabaseYmlConfig;
  routes: {
    frameworks: RubyRouteFrameworkConfig[];
  };
  auth: {
    libraries: RubyAuthLibraryConfig[];
  };
  cache: {
    clients: RubyCacheClientConfig[];
  };
  externalApis: {
    httpClients: RubyExternalHttpClientConfig[];
  };
  services: RubyServiceConfig[];
  /** Calls the parser records by their text, from the `creation` rules of db-clients (a Redis.new call). */
  recordedCallRegexes: RegExp[];
}


const LANGUAGE = "ruby";

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`Ruby rule packs: ${what} has no regex`);
  return regex;
}

function build(): RubyPatternConfig {
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);

  const yml = dbs.find((d) => d.entry.id === "database_yml");
  if (!yml) throw new Error("Ruby rule packs: the database_yml entry is missing from db-clients");

  return {
    databaseYml: {
      patternId: yml.entry.pattern_id,
      filePathRegex: required(regexesFor(yml.rules, "file_path")[0], "database_yml file path"),
      adapterRegex: required(regexesFor(yml.rules, "adapter")[0], "database_yml adapter"),
      databaseNameRegex: required(regexesFor(yml.rules, "database_name")[0], "database_yml database name"),
      confidence: yml.entry.confidence,
      drivers: { ...(yml.entry.drivers ?? {}) },
    },
    routes: {
      frameworks: routes.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        filePathRegex: required(regexesFor(rules, "file_path")[0], `route framework ${entry.id} file path`),
        routeRegexes: rulesFor(rules, "route_pattern").flatMap((rule) =>
          rule.regexes.map((regex) => ({
            regex,
            methodGroup: rule.outcome.method_group,
            pathGroup: rule.outcome.path_group,
            defaultMethod: rule.outcome.default_method,
            routeKind: rule.outcome.route_kind,
            groupName: rule.outcome.group_name,
          })),
        ),
        confidence: entry.confidence,
      })),
    },
    auth: {
      libraries: auth.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        filePathRegex: regexesFor(rules, "file_path")[0],
        contentRegexes: rulesFor(rules, "content")
          .filter((rule) => rule.outcome.route_kind !== "class_scope")
          .flatMap((rule) => rule.regexes),
        perClassRegexes: regexesByRouteKind(rules)["per_class_instance"] ?? [],
        classScopeRegexes: regexesByRouteKind(rules)["class_scope"] ?? [],
        strategy: entry.strategy,
        confidence: entry.confidence,
      })),
    },
    cache: {
      clients: dbs
        .filter((d) => d.entry.id !== "database_yml")
        .map(({ entry, rules }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          databaseType: entry.database_type,
          componentSubType: entry.component_sub_type,
          filePathRegex: regexesFor(rules, "file_path")[0],
          contentRegexes: regexesFor(rules, "content"),
          confidence: entry.confidence,
        })),
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        contentRegexes: regexesFor(rules, "call"),
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        confidence: entry.confidence,
      })),
    },
    recordedCallRegexes: dbs.flatMap(({ rules }) => regexesFor(rules, "creation")),
    // No Ruby service rules exist today; the detector loop stays for when they do.
    services: [],
  };
}

let cachedConfig: RubyPatternConfig | undefined;

/** The Ruby detection config, built once from the rule packs. */
export function loadRubyPatternConfig(): RubyPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
