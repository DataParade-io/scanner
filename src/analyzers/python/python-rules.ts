/**
 * The Python detection config, built from the rule packs (DATAP-1004 step 2b). The regexes and
 * facts live in patterns/*.rules.yaml; this module joins them into the typed view the detector
 * reads.
 */
import { type PatternId } from "../../core/types/detection";
import { entriesWithRules, regexesByRouteKind, regexesFor } from "../shared/detection-rules";

export interface PythonDbClientConfig {
  id: string;
  patternId: PatternId;
  databaseType: string;
  importModules: string[];
  /** Matches a call to one of the client's connect or create functions, such as `\b(connect)\s*\(`. */
  callRegex?: RegExp;
  confidence: number;
  heuristics: {
    usesObjectsAttribute: boolean;
  };
}

export interface PythonPatternConfig {
  dbClients: PythonDbClientConfig[];
  auth: {
    jwt?: {
      patternId: PatternId;
      importModules: string[];
      contentRegexes: RegExp[];
      strategy?: string;
      confidence: number;
    };
    decorators: Array<{
      id: string;
      patternId: PatternId;
      callRegex: RegExp;
      confidence: number;
    }>;
    libraries: Array<{
      id: string;
      patternId: PatternId;
      importModules: string[];
      contentRegexes: RegExp[];
      strategy?: string;
      /**
       * The match is a request header (`Authorization: Bearer ...`). When the header is sent
       * on an outbound request it is a credential for that API, not an auth service of this
       * code, so it is not reported (DATAP-818).
       */
      outgoingHeader: boolean;
      confidence: number;
    }>;
  };
  serverless: {
    handlers: Array<{
      id: string;
      patternId: PatternId;
      importModules: string[];
      functionNameRegexes: RegExp[];
      decoratorNames: string[];
      confidence: number;
    }>;
  };
  routes: {
    frameworks: Array<{
      id: string;
      patternId: PatternId;
      importModules: string[];
      decoratorPrefixes: string[];
      decoratorNames: string[];
      urlsFileSuffix?: string;
      pathRegex?: RegExp;
      /** Rules that read a router declaration or a view reference instead of a route line, by `route_kind`. */
      routeKindRegexes: Record<string, RegExp[]>;
      confidence: number;
    }>;
  };
  envConfig: {
    envVariable?: {
      patternId: PatternId;
      regex: RegExp;
      confidence: number;
    };
    djangoSettings?: {
      patternId: PatternId;
      fileSuffix: string;
      name: string;
      confidence: number;
    };
    dotenvConfig?: {
      patternId: PatternId;
      requiresOsImport: boolean;
      contentSubstring: string;
      name: string;
      confidence: number;
    };
  };
  externalApis: {
    httpClients: Array<{
      id: string;
      patternId: PatternId;
      clientName: string;
      importModules: string[];
      callNames: string[];
      /**
       * Session/client classes of a raw HTTP library (`AsyncClient`, `Session`). When set,
       * request calls are resolved to their destination host in the same file (DATAP-818).
       */
      clientConstructors: string[];
      urlRegex: RegExp;
      confidence: number;
    }>;
  };
}


const LANGUAGE = "python";

function required(regex: RegExp | undefined, what: string): RegExp {
  if (!regex) throw new Error(`Python rule packs: ${what} has no regex`);
  return regex;
}

function build(): PythonPatternConfig {
  const routes = entriesWithRules("routes", "route", LANGUAGE);
  const dbs = entriesWithRules("db-clients", "db_client", LANGUAGE);
  const auth = entriesWithRules("auth-libraries", "auth_library", LANGUAGE);
  const serverless = entriesWithRules("serverless-handlers", "serverless_handler", LANGUAGE);
  const external = entriesWithRules("external-apis", "external_api", LANGUAGE);
  const env = entriesWithRules("env-config", "env_config", LANGUAGE);

  const jwt = auth.find((a) => a.entry.group === "jwt");
  const envVariable = env.find((e) => e.entry.group === "env_variable");
  const djangoSettings = env.find((e) => e.entry.group === "config_file");
  const dotenv = env.find((e) => e.entry.group === "config_loader");

  return {
    dbClients: dbs.map(({ entry, rules }) => ({
      id: entry.id,
      patternId: entry.pattern_id,
      databaseType: entry.database_type,
      importModules: entry.imports,
      callRegex: regexesFor(rules, "creation")[0],
      confidence: entry.confidence,
      heuristics: { usesObjectsAttribute: entry.uses_objects_attribute },
    })),
    auth: {
      jwt: jwt && {
        patternId: jwt.entry.pattern_id,
        importModules: jwt.entry.imports,
        contentRegexes: regexesFor(jwt.rules, "content"),
        strategy: jwt.entry.strategy,
        confidence: jwt.entry.confidence,
      },
      decorators: auth
        .filter((a) => a.entry.group === "decorator")
        .map(({ entry, rules }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          callRegex: required(regexesFor(rules, "call")[0], `auth decorator ${entry.id}`),
          confidence: entry.confidence,
        })),
      libraries: auth
        .filter((a) => a.entry.group === "library")
        .map(({ entry, rules }) => ({
          id: entry.id,
          patternId: entry.pattern_id,
          contentRegexes: regexesFor(rules, "content"),
          importModules: entry.imports,
          strategy: entry.strategy,
          outgoingHeader: entry.outgoing_header,
          confidence: entry.confidence,
        })),
    },
    serverless: {
      handlers: serverless.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importModules: entry.imports,
        functionNameRegexes: regexesFor(rules, "handler"),
        decoratorNames: entry.decorator_names,
        confidence: entry.confidence,
      })),
    },
    routes: {
      frameworks: routes.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        importModules: entry.imports,
        decoratorPrefixes: entry.decorator_prefixes,
        decoratorNames: entry.decorator_names,
        urlsFileSuffix: entry.urls_file_suffix,
        pathRegex: regexesFor(rules, "path_pattern")[0],
        routeKindRegexes: regexesByRouteKind(rules),
        confidence: entry.confidence,
      })),
    },
    envConfig: {
      envVariable: envVariable && {
        patternId: envVariable.entry.pattern_id,
        regex: required(regexesFor(envVariable.rules, "env_variable")[0], "env variable"),
        confidence: envVariable.entry.confidence,
      },
      djangoSettings: djangoSettings && {
        patternId: djangoSettings.entry.pattern_id,
        fileSuffix: djangoSettings.entry.file_suffix ?? "settings.py",
        name: djangoSettings.entry.name ?? "django_settings",
        confidence: djangoSettings.entry.confidence,
      },
      dotenvConfig: dotenv && {
        patternId: dotenv.entry.pattern_id,
        requiresOsImport: dotenv.entry.requires_os_import ?? true,
        contentSubstring: dotenv.entry.content_substring ?? "",
        name: dotenv.entry.name ?? "dotenv_config",
        confidence: dotenv.entry.confidence,
      },
    },
    externalApis: {
      httpClients: external.map(({ entry, rules }) => ({
        id: entry.id,
        patternId: entry.pattern_id,
        clientName: entry.client_name,
        importModules: entry.imports,
        callNames: entry.call_names,
        clientConstructors: entry.client_constructors,
        urlRegex: required(regexesFor(rules, "url")[0], `external api ${entry.id} url`),
        confidence: entry.confidence,
      })),
    },
  };
}

let cachedConfig: PythonPatternConfig | undefined;

/** The Python detection config, built once from the rule packs. */
export function loadPythonPatternConfig(): PythonPatternConfig {
  cachedConfig ??= build();
  return cachedConfig;
}
