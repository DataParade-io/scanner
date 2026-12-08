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

export const ruleKinds = {
  flow_control: flowControl,
  flow_authentication: flowAuthentication,
  // Step 2a: signal packs (kinds-signals.ts).
  ...signalKinds,
} as const;

export type RuleKind = keyof typeof ruleKinds;
export const RULE_KIND_NAMES = Object.keys(ruleKinds) as RuleKind[];

export type KindSettings<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["settings"]>;
export type KindOutcome<K extends RuleKind> = z.output<(typeof ruleKinds)[K]["outcome"]>;
