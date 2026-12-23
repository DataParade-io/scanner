/**
 * Pack kinds for the analysis engine (DATAP-1004 step 4, slice `analyze`). Kept apart from
 * kinds.ts so the kind lists of different slices do not collide. kinds.ts spreads
 * `analyzeKinds` into `ruleKinds`.
 */
import { z } from "zod";

/**
 * A line of a framework migration that opens a table or declares a column
 * (patterns/migration-calls.rules.yaml). The outcome strings are capture templates
 * (`$1`), filled in from the regex that matched.
 */
const migrationCall = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    /** The framework whose migration file the line is read in. */
    source: z.enum(["rails", "laravel"]),
    /** `open_table` names the table the next lines belong to; `column` declares a column in it; `second_column` names a second column declared on the same line; `add_column` names table, column and type on one line. */
    role: z.enum(["open_table", "column", "second_column", "add_column"]),
    table: z.string().min(1).optional(),
    column: z.string().min(1).optional(),
    type: z.string().min(1).optional(),
  }),
};

export const analyzeKinds = {
  migration_call: migrationCall,
} as const;
