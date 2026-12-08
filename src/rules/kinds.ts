/**
 * Pack kinds. A pack names its kind; the kind fixes the shape of the pack's `settings` and
 * of each rule's `outcome`. Add a kind here when a new family of rules needs its own
 * outcome shape. Everything else about a rule (id, match, fixtures, ...) is the same for
 * every pack and lives in schema.ts.
 */
import { z } from "zod";

import { signalKinds } from "./kinds-signals";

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
    /** Paths inside a section that are not read: tests and examples. */
    ignored_path: z.string().min(1),
    /** A Rails view template: evidence of a web GUI. */
    view_template_path: z.string().min(1),
    go_command_directory: z.string().min(1),
    go_main_package: z.string().min(1),
    python_packaging_file: z.string().min(1),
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

export const ruleKinds = {
  flow_control: flowControl,
  flow_authentication: flowAuthentication,
  flow_type: flowType,
  span_signal: spanSignal,
  data_category: dataCategory,
  subtype_preference: subtypePreference,
  interaction_channel: interactionChannel,
  // Step 2a: signal packs (kinds-signals.ts).
  ...signalKinds,
} as const;

export type RuleKind = keyof typeof ruleKinds;
export const RULE_KIND_NAMES = Object.keys(ruleKinds) as RuleKind[];

export type KindSettings<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["settings"]>;
export type KindOutcome<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["outcome"]>;
