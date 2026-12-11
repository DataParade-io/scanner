/**
 * Pack kinds for DATAP-1004 step 4, slice dataflow-pii: the route and fetch literals that the
 * data-flow pass reads, and the text that PII matching blanks before it reads a line. Kept apart
 * from kinds.ts so the kind lists of different slices do not collide. kinds.ts spreads
 * `dataflowPiiKinds` into `ruleKinds`.
 */
import { z } from "zod";

/** What a path literal in source code is (patterns/http-path-literals.rules.yaml). */
export const HTTP_PATH_LITERAL_ROLES = [
  "nest_global_prefix",
  "nest_controller",
  "nest_method",
  "express_route",
  "fetch_string_path",
  "fetch_template_path",
  "fetch_template_with_base",
] as const;

/**
 * A declaration or call that carries an HTTP path. The caller reads every match of the rule
 * (`pack.matchAll`); `method` and `path` are captures of the regex.
 */
const httpPathLiteral = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    role: z.enum(HTTP_PATH_LITERAL_ROLES),
    /** HTTP method as the code spells it (`Get`, `post`). Empty when the declaration names none. */
    method: z.string().optional(),
    /** The path, or the template body for `fetch_template_with_base`. */
    path: z.string().optional(),
  }),
};

/**
 * Text that is not a value, blanked before a line is read for personal data
 * (patterns/pii-text-blanking.rules.yaml). Rules run in order; each replaces every match.
 */
const textRewrite = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    /** The text that takes the place of the match. It can use the captures: `$1`. */
    replacement: z.string(),
  }),
};

export const dataflowPiiKinds = {
  http_path_literal: httpPathLiteral,
  text_rewrite: textRewrite,
} as const;
