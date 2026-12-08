/**
 * Pack kinds. A pack names its kind; the kind fixes the shape of the pack's `settings` and
 * of each rule's `outcome`. Add a kind here when a new family of rules needs its own
 * outcome shape. Everything else about a rule (id, match, fixtures, ...) is the same for
 * every pack and lives in schema.ts.
 */
import { z } from "zod";

import { PATTERN_IDS, type PatternId } from "../core/types/detection";

/** Flow control evidence (patterns/flow-controls.rules.yaml). */
const flowControl = {
  settings: z.strictObject({
    /** Flow types that are not checked. */
    skip_flow_types: z.array(z.string()).default([]),
    /** Top-level constants that hold a URL; the window is searched for these names. */
    url_constant: z.string().min(1),
    /** Lines that are comments and are not read. */
    comment_line: z.string().min(1),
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
  outcome: ruleOutcome(["creation", "content", "file_path", "sql_keyword", "adapter", "database_name", "connection_string"]),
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
  route: routeKind,
  db_client: dbClientKind,
  auth_library: authLibraryKind,
  serverless_handler: serverlessHandlerKind,
  external_api: externalApiKind,
  env_config: envConfigKind,
} as const;

export type RuleKind = keyof typeof ruleKinds;
export const RULE_KIND_NAMES = Object.keys(ruleKinds) as RuleKind[];

export type KindSettings<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["settings"]>;
export type KindOutcome<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["outcome"]>;
