/**
 * Pack kinds for the language analyzers (DATAP-1004 step 4): connection strings and Spring
 * datasource keys, and the Gradle build-script vocabulary. Kept apart from kinds.ts so
 * parallel work on other slices does not conflict. kinds.ts spreads `analyzerKinds` into
 * `ruleKinds`.
 */
import { z } from "zod";

/**
 * What a connection string or a configuration key says (patterns/connection-strings.rules.yaml).
 * `database_type` rules read a whole connection string and name the engine. `datasource_key`
 * rules read a property key and say that its value is a datasource URL.
 */
const connectionHint = {
  settings: z.strictObject({
    /** The engine when no `database_type` rule matches. */
    fallback_database_type: z.string().min(1),
  }),
  outcome: z.strictObject({
    role: z.enum(["database_type", "datasource_key"]),
    database_type: z.string().min(1).optional(),
  }),
};

/**
 * A build-script shape that names a dependency (patterns/manifest-patterns.rules.yaml). The
 * regex captures the coordinate; the parser in `src/analyzers/<language>/manifest-parsers.ts`
 * normalizes it and finds its line.
 */
const manifestPattern = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    role: z.enum(["gradle_string_notation", "gradle_map_notation", "indirect_requirement"]),
  }),
};

export const analyzerKinds = {
  connection_hint: connectionHint,
  manifest_pattern: manifestPattern,
} as const;
