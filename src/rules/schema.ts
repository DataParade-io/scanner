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
  /** 1-based line where the evidence must end (span evidence). Omit to accept any line. */
  end_line: z.number().int().positive().optional(),
  /** Expected outcome. Every key listed must equal the matched rule's outcome. */
  outcome: z.record(z.string(), z.unknown()),
});

const negativeFixture = z.strictObject({
  /** Source code. The rule must not match it. */
  code: z.string().min(1),
  language: z.string().min(1).optional(),
  frameworks: z.array(z.string().min(1)).optional(),
});

const nearSchema = z
  .strictObject({
    any: z.array(z.string().min(1)).min(1),
    lines: z.number().int().positive().optional(),
    lines_before: z.number().int().nonnegative().optional(),
    lines_after: z.number().int().nonnegative().optional(),
    /** Do not read the match line itself. */
    exclude_self: z.boolean().default(false),
  })
  .refine((n) => n.lines !== undefined || n.lines_before !== undefined || n.lines_after !== undefined, "near needs lines, or lines_before or lines_after");

/**
 * Context guards. A rule that matches is kept only when every guard holds. A guard reads the
 * file (or, for a string match, the lines of that string) around the match line.
 */
const requiresSchema = z.strictObject({
  /** The file must contain a match of at least one of these regexes, such as an import. */
  file_has: z.array(z.string().min(1)).min(1).optional(),
  /**
   * With `file_has`: the guard also holds when the path of the file matches one of these regexes. Alone:
   * the path must match one of them. A rule that needs "a file that declares stored data" names the
   * markers in `file_has` and the kinds of file that always declare data (a model directory, a schema
   * file) here.
   */
  path_has: z.array(z.string().min(1)).min(1).optional(),
  /** The file must contain no match of any of these regexes. */
  file_lacks: z.array(z.string().min(1)).min(1).optional(),
  /**
   * A regex must match within `lines` lines before or after the match line (the line itself counts,
   * unless `exclude_self` is true).
   */
  near: nearSchema.optional(),
  /**
   * No regex may match within the same window. The window is read like `near`; with `exclude_self`
   * the match line is not read.
   */
  not_near: nearSchema.optional(),
  /**
   * The match line is inside a span. The span starts at the nearest line above (or at) the match
   * that matches `start`, within `max_lines`, and ends at the first later line that matches `end`.
   */
  inside: z
    .strictObject({
      start: z.string().min(1),
      end: z.string().min(1).optional(),
      max_lines: z.number().int().positive().default(60),
    })
    .optional(),
});

export const ruleSchema = z.strictObject({
  /** Unique across all packs. Starts with the pack id and a slash. */
  id: z.string().min(1),
  languages: z.array(z.string().min(1)).min(1),
  frameworks: z.array(z.string().min(1)).default([]),
  match: z
    .strictObject({
    /** The rule matches when any of these regexes match. Fragments are written {name}. */
    any: z.array(z.string().min(1)).min(1).optional(),
    /**
     * A word list: the rule matches when the whole text equals one of these words (case-sensitive;
     * add flag i to ignore case). The engine escapes and anchors the words, so a list needs no
     * regex. Write exactly one of `any` and `words`.
     */
    words: z.array(z.string().min(1)).min(1).optional(),
    /** `line` tests each line. `span` tests the joined lines of a span, so a regex can cross lines. */
    scope: z.enum(["line", "span"]).default("line"),
    flags: z.string().regex(/^[imsu]*$/, "flags may be i, m, s, u").default(""),
    })
    .refine((m) => (m.any === undefined) !== (m.words === undefined), "match needs exactly one of any and words"),
  /**
   * Order of precedence. A rule with a higher number comes first in every result, so a caller
   * that keeps the first match gets the highest priority. Equal priorities keep YAML order.
   */
  priority: z.number().int().default(0),
  /** Context guards. See requiresSchema. */
  requires: requiresSchema.optional(),
  /**
   * What the rule asserts. The shape depends on the pack kind. A string value may use the
   * captures of the matching regex: `$1`, `${name}` for `(?<name>...)`, and `$$` for a dollar sign.
   */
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

export type RuleRequires = z.output<typeof requiresSchema>;
export type RuleSource = z.output<typeof ruleSchema>;
export type PackSource = z.output<typeof packSchema>;
export type PositiveFixture = z.output<typeof positiveFixture>;
export type NegativeFixture = z.output<typeof negativeFixture>;
