/**
 * Pack kinds. A pack names its kind; the kind fixes the shape of the pack's `settings` and
 * of each rule's `outcome`. Add a kind here when a new family of rules needs its own
 * outcome shape. Everything else about a rule (id, match, fixtures, ...) is the same for
 * every pack and lives in schema.ts.
 */
import { z } from "zod";

import { dataflowPiiKinds } from "./kinds-dataflow-pii";
import { analyzeKinds } from "./kinds-analyze";
import { infrastructureKinds } from "./kinds-infrastructure";
import { analyzerKinds } from "./kinds-analyzers";
import { signalKinds } from "./kinds-signals";
import { threatModelKinds } from "./kinds-threat-model";
import { PATTERN_IDS, type PatternId } from "../core/types/detection";

/** Flow control evidence (patterns/flow-controls.rules.yaml). */
const flowControl = {
  settings: z.strictObject({
    /** Flow types that are not checked. */
    skip_flow_types: z.array(z.string()).default([]),
  }),
  outcome: z.strictObject({
    control: z.string().min(1),
    effect: z.enum(["mitigates", "weakens"]),
    /** True when an SDK client takes this control as a constructor argument. */
    sdk: z.boolean().default(false),
  }),
};

/** Authentication evidence (patterns/flow-authentication.rules.yaml). */
const flowAuthentication = {
  settings: z.strictObject({
    window: z.strictObject({
      max_lines_before: z.number().int().positive(),
      lines_after: z.number().int().nonnegative(),
      helper_lines: z.number().int().positive(),
    }),
    skip_flow_types: z.array(z.string()).default([]),
    /** Arguments that pass credentials or headers to a request. */
    credential_arguments: z.array(z.string().min(1)).min(1),
  }),
  outcome: z.strictObject({
    kind: z.string().min(1),
    /** True when an SDK client takes this kind of credential as a constructor argument. */
    sdk: z.boolean().default(false),
  }),
};


// ---------------------------------------------------------------------------------------
// DATAP-1004 step 3: data-flow heuristics. Kept together so other steps add kinds above or below.
// ---------------------------------------------------------------------------------------

const DATA_FLOW_TYPES = ["api_call", "database_query", "message_queue", "file_transfer", "webhook", "rpc", "data_transfer"] as const;

/** The flow type that a piece of code implies (patterns/flow-type.rules.yaml). First match by priority wins. */
const flowType = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    flow_type: z.enum(DATA_FLOW_TYPES),
  }),
};

/**
 * A named signal that code or a path carries (patterns/flow-structure.rules.yaml and others).
 * The caller asks "is signal X in this text". `value` holds a capture, such as a URL or a score.
 */
const spanSignal = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    signal: z.string().regex(/^[a-z][a-z0-9_]*$/, "use lowercase letters, digits and _"),
    value: z.string().optional(),
    /** A list that a rule gives (the component names an auth library maps to). Read with `list`. */
    values: z.array(z.string().min(1)).optional(),
  }),
};

/** A personal-data category that code names (patterns/data-category.rules.yaml). */
const dataCategory = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    /** A concept CURIE of the personal-data taxonomy, such as pd:Password. */
    category: z.string().regex(/^(?:pd|dpx):[A-Za-z]+$/, "use a taxonomy CURIE such as pd:Password"),
  }),
};

/** Which component sub type the owner of some evidence probably has (patterns/component-resolution.rules.yaml). */
const subtypePreference = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    prefer: z.string().min(1),
    /** `text` rules read the code; `path` rules read the file path. */
    on: z.enum(["text", "path"]).default("text"),
    /** Put the sub type first in the list instead of last. */
    first: z.boolean().default(false),
    /** True for rules the caller applies after the sub types that follow from the flow type. */
    after_flow_type: z.boolean().default(false),
  }),
};

const INTERACTION_CHANNELS = ["cli", "web_gui", "mobile_app", "desktop_app", "api_direct", "mcp"] as const;

/** How a person or agent uses a service (patterns/interaction-channel.rules.yaml). */
const interactionChannel = {
  settings: z.strictObject({
    /** Languages whose source files are read for code signals. */
    code_languages: z.array(z.string().min(1)).min(1),
    /** Package names in package.json `dependencies` that show a channel, per channel. */
    package_dependencies: z.partialRecord(z.enum(INTERACTION_CHANNELS), z.array(z.string().min(1)).min(1)),
  }),
  outcome: z.strictObject({
    channel: z.enum(INTERACTION_CHANNELS),
    /** Label that the evidence records. */
    signal: z.string().min(1),
    /** The signal counts only in a file that is a command-line entry point of this language. */
    entry_point: z.enum(["python", "go"]).optional(),
    /** Set on rules that read the transport of an MCP server. */
    transport: z.enum(["stdio", "http"]).optional(),
  }),
};

