/**
 * Pack kinds for the signal packs (DATAP-1004 step 2a): data actions, PII and non-PII
 * signals, actor signals, property signals and third-party HTTP clients. Kept apart from
 * kinds.ts so the kind lists of different steps do not collide. kinds.ts spreads
 * `signalKinds` into `ruleKinds`.
 */
import { z } from "zod";

import { PATTERN_IDS, type PatternId } from "../core/types/detection";
import { DATA_ACTIONS, type DataAction } from "../data-actions/taxonomy";

const patternId = z.enum(PATTERN_IDS as unknown as [PatternId, ...PatternId[]]);
const dataAction = z.enum(DATA_ACTIONS as unknown as [DataAction, ...DataAction[]]);

/** Privacy data actions seen in source lines (patterns/data-action.rules.yaml). */
const dataActionKind = {
  settings: z.strictObject({
    /** Kill-switch for the whole pack. */
    enabled: z.boolean().default(true),
  }),
  outcome: z
    .strictObject({
      action: dataAction,
      /** Transform qualifier, such as pseudonymized or anonymized. */
      qualifier: z.string().min(1).optional(),
      /** The line counts only when it also holds a PII signal. */
      require_pii_cooccurrence: z.boolean().default(false),
      /** A relay rule that is asserted, with the rule id as corroboration, not only proposed. */
      assert_relay_with_corroboration: z.boolean().default(false),
    })
    .refine((o) => !o.assert_relay_with_corroboration || o.action === "relay", {
      message: "assert_relay_with_corroboration needs action relay",
    }),
};

/** Words that name a type of personal data (patterns/pii-signals.rules.yaml). */
const piiSignal = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    /** The type: a concept CURIE in personal-data-taxonomy.yaml. One rule per concept. */
    concept: z.string().regex(/^[a-z][a-z0-9]*:[A-Z][A-Za-z0-9]*$/, "use a CURIE such as pd:EmailAddress"),
    /** Report bucket for thirdPartyDataFlow.dataShared. */
    category: z.enum(["identifiers", "profile_data", "credentials"]),
    /** Words a source identifier uses for the type, in order (`phone`, `number`). */
    name_words: z.array(z.string().regex(/^[a-z0-9]+$/)).min(1),
    /**
     * Whole identifiers (lower-case, snake_case) that name the type although the line regex misses
     * them (`user_email`, `fax`, `getpassword`). A name that ends in `_<alias>` names it too.
     */
    aliases: z.array(z.string().min(1)).default([]),
  }),
};

/**
 * A decision on one stored field from its parsed store (patterns/stored-field-decisions.rules.yaml). The text a rule
 * reads is one header line and one line per field of the store; the rule matches the line of the field it judges.
 */
const fieldDecision = {
  settings: z.strictObject({}),
  outcome: z.union([
    z.strictObject({
      /** `personal`: the field holds the type. `not_personal`: it does not. `undecided`: it may, and the table does not say. */
      decision: z.enum(["personal", "not_personal", "undecided"]),
      /** The type: a concept CURIE in personal-data-taxonomy.yaml. */
      concept: z.string().regex(/^[a-z][a-z0-9]*:[A-Z][A-Za-z0-9]*$/, "use a CURIE such as pd:EmailAddress"),
      /** Report bucket, as in the pii_signal outcome. */
      category: z.enum(["identifiers", "profile_data", "credentials"]),
      /**
       * `false` on an `undecided` rule: the name alone could be the type, but the table points to a thing or a status, so
       * the field is not shown as possibly personal and nobody is asked about it.
       */
      ask: z.boolean().optional(),
    }),
    /** The field may hold personal data of any type (free text, open JSON): no type can be named. */
    z.strictObject({ decision: z.literal("undecided") }),
  ]),
};

/**
 * A class of a line of a file (patterns/name-list-lines.rules.yaml): a line that lists the names of fields and
 * declares none of them.
 */
const lineClass = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    class: z.enum(["name_list"]),
  }),
};

/** Words that show data which is not personal data by itself (patterns/non-pii-signals.rules.yaml). */
const nonPiiSignal = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    category: z.enum(["auth_artifacts", "usage_metadata", "telemetry", "content_files", "identifiers"]),
    /** Labels emitted in thirdPartyDataFlow.dataShared. */
    labels: z.array(z.string().min(1)).min(1),
    /** Capability tags added to thirdPartyDataFlow.capabilities. */
    capabilities: z.array(z.string().min(1)).default([]),
    direction_hint: z.enum(["outbound_to_third_party", "inbound_from_third_party"]).optional(),
  }),
};

/** A named test on a fact a finding carries (patterns/property-signals.rules.yaml). */
const propertySignal = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    /** The name the inference rules in property.patterns.yaml use. Unique in the pack. */
    signal: z.string().regex(/^[a-z][a-z0-9_]*$/),
  }),
};

/** Where an actor shows in a file path or in file content (patterns/actor-signals.rules.yaml). */
const actorSignal = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    /** What the regexes test: the normalized, lower-case file path, or the lines of the content. */
    input: z.enum(["file_path", "content"]),
    /** Without `actor` the rule is a file filter for other rules. */
    actor: z
      .strictObject({
        pattern_id: patternId,
        name: z.string().min(1),
        confidence: z.number().gt(0).lte(1),
        properties: z.record(z.string(), z.unknown()).default({}),
      })
      .optional(),
    /** Id (without the pack prefix) of a file_path rule that must match the file path. */
    in_files: z.string().min(1).optional(),
    /** Id (without the pack prefix) of a file_path rule that must not match the file path. */
    not_in_files: z.string().min(1).optional(),
  }),
};

/** A call to an external API through a known HTTP client (patterns/third-party-http-clients.rules.yaml). */
const httpClientCall = {
  settings: z.strictObject({}),
  outcome: z.strictObject({
    client_id: z.string().min(1),
    pattern_id: patternId,
    confidence: z.number().gt(0).lte(1).default(0.8),
    /** A file whose literals name more hosts than this is a list of links, not integrations. */
    max_distinct_hosts_per_file: z.number().int().positive().optional(),
  }),
};

export const signalKinds = {
  data_action: dataActionKind,
  pii_signal: piiSignal,
  field_decision: fieldDecision,
  line_class: lineClass,
  non_pii_signal: nonPiiSignal,
  property_signal: propertySignal,
  actor_signal: actorSignal,
  http_client_call: httpClientCall,
} as const;
