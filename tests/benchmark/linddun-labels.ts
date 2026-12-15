/**
 * LINDDUN labels (DATAP-1070): hand-reviewed LINDDUN applicability for diagram elements of a packet, in
 * `annotations/linddun.yaml`. Each label says that one LINDDUN category of one element (a component, a
 * flow, or the whole diagram) definitely `applies`, with the line where the personal data moves or is
 * recorded, or is definitely `not_applicable`, with the line that shows what the element carries.
 * Labels are definite cases only, so they are not exhaustive: an unlabelled scanner decision is
 * reported, never counted wrong. A label with `uncertain: true` (a drafter was unsure) is left out of the
 * headline numbers, as this header says: `scoreLinddunLabels` skips it unless `includeUncertain` is set,
 * and the report prints the numbers with the uncertain labels as a second line. A category the scanner
 * only asks about (an interview question, never evidenced from code) counts as applied, as the pass
 * puts a threat on the element; the score keeps the evidenced share apart (`recallEvidenced`) so the
 * interview-question hits can be taken out.
 *
 * The scanner's LINDDUN pass (src/threats/linddun.ts) says a category applies; every threat status is
 * unknown. So the decision scored here is "applies" (the category is on the element, evidenced or with
 * an interview question) against the label. Diagnostic only, like stride.yaml.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import type { ReviewState } from "./schema";
import { REVIEW_STATES } from "./schema";

export const LINDDUN_LABELS_FILE = "linddun.yaml";
export const LINDDUN_LABELS_VERSION = "linddun-labels/1";

/** The ontology LinddunCategory codes, in LINDDUN order. */
export const LINDDUN_CATEGORIES = ["L", "I", "Nr", "D", "Dd", "U", "Nc"] as const;
export type LinddunCategory = (typeof LINDDUN_CATEGORIES)[number];
export const LINDDUN_ELEMENT_KINDS = ["external_entity", "process", "data_store", "data_flow", "diagram"] as const;
export type LinddunLabelElementKind = (typeof LINDDUN_ELEMENT_KINDS)[number];
export const LINDDUN_EXPECTED = ["applies", "not_applicable"] as const;
export type LinddunExpected = (typeof LINDDUN_EXPECTED)[number];

/** The subject key of the whole diagram (the Nc threat has no element). */
export const DIAGRAM_KEY = "diagram";

/**
 * The element kinds a category is labelled on, from the owner answers on #241 (DATAP-575): L on flows,
 * data stores and third parties; I, D and Dd on flows; Nr on processes and data stores; U on actors and
 * third parties; Nc on the whole diagram.
 */
export const LINDDUN_LABEL_KINDS: Record<LinddunCategory, readonly LinddunLabelElementKind[]> = {
  L: ["data_flow", "data_store", "external_entity"],
  I: ["data_flow"],
  Nr: ["process", "data_store"],
  D: ["data_flow"],
  Dd: ["data_flow"],
  U: ["external_entity"],
  Nc: ["diagram"],
};

export interface LinddunLabelLocation {
  file_path: string;
  line: number;
  note?: string;
}

export interface LinddunLabelProvenance {
  review_method: string;
  /** The run record the label was checked in, or null when no run informed it (labelled before any scan). */
  adjudicated_in_run: string | null;
  reviewed_by: string;
  reviewed_at: string;
  audit_seed?: number;
  draft_ids?: string[];
  note?: string;
}

export interface LinddunLabel {
  id: string;
  /** `${type}:${name}` for a component, `flow:<source>-><target>` for a flow, `diagram` for the whole diagram. */
  subject_key: string;
  element_kind: LinddunLabelElementKind;
  element: string;
  category: LinddunCategory;
  expected: LinddunExpected;
  /** The personal-data concepts the label relies on (empty for not_applicable). */
  data_categories: string[];
  evidence: LinddunLabelLocation[];
  rationale: string;
  uncertain: boolean;
  review_state: ReviewState;
  proposed_by: string;
  proposed_at: string;
  provenance: LinddunLabelProvenance;
}

export interface LinddunLabelsFile {
  version: string;
  scope_note: string;
  /** The files the labels were read from, in full. */
  scope_files: string[];
  labels: LinddunLabel[];
}

const LABEL_FIELDS = new Set([
  "id",
  "subject_key",
  "element_kind",
  "element",
  "category",
  "expected",
  "data_categories",
  "evidence",
  "rationale",
  "uncertain",
  "review_state",
  "proposed_by",
  "proposed_at",
  "provenance",
]);
const PROVENANCE_FIELDS = new Set(["review_method", "adjudicated_in_run", "reviewed_by", "reviewed_at", "audit_seed", "draft_ids", "note"]);

