/**
 * The rule pack file format ("rules/v1"). One format for every heuristic.
 *
 *   schema: rules/v1
 *   pack: flow-controls            # equals the file name: patterns/flow-controls.rules.yaml
 *   kind: flow_control             # selects the settings and outcome shapes (kinds.ts)
 *   version: 1
 *   description: ...
 *   settings: {...}                # pack-specific, validated by the kind
 *   fragments: { request: '...' }  # named regex parts; rules write {request}
 *   rules: [ { id, languages, match, outcome, evidence, reason, fixtures } ]
 */
import { z } from "zod";

export const RULES_SCHEMA_ID = "rules/v1";

/** `any` means the rule applies to every language. */
export const ANY_LANGUAGE = "any";

const identifier = z.string().regex(/^[a-z][a-z0-9_-]*$/, "use lowercase letters, digits, - and _");
const fragmentName = z.string().regex(/^[a-z_][a-z0-9_]*$/, "use lowercase letters, digits and _");

const positiveFixture = z.strictObject({
  /** Source code. The rule must match it. */
  code: z.string().min(1),
  /** Language of the snippet. Defaults to the rule's first language. */
  language: z.string().min(1).optional(),
  /** Frameworks the snippet runs under. */
  frameworks: z.array(z.string().min(1)).optional(),
  /** 1-based line where the evidence must start. Omit to accept any line. */
  line: z.number().int().positive().optional(),
  /** Expected outcome. Every key listed must equal the matched rule's outcome. */
  outcome: z.record(z.string(), z.unknown()),
});

const negativeFixture = z.strictObject({
  /** Source code. The rule must not match it. */
  code: z.string().min(1),
  language: z.string().min(1).optional(),
  frameworks: z.array(z.string().min(1)).optional(),
});

export const ruleSchema = z.strictObject({
  /** Unique across all packs. Starts with the pack id and a slash. */
  id: z.string().min(1),
  languages: z.array(z.string().min(1)).min(1),
  frameworks: z.array(z.string().min(1)).default([]),
  match: z.strictObject({
    /** The rule matches when any of these regexes match. Fragments are written {name}. */
    any: z.array(z.string().min(1)).min(1),
    /** `line` tests each line. `span` tests the joined lines of a span, so a regex can cross lines. */
    scope: z.enum(["line", "span"]).default("line"),
    flags: z.string().regex(/^[imsu]*$/, "flags may be i, m, s, u").default(""),
  }),
  /** What the rule asserts. The shape depends on the pack kind. */
  outcome: z.record(z.string(), z.unknown()),
  /** What a match records. */
  evidence: z.enum(["line", "span"]).default("line"),
  /** One sentence: why a match means the outcome. */
  reason: z
    .string()
    .min(1)
    .max(300)
    .refine((s) => !s.includes("\n"), "reason must be one line"),
  fixtures: z.strictObject({
    positive: z.array(positiveFixture).min(1, "needs at least one positive fixture"),
    negative: z.array(negativeFixture).min(1, "needs at least one negative fixture"),
  }),
});

export const packSchema = z.strictObject({
  schema: z.literal(RULES_SCHEMA_ID),
  pack: identifier,
  kind: z.string().min(1),
  version: z.number().int().positive(),
  description: z.string().min(1),
  settings: z.record(z.string(), z.unknown()).default({}),
  fragments: z.record(fragmentName, z.string().min(1)).default({}),
  rules: z.array(z.unknown()).min(1),
});

export type RuleSource = z.output<typeof ruleSchema>;
export type PackSource = z.output<typeof packSchema>;
export type PositiveFixture = z.output<typeof positiveFixture>;
export type NegativeFixture = z.output<typeof negativeFixture>;
