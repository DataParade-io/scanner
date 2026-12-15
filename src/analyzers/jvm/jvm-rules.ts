/**
 * The Java and Kotlin detection config, built from the rule packs (DATAP-1004 step 2b). The
 * regexes and facts live in patterns/*.rules.yaml; this module joins them into the typed view
 * the detector reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesFor, rulesFor } from "../shared/detection-rules";

export interface JvmRouteRegex {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
}

export interface JvmAnnotationRoute {
  annotation: string;
  method?: string;
}

export interface JvmDbClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  importPackages: string[];
  packageCoordinates: string[];
  callNames: string[];
  annotationNames: string[];
  /** `creation` rules: a line that creates or opens the store (`cacheManager.createCache("vets", ...)`). */
  creationRegexes: RegExp[];
  confidence: number;
}

export interface JvmAuthLibraryConfig {
  id: string;
  patternId: PatternId;
  importPackages: string[];
  packageCoordinates: string[];
  callNames: string[];
  contentRegexes: RegExp[];
  strategy?: string;
  confidence: number;
}

export interface JvmAuthAnnotationConfig {
  id: string;
  patternId: PatternId;
  annotationNames: string[];
  strategy?: string;
  confidence: number;
}

export interface JvmRouteFrameworkConfig {
  id: string;
  patternId: PatternId;
  importPackages: string[];
  controllerAnnotations: string[];
  controllerRouteAnnotations: string[];
  /**
   * Annotations that carry a member's sub-path when the route annotation
   * itself does not — JAX-RS splits `@GET` from `@Path("/{id}")`.
   */
  pathAnnotations: string[];
  annotationRoutes: JvmAnnotationRoute[];
  routeRegexes: JvmRouteRegex[];
  confidence: number;
}

export interface JvmServerlessHandlerConfig {
  id: string;
  patternId: PatternId;
  importPackages: string[];
  packageCoordinates: string[];
  annotationNames: string[];
  baseTypes: string[];
  typeNames: string[];
  callNames: string[];
  confidence: number;
}

export interface JvmConfigLoader {
  id: string;
  importPackages: string[];
  packageCoordinates: string[];
  callNames: string[];
}

export interface JvmHttpClientConfig {
  id: string;
  patternId: PatternId;
  clientName: string;
  importPackages: string[];
  callNames: string[];
  callNameSuffixes: string[];
  urlRegex: RegExp;
  /**
   * Require a literal URL in the call arguments before emitting. Needed where
   * a client shares method names with a server routing DSL (Ktor), so a route
   * registration cannot be reported as an outbound call.
   */
  requireUrlMatch: boolean;
  confidence: number;
}

export interface JvmPatternConfig {
  dbClients: JvmDbClientConfig[];
  jdbcUrl?: {
    patternId: PatternId;
    regex: RegExp;
    name: string;
    confidence: number;
    /** JDBC sub-protocol (`jdbc:<driver>:`) → component `databaseType`. */
    drivers: Record<string, string>;
    defaultDatabaseType: string;
  };
  auth: {
    libraries: JvmAuthLibraryConfig[];
    annotations: JvmAuthAnnotationConfig[];
  };
  routes: {
    frameworks: JvmRouteFrameworkConfig[];
  };
  serverless: {
    handlers: JvmServerlessHandlerConfig[];
  };
  envConfig: {
    envVariable?: {
      patternId: PatternId;
      regex: RegExp;
      confidence: number;
    };
    propertyKeys?: {
      patternId: PatternId;
      regexes: RegExp[];
      confidence: number;
    };
    configLoaders?: {
      patternId: PatternId;
      confidence: number;
      loaders: JvmConfigLoader[];
    };
    configFile?: {
      patternId: PatternId;
      fileNameRegex: RegExp;
      name: string;
      confidence: number;
    };
  };
  externalApis: {
    httpClients: JvmHttpClientConfig[];
  };
}