function fail(where: string, message: string): never {
  throw new Error(`${where}: ${message}`);
}

function requireString(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim() === "") fail(where, "expected a non-empty string");
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], where: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    fail(where, `expected one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function stringList(value: unknown, where: string): string[] {
  if (!Array.isArray(value)) fail(where, "expected a list");
  return value.map((item, i) => requireString(item, `${where}[${i}]`));
}

function parseLocation(raw: unknown, where: string): LinddunLabelLocation {
  if (!raw || typeof raw !== "object") fail(where, "expected {file_path, line}");
  const record = raw as Record<string, unknown>;
  const line = record.line;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) fail(`${where}.line`, "expected a positive integer");
  const location: LinddunLabelLocation = { file_path: requireString(record.file_path, `${where}.file_path`), line };
  if (record.note !== undefined) location.note = requireString(record.note, `${where}.note`);
  return location;
}

function parseProvenance(raw: unknown, where: string): LinddunLabelProvenance {
  if (!raw || typeof raw !== "object") fail(where, "expected a mapping");
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!PROVENANCE_FIELDS.has(key)) fail(where, `unknown field '${key}'`);
  if (!("adjudicated_in_run" in record)) fail(`${where}.adjudicated_in_run`, "required (a run record name, or null)");
  const run = record.adjudicated_in_run;
  const provenance: LinddunLabelProvenance = {
    review_method: requireString(record.review_method, `${where}.review_method`),
    adjudicated_in_run: run === null ? null : requireString(run, `${where}.adjudicated_in_run`),
    reviewed_by: requireString(record.reviewed_by, `${where}.reviewed_by`),
    reviewed_at: requireString(record.reviewed_at, `${where}.reviewed_at`),
  };
  if (record.audit_seed !== undefined) {
    if (typeof record.audit_seed !== "number" || !Number.isInteger(record.audit_seed)) fail(`${where}.audit_seed`, "expected an integer");
    provenance.audit_seed = record.audit_seed;
  }
  if (record.draft_ids !== undefined) provenance.draft_ids = stringList(record.draft_ids, `${where}.draft_ids`);
  if (record.note !== undefined) provenance.note = requireString(record.note, `${where}.note`);
  return provenance;
}

/** The element kind a subject key can have: flows, the diagram, external entities, or assets. */
function kindsForKey(subjectKey: string): readonly LinddunLabelElementKind[] {
  if (subjectKey === DIAGRAM_KEY) return ["diagram"];
  if (subjectKey.startsWith("flow:")) return ["data_flow"];
  if (subjectKey.startsWith("actor:") || subjectKey.startsWith("third_party:")) return ["external_entity"];
  return ["process", "data_store"];
}

export function parseLinddunLabels(raw: unknown, filePath: string): LinddunLabelsFile {
  if (!raw || typeof raw !== "object") fail(filePath, "expected a mapping");
  const doc = raw as Record<string, unknown>;
  if (doc.version !== LINDDUN_LABELS_VERSION) fail(`${filePath}:version`, `expected ${LINDDUN_LABELS_VERSION}`);
  if (!Array.isArray(doc.labels)) fail(`${filePath}:labels`, "expected a list");
  const ids = new Set<string>();
  const pairs = new Set<string>();
  const labels = doc.labels.map((entry, index): LinddunLabel => {
    const where = `${filePath}:labels[${index}]`;
    if (!entry || typeof entry !== "object") fail(where, "expected a mapping");
    const record = entry as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!LABEL_FIELDS.has(key)) fail(where, `unknown field '${key}'`);
    }
    const id = requireString(record.id, `${where}.id`);
    if (ids.has(id)) fail(where, `duplicate id '${id}'`);
    ids.add(id);
    const subjectKey = requireString(record.subject_key, `${where}.subject_key`);
    const category = oneOf(record.category, LINDDUN_CATEGORIES, `${where}.category`);
    const pair = `${subjectKey}#${category}`;
    if (pairs.has(pair)) fail(where, `a second label for ${subjectKey} category ${category}`);
    pairs.add(pair);
    const elementKind = oneOf(record.element_kind, LINDDUN_ELEMENT_KINDS, `${where}.element_kind`);
    if (!kindsForKey(subjectKey).includes(elementKind)) {
      fail(`${where}.element_kind`, `${elementKind} does not fit the key ${subjectKey}`);
    }
    if (!LINDDUN_LABEL_KINDS[category].includes(elementKind)) {
      fail(`${where}.category`, `${category} is not labelled on ${elementKind} (allowed: ${LINDDUN_LABEL_KINDS[category].join(", ")})`);
    }
    if (category === "L" && elementKind === "external_entity" && !subjectKey.startsWith("third_party:")) {
      fail(`${where}.category`, "L is labelled on third parties only, not actors");
    }
    if (!Array.isArray(record.evidence) || record.evidence.length === 0) fail(`${where}.evidence`, "expected at least one location");
    if (record.uncertain !== undefined && typeof record.uncertain !== "boolean") fail(`${where}.uncertain`, "expected true or false");
    return {
      id,
      subject_key: subjectKey,
      element_kind: elementKind,
      element: requireString(record.element, `${where}.element`),
      category,
      expected: oneOf(record.expected, LINDDUN_EXPECTED, `${where}.expected`),
      data_categories: record.data_categories === undefined ? [] : stringList(record.data_categories, `${where}.data_categories`),
      evidence: record.evidence.map((loc, i) => parseLocation(loc, `${where}.evidence[${i}]`)),
      rationale: requireString(record.rationale, `${where}.rationale`),
      uncertain: record.uncertain === true,
      review_state: oneOf(record.review_state, REVIEW_STATES, `${where}.review_state`),
      proposed_by: requireString(record.proposed_by, `${where}.proposed_by`),
      proposed_at: requireString(record.proposed_at, `${where}.proposed_at`),
      provenance: parseProvenance(record.provenance, `${where}.provenance`),
    };
  });
  return {
    version: LINDDUN_LABELS_VERSION,
    scope_note: requireString(doc.scope_note, `${filePath}:scope_note`),
    scope_files: doc.scope_files === undefined ? [] : stringList(doc.scope_files, `${filePath}:scope_files`),
    labels,
  };
}

