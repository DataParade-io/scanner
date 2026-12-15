/**
 * STRIDE labels (DATAP-977): hand-reviewed expected STRIDE statuses for diagram elements of a
 * corpus packet, in `annotations/stride.yaml`. Each label says that one STRIDE category of one
 * element is definitely "open" (the threat is present, with the code line that shows it) or
 * definitely "mitigated" (a control is present, with its line). Uncertain cases are left out, so
 * the labels are not exhaustive: an unlabeled scanner decision is reported, never counted wrong.
 *
 * Diagnostic only, like third_parties.yaml; not part of the four-layer scorecard.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import type { ReviewState } from "./schema";
import { REVIEW_STATES } from "./schema";

export const STRIDE_LABELS_FILE = "stride.yaml";
export const STRIDE_LABELS_VERSION = "stride-labels/1";

export const STRIDE_CATEGORIES = ["S", "T", "R", "I", "D", "E"] as const;
export type StrideCategory = (typeof STRIDE_CATEGORIES)[number];
export const STRIDE_ELEMENT_KINDS = ["external_entity", "process", "data_store", "data_flow"] as const;
export type StrideLabelElementKind = (typeof STRIDE_ELEMENT_KINDS)[number];
export type ExpectedStatus = "open" | "mitigated";
/**
 * How a label was last read (tests/benchmark/README.md, "STRIDE label passes"):
 * two_draft_agreement for a label that two independent AI drafts gave the same status (DATAP-918);
 * blind_decision_labelling for a label written from the code with only the scanner's decision key
 * (element and category) known, not its status; mismatch_adjudication for a label changed or added
 * after a mismatch was read; audit_matched_sample for the audit of matched labels; agent_review for a
 * label read and kept.
 */
export const STRIDE_REVIEW_METHODS = [
  "two_draft_agreement",
  "blind_decision_labelling",
  "mismatch_adjudication",
  "audit_matched_sample",
  "agent_review",
] as const;
export type StrideReviewMethod = (typeof STRIDE_REVIEW_METHODS)[number];

export interface StrideLabelLocation {
  file_path: string;
  line: number;
  note?: string;
}

export interface StrideLabel {
  id: string;
  /** Scanner identity key: `${type}:${name}` for a component, `flow:<source>-><target>` for a flow. */
  subject_key: string;
  element_kind: StrideLabelElementKind;
  /** What the element is, in words, so a reader can find it when the scanner names it differently. */
  element: string;
  category: StrideCategory;
  expected_status: ExpectedStatus;
  /** The control (for "mitigated") or the weakness (for "open"), in a few words. */
  control: string;
  evidence: StrideLabelLocation[];
  /** Public documentation of the flaw. Required for deliberately vulnerable example apps. */
  public_source?: { title: string; url: string };
  rationale: string;
  review_state: ReviewState;
  proposed_by: string;
  proposed_at: string;
  /** Review provenance, for people; scoring does not read it. */
  review_method?: StrideReviewMethod;
  /** File name of the run record in history/runs/ the review read. */
  adjudicated_in_run?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  audit_seed?: number;
  review_note?: string;
}

export interface StrideLabelsFile {
  version: string;
  scope_note: string;
  /** True for a deliberately vulnerable example app: every label must cite a public source. */
  example_app: boolean;
  labels: StrideLabel[];
}

const LABEL_FIELDS = new Set([
  "id",
  "subject_key",
  "element_kind",
  "element",
  "category",
  "expected_status",
  "control",
  "evidence",
  "public_source",
  "rationale",
  "review_state",
  "proposed_by",
  "proposed_at",
  "review_method",
  "adjudicated_in_run",
  "reviewed_by",
  "reviewed_at",
  "audit_seed",
  "review_note",
]);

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

function parseLocation(raw: unknown, where: string): StrideLabelLocation {
  if (!raw || typeof raw !== "object") fail(where, "expected {file_path, line}");
  const record = raw as Record<string, unknown>;
  const line = record.line;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) fail(`${where}.line`, "expected a positive integer");
  const location: StrideLabelLocation = { file_path: requireString(record.file_path, `${where}.file_path`), line };
  if (record.note !== undefined) location.note = requireString(record.note, `${where}.note`);
  return location;
}

