/**
 * Pack kinds for the threat model (DATAP-1004 step 5): the STRIDE table, the code controls
 * that set STRIDE statuses, the LINDDUN table (DATAP-575), and the boundary rules. Kept apart from kinds.ts so the kind
 * lists of different steps do not collide. kinds.ts spreads `threatModelKinds` into `ruleKinds`.
 */
import { z } from "zod";

import { FLOW_RELATIONSHIPS } from "../core/types/data-flow";

/** The element kinds of STRIDE per element. */
export const STRIDE_ELEMENT_KINDS = ["external_entity", "process", "data_store", "data_flow"] as const;
/** The kinds a component can have. A data flow is never a component. */
export const STRIDE_COMPONENT_KINDS = ["external_entity", "process", "data_store"] as const;
/** Boundary kinds. `BoundaryKind` in src/boundaries/boundaries.ts is this list. */
export const BOUNDARY_KINDS = ["system", "browser", "service", "worker", "data_store", "third_party", "external_actor", "region", "other"] as const;

const elementKind = z.enum(STRIDE_ELEMENT_KINDS);
const nonEmpty = z.string().min(1);

/**
 * The STRIDE table (patterns/stride.rules.yaml). The rules say which element kind a component is.
 * They read the string `<type>/<subType>` (`asset/database`; `actor/` when the component has no
 * sub type). `settings` holds the taxonomy: the categories, which categories apply to each element
 * kind, and which control ids set which status. Those are closed vocabularies, so no text is matched
 * there; the loader in src/threats/stride.ts checks every id against the other packs.
 */
const strideKind = {
  settings: z.strictObject({
    framework: nonEmpty,
    categories: z.array(z.strictObject({ id: nonEmpty, name: nonEmpty })).min(1),
    elements: z.partialRecord(elementKind, z.strictObject({ categories: z.array(nonEmpty) })),
    /** Flow relationships that describe structure, not data crossing between elements. */
    structural_flow_relationships: z.array(z.enum(FLOW_RELATIONSHIPS)).default([]),
    status_rules: z
      .partialRecord(
        elementKind,
        z.record(
          z.string(),
          z.strictObject({
            mitigated_by: z.array(nonEmpty).default([]),
            opened_by: z.array(nonEmpty).default([]),
          }),
        ),
      )
      .default({}),
  }),
  outcome: z.strictObject({
    kind: z.enum(STRIDE_COMPONENT_KINDS),
    /** The rule is the fallback for its component type: a more specific rule before it wins in DFD3 audits. */
    catch_all: z.boolean().default(false),
  }),
};

const attach = z.strictObject({
  /** Component sub types of processes that take the evidence. */
  process: z.array(nonEmpty).default([]),
  /** A data store takes the evidence only when the scan has exactly one database data store. */
  data_store: z.literal("single_database").optional(),
});

/**
 * Code controls on processes and data stores (patterns/stride-code-controls.rules.yaml). A rule has
 * a `role`: what its regex finds. `control` rules are the controls. The other roles are the parts
 * that the controls share: which lines are comments, which paths are not running code, what request
 * input looks like in a language, what makes a value safe, what shows an authorization check.
 */
const strideCodeControlKind = {
  settings: z.strictObject({
    /** Files by extension. A control rule lists the languages it reads. */
    languages: z.record(nonEmpty, z.array(nonEmpty.refine((ext) => ext.startsWith("."), "an extension starts with a dot"))),
    /** A variable that holds request input counts for this many lines after it is set. */
    taint_window_lines: z.number().int().positive(),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({ role: z.literal("comment_line") }),
    z.strictObject({ role: z.literal("skip_path") }),
    z.strictObject({ role: z.literal("request_input") }),
    z.strictObject({ role: z.literal("sanitizer") }),
    z.strictObject({ role: z.literal("authorization_word") }),
    z.strictObject({
      role: z.literal("control"),
      control: nonEmpty,
      effect: z.enum(["mitigates", "weakens"]),
      /**
       * line: the regex matches one line. line_pair: the regex matches a line and the rule
       * `pair_rule` matches a line within `within_lines` lines of it; the evidence is the second
       * line. tainted_interpolation: the regex is the sink, and request input must be placed in the
       * statement. lookup_by_request_id: capture 1 or 2 is an id that must come from the request.
       */
      mode: z.enum(["line", "line_pair", "tainted_interpolation", "lookup_by_request_id"]),
      /** tainted_interpolation: request input may be the direct argument of the call. */
      direct: z.boolean().default(false),
      pair_rule: nonEmpty.optional(),
      within_lines: z.number().int().positive().default(3),
      /** lookup_by_request_id: the id, from capture group 1 or 2. */
      value: z.string().optional(),
      attach,
    }),
    z.strictObject({ role: z.literal("pair_line"), control: nonEmpty }),
  ]),
};