export function loadLinddunLabels(repoDir: string): LinddunLabelsFile | null {
  const filePath = path.join(repoDir, "annotations", LINDDUN_LABELS_FILE);
  if (!fs.existsSync(filePath)) return null;
  return parseLinddunLabels(YAML.parse(fs.readFileSync(filePath, "utf8")), filePath);
}

/** One scanner element (or the diagram) with the LINDDUN categories the pass put on it. */
export interface PredictedLinddunElement {
  key: string;
  kind: LinddunLabelElementKind;
  /** Every category with a threat on the element: evidenced (linddunCategories) and with an interview question. */
  categories: string[];
  /** The categories above that have only an interview question on this element (never evidenced from code). */
  interviewCategories?: string[];
}

/**
 * Outcome of one label:
 * - hit: an `applies` label the scanner applies.
 * - element_missing: an `applies` label whose key the scanner has no element for.
 * - category_not_applied: the element exists, but the scanner does not apply the category.
 * - wrong_applied: a `not_applicable` label the scanner applies (a false positive).
 * - correct_abstain: a `not_applicable` label the scanner does not apply (true negative).
 */
export type LinddunOutcomeKind = "hit" | "element_missing" | "category_not_applied" | "wrong_applied" | "correct_abstain";
export type LinddunMissCause = Extract<LinddunOutcomeKind, "element_missing" | "category_not_applied" | "wrong_applied">;
export const LINDDUN_MISS_CAUSES: readonly LinddunMissCause[] = ["element_missing", "category_not_applied", "wrong_applied"];

export interface LinddunLabelOutcome {
  id: string;
  subject_key: string;
  category: LinddunCategory;
  expected: LinddunExpected;
  /** Whether any scanner element with the key carries the category; null when no element has the key. */
  predicted_applies: boolean | null;
  outcome: LinddunOutcomeKind;
}

export interface LinddunCategoryScore {
  /** `applies` labels. */
  positives: number;
  /** `applies` labels the scanner applies. */
  hits: number;
  /** `not_applicable` labels. */
  negatives: number;
  /** `not_applicable` labels the scanner applies. */
  falsePositives: number;
  /** `hits` where the category is evidenced from code, not only an interview question. */
  hitsEvidenced: number;
  /** `falsePositives` where the category is evidenced from code, not only an interview question. */
  falsePositivesEvidenced: number;
}

export interface LinddunScore extends LinddunCategoryScore {
  /** All counted labels. */
  labels: number;
  /** hits / positives. */
  recall: number | null;
  /** hits / (hits + falsePositives): of the labelled pairs the scanner applies, the share that should apply. */
  precision: number | null;
  /** (negatives - falsePositives) / negatives. */
  negativePassRate: number | null;
  /** hitsEvidenced / positives: recall without the hits that rest on an interview question. */
  recallEvidenced: number | null;
  /** hitsEvidenced / (hitsEvidenced + falsePositivesEvidenced). */
  precisionEvidenced: number | null;
  missesByCause: Record<LinddunMissCause, number>;
  byCategory: Record<string, LinddunCategoryScore>;
  outcomes: LinddunLabelOutcome[];
  /** Scanner categories on element and category pairs that have no label (not scored). */
  unlabeledDecisions: Array<{ key: string; category: string }>;
}