export function parseStrideLabels(raw: unknown, filePath: string): StrideLabelsFile {
  if (!raw || typeof raw !== "object") fail(filePath, "expected a mapping");
  const doc = raw as Record<string, unknown>;
  if (doc.version !== STRIDE_LABELS_VERSION) fail(`${filePath}:version`, `expected ${STRIDE_LABELS_VERSION}`);
  const exampleApp = doc.example_app === true;
  if (!Array.isArray(doc.labels)) fail(`${filePath}:labels`, "expected a list");
  const ids = new Set<string>();
  const pairs = new Set<string>();
  const labels = doc.labels.map((entry, index): StrideLabel => {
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
    const category = oneOf(record.category, STRIDE_CATEGORIES, `${where}.category`);
    const pair = `${subjectKey}#${category}`;
    if (pairs.has(pair)) fail(where, `a second label for ${subjectKey} category ${category}`);
    pairs.add(pair);
    if (!Array.isArray(record.evidence) || record.evidence.length === 0) fail(`${where}.evidence`, "expected at least one location");
    const label: StrideLabel = {
      id,
      subject_key: subjectKey,
      element_kind: oneOf(record.element_kind, STRIDE_ELEMENT_KINDS, `${where}.element_kind`),
      element: requireString(record.element, `${where}.element`),
      category,
      expected_status: oneOf(record.expected_status, ["open", "mitigated"] as const, `${where}.expected_status`),
      control: requireString(record.control, `${where}.control`),
      evidence: record.evidence.map((loc, i) => parseLocation(loc, `${where}.evidence[${i}]`)),
      rationale: requireString(record.rationale, `${where}.rationale`),
      review_state: oneOf(record.review_state, REVIEW_STATES, `${where}.review_state`),
      proposed_by: requireString(record.proposed_by, `${where}.proposed_by`),
      proposed_at: requireString(record.proposed_at, `${where}.proposed_at`),
    };
    if (label.element_kind === "data_flow" !== subjectKey.startsWith("flow:")) {
      fail(`${where}.subject_key`, "a data_flow label needs a flow: key, and only a data_flow label may have one");
    }
    if (record.public_source !== undefined) {
      const source = record.public_source as Record<string, unknown>;
      label.public_source = {
        title: requireString(source?.title, `${where}.public_source.title`),
        url: requireString(source?.url, `${where}.public_source.url`),
      };
    } else if (exampleApp) {
      fail(`${where}.public_source`, "every label of an example app must cite a public source");
    }
    if (record.review_method !== undefined) {
      label.review_method = oneOf(record.review_method, STRIDE_REVIEW_METHODS, `${where}.review_method`);
    }
    for (const key of ["adjudicated_in_run", "reviewed_by", "reviewed_at", "review_note"] as const) {
      if (record[key] !== undefined) label[key] = requireString(record[key], `${where}.${key}`);
    }
    if (record.audit_seed !== undefined) {
      if (typeof record.audit_seed !== "number" || !Number.isInteger(record.audit_seed)) fail(`${where}.audit_seed`, "expected an integer");
      label.audit_seed = record.audit_seed;
    }
    if (label.review_method !== undefined && (label.reviewed_by === undefined || label.reviewed_at === undefined)) {
      fail(where, "a label with review_method needs reviewed_by and reviewed_at");
    }
    return label;
  });
  return {
    version: STRIDE_LABELS_VERSION,
    scope_note: requireString(doc.scope_note, `${filePath}:scope_note`),
    example_app: exampleApp,
    labels,
  };
}

export function loadStrideLabels(repoDir: string): StrideLabelsFile | null {
  const filePath = path.join(repoDir, "annotations", STRIDE_LABELS_FILE);
  if (!fs.existsSync(filePath)) return null;
  return parseStrideLabels(YAML.parse(fs.readFileSync(filePath, "utf8")), filePath);
}

/** One scanner element with its computed STRIDE threats. */
export interface PredictedStrideElement {
  key: string;
  kind: StrideLabelElementKind;
  threats: Array<{ category: string; status: "unknown" | "open" | "mitigated"; evidence: StrideLabelLocation[] }>;
}

/**
 * Why a label was not matched:
 * - element_missing: the scanner has no element with this key.
 * - category_not_applied: the element exists, but the STRIDE table gives its kind no such category
 *   (for example the scanner sees the element as a different kind).
 * - left_unknown: the category is there, but no rule decided it (no rule covers it yet, or no evidence was read).
 * - wrong_status: the scanner decided the opposite status.
 */
export type StrideMissCause = "element_missing" | "category_not_applied" | "left_unknown" | "wrong_status";

export interface StrideLabelOutcome {
  id: string;
  subject_key: string;
  category: StrideCategory;
  expected_status: ExpectedStatus;
  predicted_status: "unknown" | "open" | "mitigated" | null;
  hit: boolean;
  cause?: StrideMissCause;
  /** For a hit: one of the scanner's evidence lines is in a labelled evidence file. */
  evidence_file_match?: boolean;
  /** For a decided status: the scanner's evidence lines. */
  scanner_evidence?: StrideLabelLocation[];
}