/**
 * Boundary inference (patterns/boundaries.rules.yaml). `settings` holds the confidences and the
 * name lists that the decision reads. The rule tests a string, here the Terraform address of a component.
 */
const boundaryKind = {
  settings: z.strictObject({
    /** Every boundary kind. Equals BOUNDARY_KINDS in src/boundaries/boundaries.ts. */
    boundary_kinds: z.array(z.enum(BOUNDARY_KINDS)).min(1),
    confidence: z.strictObject({
      third_party: z.number(),
      actor: z.number(),
      data_store: z.number(),
      worker_handler: z.number(),
      worker_deployment: z.number(),
      worker_path: z.number(),
      browser: z.number(),
      frontend_server_route: z.number(),
      server_language: z.number(),
      section: z.number(),
    }),
    worker: z.strictObject({
      /** Values of the `framework` property. */
      frameworks: z.array(nonEmpty),
      /** detectedFrom patterns. */
      patterns: z.array(nonEmpty),
      /** subType of the component. */
      sub_types: z.array(nonEmpty),
      /** A path segment of the section id, such as backend/lambdas. */
      section_path_segments: z.array(nonEmpty),
      /** A directory next to the source file, such as app/jobs. */
      file_path_segments: z.array(nonEmpty),
    }),
    server_language_extensions: z.array(nonEmpty),
    client_file_extensions: z.array(nonEmpty),
    frontend_server_sub_types: z.array(nonEmpty),
    server_sub_types: z.array(nonEmpty),
  }),
  outcome: z.strictObject({
    signal: z.enum(["worker_terraform_address"]),
  }),
};

/**
 * LINDDUN applicability (patterns/linddun.rules.yaml, DATAP-575). `data_category` rules read the
 * DPV ancestry of one data category on a flow (`dpv:PersonalData pd:External pd:Identifying pd:Name`)
 * and say which LINDDUN category it can make apply; a `combined` rule applies only when the flow also
 * carries a personal-data category that no combined rule of that LINDDUN category matches.
 * `interview_gap` rules read `<element kind>/<type>` (`external_entity/actor`, or `diagram/` for the whole
 * diagram) and name a category the scanner cannot evidence, with the question for the interview;
 * `{element}` in the question is the element's name. `settings` holds the taxonomy and
 * which elements a category applies to; the loader in src/threats/linddun.ts checks every category id.
 */
const linddunKind = {
  settings: z.strictObject({
    framework: nonEmpty,
    categories: z.array(z.strictObject({ id: nonEmpty, name: nonEmpty })).min(1),
    /** Categories the pass tags from code. */
    scanner_tagged: z.array(nonEmpty).min(1),
    /** Categories the pass cannot evidence; it emits them as unknown threats with an interview question. */
    interview_only: z.array(nonEmpty),
    /** Tagged categories that code shows only in part. */
    partial: z.array(nonEmpty).default([]),
    linking: z.strictObject({
      /** How many distinct targets must receive the same join key. */
      min_targets: z.number().int().min(2),
      target_kinds: z.array(z.enum(STRIDE_COMPONENT_KINDS)),
      target_component_types: z.array(nonEmpty),
    }),
    disclosure: z.strictObject({
      target_component_types: z.array(nonEmpty),
      /** A flow whose ends are in different innermost boundaries discloses, whatever the boundary kinds. */
      any_boundary_crossing: z.boolean(),
    }),
    detecting: z.strictObject({ target_component_types: z.array(nonEmpty) }),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({ role: z.literal("data_category"), category: nonEmpty, combined: z.boolean().default(false) }),
    z.strictObject({ role: z.literal("interview_gap"), category: nonEmpty, question: nonEmpty }),
  ]),
};

export const threatModelKinds = {
  stride: strideKind,
  linddun: linddunKind,
  stride_code_control: strideCodeControlKind,
  boundary: boundaryKind,
} as const;