// ---------------------------------------------------------------------------------------
// Language detection packs (DATAP-1004 step 2b)
//
// One kind per SECTION of a language pattern file, shared by every language: routes,
// database clients, authentication, serverless handlers, external API clients and
// environment/config. A pack holds the rules of one section for all languages (each rule
// names its language).
//
// Each pack has two parts:
//   settings.entries  Facts about a library or framework: its component pattern, confidence,
//                     the modules that import it, name lists. Pure data, no regexes.
//   rules             The regexes. A rule names its entry and its role, so one entry can have
//                     several rules (a route call regex and a controller decorator regex).
// A language analyzer reads an entry and the rules of that entry, and gets the same view the
// per-language YAML loaders gave it.
// ---------------------------------------------------------------------------------------

const detectionPatternId = z.enum(PATTERN_IDS as readonly PatternId[] as [PatternId, ...PatternId[]]);
const entryId = z.string().regex(/^[a-z][a-z0-9_]*$/, "use lowercase letters, digits and _");
const stringList = z.array(z.string().min(1)).default([]);

/** Fields every entry has. `language` is the language the entry applies to. */
const entryCommon = {
  id: entryId,
  language: z.string().min(1),
  pattern_id: detectionPatternId,
  confidence: z.number().min(0).max(1),
};

/** Every rule says which entry it belongs to and what role its regexes play for that entry. */
function ruleOutcome<R extends [string, ...string[]]>(roles: R) {
  return z.strictObject({
    entry: entryId,
    role: z.enum(roles),
    /** Route regexes: 1-based capture groups, and the method when the regex has no method group. */
    method_group: z.number().int().positive().optional(),
    path_group: z.number().int().positive().optional(),
    default_method: z.string().min(1).optional(),
    route_kind: z.string().min(1).optional(),
    /** Route regexes: the name of the API group that the statement alone declares (an engine such as Doorkeeper). */
    group_name: z.string().min(1).optional(),
  });
}

const routeEntry = z.strictObject({
  ...entryCommon,
  /** Modules that load the framework. */
  imports: stringList,
  /** Package coordinates or names that bring the framework in. */
  packages: stringList,
  decorator_prefixes: stringList,
  decorator_names: stringList,
  /** Python: a file whose path ends with this is a URL config file. */
  urls_file_suffix: z.string().min(1).optional(),
  /** Java and Kotlin: annotations that mark a controller, a controller-wide route prefix and a sub-path. */
  controller_annotations: stringList,
  controller_route_annotations: stringList,
  path_annotations: stringList,
  /** Java and Kotlin: an annotation that declares a route, and the HTTP method it means. */
  annotation_routes: z.array(z.strictObject({ annotation: z.string().min(1), method: z.string().min(1).optional() })).default([]),
  /** C#: base types that mark a controller. */
  controller_base_types: stringList,
});

const dbClientEntry = z.strictObject({
  ...entryCommon,
  database_type: z.string().min(1),
  imports: stringList,
  /** Package coordinates (group:artifact) or package names that bring the library in. */
  packages: stringList,
  call_names: stringList,
  call_name_prefixes: stringList,
  annotation_names: stringList,
  /** C#: base types that mark a data context (DbContext). */
  base_types: stringList,
  /** Python Django ORM: the file must also use `.objects.`. */
  uses_objects_attribute: z.boolean().default(false),
  component_sub_type: z.string().min(1).optional(),
  /**
   * C#: each call names its connection in its first string argument (`AddNpgsqlDbContext<T>("identitydb")`), and every
   * connection is a store of its own. The name is the `csharp_call_connection_name` signal of the call line.
   */
  instance_by_call_argument: z.boolean().default(false),
  /** Connection strings and config files: the driver name in the text, and the database type it means. */
  drivers: z.record(z.string(), z.string()).optional(),
  default_database_type: z.string().min(1).optional(),
  /** Name of the finding a connection-string rule reports. */
  name: z.string().min(1).optional(),
});

const authEntry = z.strictObject({
  ...entryCommon,
  /** library, decorator or jwt: the group of the language's auth table the entry belongs to. */
  group: z.enum(["library", "decorator", "jwt", "annotation"]).default("library"),
  imports: stringList,
  packages: stringList,
  call_names: stringList,
  annotation_names: stringList,
  strategy: z.string().min(1).optional(),
  /** A request header match: not reported when it is sent on an outbound request. */
  outgoing_header: z.boolean().default(false),
  component_sub_type: z.string().min(1).optional(),
});

const serverlessEntry = z.strictObject({
  ...entryCommon,
  imports: stringList,
  packages: stringList,
  decorator_names: stringList,
  annotation_names: stringList,
  base_types: stringList,
  type_names: stringList,
  call_names: stringList,
});