const LANGUAGE = "jvm";

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`JVM rule packs: ${what} has no regex`);
  return regex;
}

function build(): JvmPatternConfig {
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const serverless = entriesWithRules("serverless-handlers", "serverless_handler", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const jdbc = dbs.find((d) => d.entry.id === "jdbc_url");
  const envVariable = env.find((e) => e.entry.group === "env_variable");
  const propertyKeys = env.find((e) => e.entry.group === "property_key");
  const loaders = env.filter((e) => e.entry.group === "config_loader");
  const configFile = env.find((e) => e.entry.group === "config_file");

  return {
    dbClients: dbs
      .filter((d) => d.entry.id !== "jdbc_url")
      .map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        databaseType: entry.database_type,
        importPackages: entry.imports,
        packageCoordinates: entry.packages,
        callNames: entry.call_names,
        annotationNames: entry.annotation_names,
        creationRegexes: regexesFor(rules, "creation"),
        confidence: entry.confidence,
      })),
    jdbcUrl: jdbc && {
      patternId: jdbc.entry.pattern_id,
      regex: required(regexesFor(jdbc.rules, "connection_string")[0], "jdbc_url"),
      name: jdbc.entry.name ?? "jdbc",
      confidence: jdbc.entry.confidence,
      drivers: { ...(jdbc.entry.drivers ?? {}) },
      defaultDatabaseType: jdbc.entry.default_database_type ?? "sql",
    },
    auth: {
      libraries: auth
        .filter((a) => a.entry.group === "library")
        .map(({ entry, rules }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          importPackages: entry.imports,
          packageCoordinates: entry.packages,
          callNames: entry.call_names,
          contentRegexes: regexesFor(rules, "content"),
          strategy: entry.strategy,
          confidence: entry.confidence,
        })),
      annotations: auth
        .filter((a) => a.entry.group === "annotation")
        .map(({ entry }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          annotationNames: entry.annotation_names,
          strategy: entry.strategy,
          confidence: entry.confidence,
        })),
    },
    routes: {
      frameworks: routes.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importPackages: entry.imports,
        controllerAnnotations: entry.controller_annotations,
        controllerRouteAnnotations: entry.controller_route_annotations,
        pathAnnotations: entry.path_annotations,
        annotationRoutes: entry.annotation_routes.map((r) => ({ annotation: r.annotation, method: r.method })),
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
    serverless: {
      handlers: serverless.map(({ entry }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importPackages: entry.imports,
        packageCoordinates: entry.packages,
        annotationNames: entry.annotation_names,
        baseTypes: entry.base_types,
        typeNames: entry.type_names,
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
      propertyKeys: propertyKeys && {
        patternId: propertyKeys.entry.pattern_id,
        regexes: regexesFor(propertyKeys.rules, "property_key"),
        confidence: propertyKeys.entry.confidence,
      },
      configLoaders:
        loaders.length > 0
          ? {
              patternId: loaders[0]!.entry.pattern_id,
              confidence: loaders[0]!.entry.confidence,
              loaders: loaders.map(({ entry }) => ({
                id: entry.id,
                importPackages: entry.imports,
                packageCoordinates: entry.packages,
                callNames: entry.call_names,
              })),
            }
          : undefined,
      configFile: configFile && {
        patternId: configFile.entry.pattern_id,
        fileNameRegex: required(regexesFor(configFile.rules, "file_name")[0], "config file name"),
        name: configFile.entry.name ?? "jvm_config",
        confidence: configFile.entry.confidence,
      },
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        importPackages: entry.imports,
        callNames: entry.call_names,
        callNameSuffixes: entry.call_name_suffixes,
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        requireUrlMatch: entry.require_url_match,
        confidence: entry.confidence,
      })),
    },
  };
}

let cachedConfig: JvmPatternConfig | undefined;

/** The Java and Kotlin detection config, built once from the rule packs. */
export function loadJvmPatternConfig(): JvmPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