export interface StrideScore {
  labels: number;
  hits: number;
  /** Labels where the scanner decided a status (open or mitigated). */
  decided: number;
  recall: number | null;
  precision: number | null;
  missesByCause: Record<StrideMissCause, number>;
  byCategory: Record<string, { labels: number; hits: number }>;
  outcomes: StrideLabelOutcome[];
  /** Scanner decisions (open or mitigated) on element and category pairs that have no label. */
  unlabeledDecisions: Array<{ key: string; category: string; status: "open" | "mitigated"; evidence: StrideLabelLocation[] }>;
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

/** Status of one category over all scanner elements that share a key: open wins, then mitigated. */
function combinedStatus(elements: PredictedStrideElement[], category: string) {
  const threats = elements.flatMap((e) => e.threats.filter((t) => t.category === category));
  if (threats.length === 0) return null;
  const open = threats.filter((t) => t.status === "open");
  if (open.length > 0) return { status: "open" as const, evidence: open.flatMap((t) => t.evidence) };
  const mitigated = threats.filter((t) => t.status === "mitigated");
  if (mitigated.length > 0) return { status: "mitigated" as const, evidence: mitigated.flatMap((t) => t.evidence) };
  return { status: "unknown" as const, evidence: [] };
}

export function scoreStrideLabels(
  labels: StrideLabelsFile,
  predicted: PredictedStrideElement[],
  options: { reviewStates?: ReviewState[] } = {},
): StrideScore {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const counted = labels.labels.filter((label) => reviewStates.includes(label.review_state));
  const byKey = new Map<string, PredictedStrideElement[]>();
  for (const element of predicted) {
    byKey.set(element.key, [...(byKey.get(element.key) ?? []), element]);
  }
  const missesByCause: Record<StrideMissCause, number> = {
    element_missing: 0,
    category_not_applied: 0,
    left_unknown: 0,
    wrong_status: 0,
  };
  const byCategory: Record<string, { labels: number; hits: number }> = {};
  const outcomes = counted.map((label): StrideLabelOutcome => {
    const bucket = (byCategory[label.category] ??= { labels: 0, hits: 0 });
    bucket.labels += 1;
    const base = {
      id: label.id,
      subject_key: label.subject_key,
      category: label.category,
      expected_status: label.expected_status,
    };
    const elements = byKey.get(label.subject_key);
    if (!elements) {
      missesByCause.element_missing += 1;
      return { ...base, predicted_status: null, hit: false, cause: "element_missing" };
    }
    const combined = combinedStatus(elements, label.category);
    if (!combined) {
      missesByCause.category_not_applied += 1;
      return { ...base, predicted_status: null, hit: false, cause: "category_not_applied" };
    }
    if (combined.status === label.expected_status) {
      bucket.hits += 1;
      const files = new Set(label.evidence.map((e) => e.file_path));
      return {
        ...base,
        predicted_status: combined.status,
        hit: true,
        evidence_file_match: combined.evidence.some((e) => files.has(e.file_path)),
        scanner_evidence: combined.evidence,
      };
    }
    const cause: StrideMissCause = combined.status === "unknown" ? "left_unknown" : "wrong_status";
    missesByCause[cause] += 1;
    return {
      ...base,
      predicted_status: combined.status,
      hit: false,
      cause,
      ...(combined.status === "unknown" ? {} : { scanner_evidence: combined.evidence }),
    };
  });
  const labelled = new Set(counted.map((label) => `${label.subject_key}#${label.category}`));
  const unlabeledDecisions: StrideScore["unlabeledDecisions"] = [];
  const seen = new Set<string>();
  for (const [key, elements] of byKey) {
    for (const category of STRIDE_CATEGORIES) {
      const pair = `${key}#${category}`;
      if (labelled.has(pair) || seen.has(pair)) continue;
      seen.add(pair);
      const combined = combinedStatus(elements, category);
      if (combined && combined.status !== "unknown") {
        unlabeledDecisions.push({ key, category, status: combined.status, evidence: combined.evidence });
      }
    }
  }
  const hits = outcomes.filter((o) => o.hit).length;
  const decided = outcomes.filter((o) => o.predicted_status === "open" || o.predicted_status === "mitigated").length;
  return {
    labels: counted.length,
    hits,
    decided,
    recall: rate(hits, counted.length),
    precision: rate(hits, decided),
    missesByCause,
    byCategory,
    outcomes,
    unlabeledDecisions,
  };
}