const externalApiEntry = z.strictObject({
  ...entryCommon,
  client_name: z.string().min(1),
  imports: stringList,
  packages: stringList,
  call_names: stringList,
  /** Calls written as `<receiver>.<suffix>`, such as `.baseUrl`. */
  call_name_suffixes: stringList,
  /** Calls written with a qualifier, such as `cpr::`. */
  call_name_prefixes: stringList,
  client_constructors: stringList,
  /** The call must carry a literal URL before it is reported. */
  require_url_match: z.boolean().default(false),
  /** PHP: an import or package of an SDK alone is enough to report it. */
  emit_on_presence: z.boolean().default(false),
  /** TypeScript: a raw HTTP library whose request URLs the AST detector resolves. */
  raw_http: z
    .strictObject({
      modules: z.array(z.string().min(1)).min(1),
      callable: z.boolean().default(false),
      named_functions: stringList,
      instance_factories: stringList,
      base_url_keys: stringList,
    })
    .optional(),
});

const envConfigEntry = z.strictObject({
  ...entryCommon,
  /** What the entry is: an environment variable read, a config file, a config loader. */
  group: z.enum(["env_variable", "config_file", "config_loader", "config_key_access", "property_key"]),
  imports: stringList,
  packages: stringList,
  call_names: stringList,
  /** Name of the config finding. */
  name: z.string().min(1).optional(),
  /** A file whose name ends with this is a config file. */
  file_suffix: z.string().min(1).optional(),
  requires_os_import: z.boolean().optional(),
  content_substring: z.string().min(1).optional(),
});

const routeKind = {
  settings: z.strictObject({ entries: z.array(routeEntry).min(1) }),
  outcome: ruleOutcome(["call", "controller_decorator", "route_decorator", "route_pattern", "path_pattern", "file_path", "handler_export"]),
};

const dbClientKind = {
  settings: z.strictObject({ entries: z.array(dbClientEntry).min(1) }),
  outcome: ruleOutcome(["creation", "content", "file_path", "sql_keyword", "adapter", "database_name", "connection_string", "datasource_block", "datasource_provider"]),
};

const authLibraryKind = {
  settings: z.strictObject({ entries: z.array(authEntry).min(1) }),
  outcome: ruleOutcome(["call", "content", "file_path"]),
};

const serverlessHandlerKind = {
  settings: z.strictObject({ entries: z.array(serverlessEntry).min(1) }),
  outcome: ruleOutcome(["handler"]),
};

const externalApiKind = {
  settings: z.strictObject({ entries: z.array(externalApiEntry).min(1) }),
  outcome: ruleOutcome(["call", "url"]),
};

const envConfigKind = {
  settings: z.strictObject({
    entries: z.array(envConfigEntry).min(1),
    /** Environment variable names the analyzer reports as important, by language. */
    important_env_keys: z.record(z.string(), z.array(z.string().min(1))).default({}),
    /** `config.<name>` keys that are reported, by language. */
    config_keys: z
      .array(
        z.strictObject({
          language: z.string().min(1),
          name: z.string().min(1),
          pattern_id: detectionPatternId,
          confidence: z.number().min(0).max(1),
        }),
      )
      .default([]),
  }),
  outcome: ruleOutcome(["env_variable", "call", "config_key_access", "property_key", "file_name"]),
};

export type RouteEntry = z.output<typeof routeEntry>;
export type DbClientEntry = z.output<typeof dbClientEntry>;
export type AuthEntry = z.output<typeof authEntry>;
export type ServerlessEntry = z.output<typeof serverlessEntry>;
export type ExternalApiEntry = z.output<typeof externalApiEntry>;
export type EnvConfigEntry = z.output<typeof envConfigEntry>;

export const ruleKinds = {
  flow_control: flowControl,
  flow_authentication: flowAuthentication,
  // Step 3: data-flow heuristics.
  flow_type: flowType,
  span_signal: spanSignal,
  data_category: dataCategory,
  subtype_preference: subtypePreference,
  interaction_channel: interactionChannel,
  // Step 2b: language detection packs.
  route: routeKind,
  db_client: dbClientKind,
  auth_library: authLibraryKind,
  serverless_handler: serverlessHandlerKind,
  external_api: externalApiKind,
  env_config: envConfigKind,
  // Step 2a: signal packs (kinds-signals.ts).
  ...signalKinds,
  // Step 4: dataflow-pii slice (kinds-dataflow-pii.ts).
  ...dataflowPiiKinds,
  ...analyzeKinds,
  // DATAP-1007: Terraform, CloudFormation and third-party tables (kinds-infrastructure.ts).
  ...infrastructureKinds,
  ...analyzerKinds,
  // Step 5: threat model (kinds-threat-model.ts).
  ...threatModelKinds,
} as const;

export type RuleKind = keyof typeof ruleKinds;
export const RULE_KIND_NAMES = Object.keys(ruleKinds) as RuleKind[];

export type KindSettings<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["settings"]>;
export type KindOutcome<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["outcome"]>;