export function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export function emptyCategoryScore(): LinddunCategoryScore {
  return { positives: 0, hits: 0, negatives: 0, falsePositives: 0, hitsEvidenced: 0, falsePositivesEvidenced: 0 };
}

export function scoreLinddunLabels(
  labels: LinddunLabelsFile,
  predicted: PredictedLinddunElement[],
  options: { reviewStates?: ReviewState[]; includeUncertain?: boolean } = {},
): LinddunScore {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const counted = labels.labels.filter(
    (label) => reviewStates.includes(label.review_state) && (options.includeUncertain === true || !label.uncertain),
  );
  const categoriesByKey = new Map<string, Set<string>>();
  const evidencedByKey = new Map<string, Set<string>>();
  for (const element of predicted) {
    const set = categoriesByKey.get(element.key) ?? new Set<string>();
    const evidenced = evidencedByKey.get(element.key) ?? new Set<string>();
    const interviewOnly = new Set(element.interviewCategories ?? []);
    for (const category of element.categories) {
      set.add(category);
      if (!interviewOnly.has(category)) evidenced.add(category);
    }
    categoriesByKey.set(element.key, set);
    evidencedByKey.set(element.key, evidenced);
  }
  const missesByCause: Record<LinddunMissCause, number> = { element_missing: 0, category_not_applied: 0, wrong_applied: 0 };
  const byCategory: Record<string, LinddunCategoryScore> = {};
  const outcomes = counted.map((label): LinddunLabelOutcome => {
    const bucket = (byCategory[label.category] ??= emptyCategoryScore());
    const categories = categoriesByKey.get(label.subject_key);
    const predictedApplies = categories ? categories.has(label.category) : null;
    let outcome: LinddunOutcomeKind;
    if (label.expected === "applies") {
      bucket.positives += 1;
      if (predictedApplies) {
        outcome = "hit";
        bucket.hits += 1;
        if (evidencedByKey.get(label.subject_key)?.has(label.category)) bucket.hitsEvidenced += 1;
      } else {
        outcome = predictedApplies === null ? "element_missing" : "category_not_applied";
      }
    } else {
      bucket.negatives += 1;
      if (predictedApplies) {
        outcome = "wrong_applied";
        bucket.falsePositives += 1;
        if (evidencedByKey.get(label.subject_key)?.has(label.category)) bucket.falsePositivesEvidenced += 1;
      } else {
        outcome = "correct_abstain";
      }
    }
    if (outcome !== "hit" && outcome !== "correct_abstain") missesByCause[outcome] += 1;
    return {
      id: label.id,
      subject_key: label.subject_key,
      category: label.category,
      expected: label.expected,
      predicted_applies: predictedApplies,
      outcome,
    };
  });
  const labelled = new Set(counted.map((label) => `${label.subject_key}#${label.category}`));
  const unlabeledDecisions: LinddunScore["unlabeledDecisions"] = [];
  for (const key of [...categoriesByKey.keys()].sort()) {
    const categories = categoriesByKey.get(key)!;
    for (const category of LINDDUN_CATEGORIES) {
      if (categories.has(category) && !labelled.has(`${key}#${category}`)) unlabeledDecisions.push({ key, category });
    }
  }
  const sum = (pick: (c: LinddunCategoryScore) => number) => Object.values(byCategory).reduce((t, c) => t + pick(c), 0);
  const positives = sum((c) => c.positives);
  const hits = sum((c) => c.hits);
  const negatives = sum((c) => c.negatives);
  const falsePositives = sum((c) => c.falsePositives);
  const hitsEvidenced = sum((c) => c.hitsEvidenced);
  const falsePositivesEvidenced = sum((c) => c.falsePositivesEvidenced);
  return {
    labels: counted.length,
    hitsEvidenced,
    falsePositivesEvidenced,
    recallEvidenced: rate(hitsEvidenced, positives),
    precisionEvidenced: rate(hitsEvidenced, hitsEvidenced + falsePositivesEvidenced),
    positives,
    hits,
    negatives,
    falsePositives,
    recall: rate(hits, positives),
    precision: rate(hits, hits + falsePositives),
    negativePassRate: rate(negatives - falsePositives, negatives),
    missesByCause,
    byCategory,
    outcomes,
    unlabeledDecisions,
  };
}
