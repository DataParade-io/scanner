/**
 * The C# / .NET detection config, built from the rule packs (DATAP-1004 step 2b). The regexes and
 * facts live in patterns/*.rules.yaml; this module joins them into the typed view the detector
 * reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesByRouteKind, regexesFor, rulesFor } from "../shared/detection-rules";

export interface CSharpRouteRegex {
  regex: RegExp;
  methodGroup?: number;
  pathGroup?: number;
  defaultMethod?: string;
  routeKind?: string;
}

export interface CSharpAttributeRoute {
  attribute: string;
  method?: string;
}

export interface CSharpDbClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  usingNamespaces: string[];
  callNames: string[];
  baseTypes: string[];
  instanceByCallArgument: boolean;
  confidence: number;
}

export interface CSharpAuthLibraryConfig {
  id: string;
  patternId: PatternId;
  usingNamespaces: string[];
  callNames: string[];
  strategy?: string;
  confidence: number;
}

export interface CSharpAuthAttributeConfig {
  id: string;
  patternId: PatternId;
  attributeNames: string[];
  strategy?: string;
  confidence: number;
}

export interface CSharpRouteFrameworkConfig {
  id: string;
  patternId: PatternId;
  usingNamespaces: string[];
  attributeRoutes: CSharpAttributeRoute[];
  controllerAttributes: string[];
  controllerRouteAttributes: string[];
  controllerBaseTypes: string[];
  routeRegexes: CSharpRouteRegex[];
  /** Rules that read a route group declaration (MapGroup), by `route_kind`. */
  routeKindRegexes: Record<string, RegExp[]>;
  confidence: number;
}

export interface CSharpServerlessHandlerConfig {
  id: string;
  patternId: PatternId;
  usingNamespaces: string[];
  attributeNames: string[];
  typeNames: string[];
  confidence: number;
}

export interface CSharpHttpClientConfig {
  id: string;
  patternId: PatternId;
  clientName: string;
  usingNamespaces: string[];
  callNames: string[];
  callNameSuffixes: string[];
  urlRegex: RegExp;
  confidence: number;
}

export interface CSharpPatternConfig {
  dbClients: CSharpDbClientConfig[];
  auth: {
    libraries: CSharpAuthLibraryConfig[];
    attributes: CSharpAuthAttributeConfig[];
  };
  routes: {
    frameworks: CSharpRouteFrameworkConfig[];
  };
  serverless: {
    handlers: CSharpServerlessHandlerConfig[];
  };
  envConfig: {
    envVariable?: {
      patternId: PatternId;
      regex: RegExp;
      confidence: number;
    };
    configurationKeys?: {
      patternId: PatternId;
      regexes: RegExp[];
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
    httpClients: CSharpHttpClientConfig[];
  };
}


const LANGUAGE = "csharp";

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`C# rule packs: ${what} has no regex`);
  return regex;
}

function build(): CSharpPatternConfig {
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const serverless = entriesWithRules("serverless-handlers", "serverless_handler", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const envVariable = env.find((e) => e.entry.group === "env_variable");
  const configurationKeys = env.find((e) => e.entry.group === "property_key");
  const configFile = env.find((e) => e.entry.group === "config_file");

  return {
    dbClients: dbs.map(({ entry }) => ({
      id: entry.id,
      patternId: entry.pattern_id,
      databaseType: entry.database_type,
      usingNamespaces: entry.imports,
      callNames: entry.call_names,
      baseTypes: entry.base_types,
      instanceByCallArgument: entry.instance_by_call_argument,
      confidence: entry.confidence,
    })),
    auth: {
      libraries: auth
        .filter((a) => a.entry.group === "library")
        .map(({ entry }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          usingNamespaces: entry.imports,
          callNames: entry.call_names,
          strategy: entry.strategy,
          confidence: entry.confidence,
        })),
      attributes: auth
        .filter((a) => a.entry.group === "annotation")
        .map(({ entry }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          attributeNames: entry.annotation_names,
          strategy: entry.strategy,
          confidence: entry.confidence,
        })),
    },
    routes: {
      frameworks: routes.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        usingNamespaces: entry.imports,
        attributeRoutes: entry.annotation_routes.map((r) => ({ attribute: r.annotation, method: r.method })),
        controllerAttributes: entry.controller_annotations,
        controllerRouteAttributes: entry.controller_route_annotations,
        controllerBaseTypes: entry.controller_base_types,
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
        usingNamespaces: entry.imports,
        attributeNames: entry.annotation_names,
        typeNames: entry.type_names,
        confidence: entry.confidence,
      })),
    },
    envConfig: {
      envVariable: envVariable && {
        patternId: envVariable.entry.pattern_id,
        regex: required(regexesFor(envVariable.rules, "env_variable")[0], "env variable"),
        confidence: envVariable.entry.confidence,
      },
      configurationKeys: configurationKeys && {
        patternId: configurationKeys.entry.pattern_id,
        regexes: regexesFor(configurationKeys.rules, "property_key"),
        confidence: configurationKeys.entry.confidence,
      },
      configFile: configFile && {
        patternId: configFile.entry.pattern_id,
        fileNameRegex: required(regexesFor(configFile.rules, "file_name")[0], "config file name"),
        name: configFile.entry.name ?? "dotnet_config",
        confidence: configFile.entry.confidence,
      },
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        usingNamespaces: entry.imports,
        callNames: entry.call_names,
        callNameSuffixes: entry.call_name_suffixes,
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        confidence: entry.confidence,
      })),
    },
  };
}

let cachedConfig: CSharpPatternConfig | undefined;

/** The C# detection config, built once from the rule packs. */
export function loadCSharpPatternConfig(): CSharpPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
