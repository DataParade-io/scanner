/**
 * Boundary labels (DATAP-913 step 5): hand-reviewed expected boundaries for the
 * elements and flows of a STRIDE packet, in `annotations/boundaries.yaml`, next to stride.yaml.
 * Two kinds of label, both definite cases only (uncertain cases are left out, so the labels are
 * not exhaustive):
 * - `element_boundary`: the innermost boundary kind of a component (`expected_boundary_kind`).
 * - `flow_crossing`: whether a data flow crosses a boundary (`expected_crossing`).
 * The same packets as the STRIDE labels use. Diagnostic only, not part of the four-layer scorecard.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import { BOUNDARY_KINDS, type BoundaryKind } from "../../src/boundaries/boundaries";
import type { ReviewState } from "./schema";
import { REVIEW_STATES } from "./schema";

export const BOUNDARY_LABELS_FILE = "boundaries.yaml";
export const BOUNDARY_LABELS_VERSION = "boundary-labels/1";

export const BOUNDARY_LABEL_TYPES = ["element_boundary", "flow_crossing"] as const;
export type BoundaryLabelType = (typeof BOUNDARY_LABEL_TYPES)[number];

export interface BoundaryLabelLocation {
  file_path: string;
  line: number;
  note?: string;
}

export interface BoundaryLabel {
  id: string;
  type: BoundaryLabelType;
  /** Scanner identity key: `${type}:${name}` for a component, `flow:<source>-><target>` for a flow. */
  subject_key: string;
  /** What the element or flow is, in words. */
  element: string;
  expected_boundary_kind?: BoundaryKind;
  expected_crossing?: boolean;
  evidence: BoundaryLabelLocation[];
  rationale: string;
  review_state: ReviewState;
  proposed_by: string;
  proposed_at: string;
  /** Review record of a later change (review_method, adjudicated_in_run, reviewed_by, reviewed_at, ...). Not scored. */
  provenance?: Record<string, string | number>;
}

export interface BoundaryLabelsFile {
  version: string;
  scope_note: string;
  labels: BoundaryLabel[];
}

const LABEL_FIELDS = new Set([
  "id",
  "type",
  "subject_key",
  "element",
  "expected_boundary_kind",
  "expected_crossing",
  "evidence",
  "rationale",
  "review_state",
  "proposed_by",
  "proposed_at",
  "provenance",
]);

function parseProvenance(raw: unknown, where: string): Record<string, string | number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(where, "expected a mapping");
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string" && typeof value !== "number") fail(`${where}.${key}`, "expected a string or a number");
    out[key] = value;
  }
  return out;
}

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

function parseLocation(raw: unknown, where: string): BoundaryLabelLocation {
  if (!raw || typeof raw !== "object") fail(where, "expected {file_path, line}");
  const record = raw as Record<string, unknown>;
  const line = record.line;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) fail(`${where}.line`, "expected a positive integer");
  const location: BoundaryLabelLocation = { file_path: requireString(record.file_path, `${where}.file_path`), line };
  if (record.note !== undefined) location.note = requireString(record.note, `${where}.note`);
  return location;
}

export function parseBoundaryLabels(raw: unknown, filePath: string): BoundaryLabelsFile {
  if (!raw || typeof raw !== "object") fail(filePath, "expected a mapping");
  const doc = raw as Record<string, unknown>;
  if (doc.version !== BOUNDARY_LABELS_VERSION) fail(`${filePath}:version`, `expected ${BOUNDARY_LABELS_VERSION}`);
  if (!Array.isArray(doc.labels)) fail(`${filePath}:labels`, "expected a list");
  const ids = new Set<string>();
  const subjects = new Set<string>();
  const labels = doc.labels.map((entry, index): BoundaryLabel => {
    const where = `${filePath}:labels[${index}]`;
    if (!entry || typeof entry !== "object") fail(where, "expected a mapping");
    const record = entry as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!LABEL_FIELDS.has(key)) fail(where, `unknown field '${key}'`);
    }
    const id = requireString(record.id, `${where}.id`);
    if (ids.has(id)) fail(where, `duplicate id '${id}'`);
    ids.add(id);
    const type = oneOf(record.type, BOUNDARY_LABEL_TYPES, `${where}.type`);
    const subjectKey = requireString(record.subject_key, `${where}.subject_key`);
    if (subjects.has(`${type}#${subjectKey}`)) fail(where, `a second ${type} label for ${subjectKey}`);
    subjects.add(`${type}#${subjectKey}`);
    if (type === "flow_crossing" !== subjectKey.startsWith("flow:")) {
      fail(`${where}.subject_key`, "a flow_crossing label needs a flow: key, and only a flow_crossing label may have one");
    }
    if (!Array.isArray(record.evidence) || record.evidence.length === 0) fail(`${where}.evidence`, "expected at least one location");
    const label: BoundaryLabel = {
      id,
      type,
      subject_key: subjectKey,
      element: requireString(record.element, `${where}.element`),
      evidence: record.evidence.map((loc, i) => parseLocation(loc, `${where}.evidence[${i}]`)),
      rationale: requireString(record.rationale, `${where}.rationale`),
      review_state: oneOf(record.review_state, REVIEW_STATES, `${where}.review_state`),
      proposed_by: requireString(record.proposed_by, `${where}.proposed_by`),
      proposed_at: requireString(record.proposed_at, `${where}.proposed_at`),
    };
    if (record.provenance !== undefined) label.provenance = parseProvenance(record.provenance, `${where}.provenance`);
    if (type === "element_boundary") {
      if (record.expected_crossing !== undefined) fail(where, "an element_boundary label has no expected_crossing");
      label.expected_boundary_kind = oneOf(record.expected_boundary_kind, BOUNDARY_KINDS, `${where}.expected_boundary_kind`);
    } else {
      if (record.expected_boundary_kind !== undefined) fail(where, "a flow_crossing label has no expected_boundary_kind");
      if (typeof record.expected_crossing !== "boolean") fail(`${where}.expected_crossing`, "expected true or false");
      label.expected_crossing = record.expected_crossing;
    }
    return label;
  });
  return { version: BOUNDARY_LABELS_VERSION, scope_note: requireString(doc.scope_note, `${filePath}:scope_note`), labels };
}

export function loadBoundaryLabels(repoDir: string): BoundaryLabelsFile | null {
  const filePath = path.join(repoDir, "annotations", BOUNDARY_LABELS_FILE);
  if (!fs.existsSync(filePath)) return null;
  return parseBoundaryLabels(YAML.parse(fs.readFileSync(filePath, "utf8")), filePath);
}

/** The innermost boundary kind of every component, and the crossing of every flow, of a scan. */
export interface PredictedBoundaries {
  /** Component key to the innermost boundary kind of each component with that key. */
  elements: Map<string, BoundaryKind[]>;
  /** Flow key to the crossing of each flow with that key; a flow with an unknown end has none. */
  flows: Map<string, boolean[]>;
}

/**
 * Why a label was not matched:
 * - element_missing: the scanner has no element or flow with this key.
 * - no_boundary: the flow has an end without a boundary, so no crossing is known.
 * - wrong_kind: the element's boundary kind is not the labelled one (any element with the key counts).
 * - wrong_crossing: the scanner decided the opposite crossing.
 */
export type BoundaryMissCause = "element_missing" | "no_boundary" | "wrong_kind" | "wrong_crossing";

export interface BoundaryLabelOutcome {
  id: string;
  type: BoundaryLabelType;
  subject_key: string;
  expected: string;
  predicted: string | null;
  hit: boolean;
  cause?: BoundaryMissCause;
}

export interface BoundaryScore {
  /** Boundary assignment per element. */
  elements: { labels: number; hits: number; accuracy: number | null; byKind: Record<string, { labels: number; hits: number }> };
  /** Crossing detection per flow. Positive means the flow crosses. */
  flows: {
    labels: number;
    hits: number;
    accuracy: number | null;
    truePositives: number;
    falsePositives: number;
    falseNegatives: number;
    trueNegatives: number;
    recall: number | null;
    precision: number | null;
  };
  missesByCause: Record<BoundaryMissCause, number>;
  outcomes: BoundaryLabelOutcome[];
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export function scoreBoundaryLabels(
  labels: BoundaryLabelsFile,
  predicted: PredictedBoundaries,
  options: { reviewStates?: ReviewState[] } = {},
): BoundaryScore {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const counted = labels.labels.filter((l) => reviewStates.includes(l.review_state));
  const missesByCause: Record<BoundaryMissCause, number> = { element_missing: 0, no_boundary: 0, wrong_kind: 0, wrong_crossing: 0 };
  const byKind: Record<string, { labels: number; hits: number }> = {};
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const outcomes = counted.map((label): BoundaryLabelOutcome => {
    if (label.type === "element_boundary") {
      const expected = label.expected_boundary_kind!;
      const bucket = (byKind[expected] ??= { labels: 0, hits: 0 });
      bucket.labels += 1;
      const kinds = predicted.elements.get(label.subject_key);
      const base = { id: label.id, type: label.type, subject_key: label.subject_key, expected };
      if (!kinds || kinds.length === 0) {
        missesByCause.element_missing += 1;
        return { ...base, predicted: null, hit: false, cause: "element_missing" };
      }
      const distinct = [...new Set(kinds)].sort();
      if (distinct.length === 1 && distinct[0] === expected) {
        bucket.hits += 1;
        return { ...base, predicted: expected, hit: true };
      }
      missesByCause.wrong_kind += 1;
      return { ...base, predicted: distinct.join("+"), hit: false, cause: "wrong_kind" };
    }
    const expected = label.expected_crossing!;
    const base = { id: label.id, type: label.type, subject_key: label.subject_key, expected: expected ? "crosses" : "does not cross" };
    const crossings = predicted.flows.get(label.subject_key);
    if (!crossings) {
      missesByCause.element_missing += 1;
      if (expected) fn += 1;
      return { ...base, predicted: null, hit: false, cause: "element_missing" };
    }
    if (crossings.length === 0) {
      missesByCause.no_boundary += 1;
      if (expected) fn += 1;
      return { ...base, predicted: null, hit: false, cause: "no_boundary" };
    }
    // A key can name several flows: one that crosses makes the key cross.
    const got = crossings.some(Boolean);
    const hit = got === expected;
    if (expected && got) tp += 1;
    else if (expected && !got) fn += 1;
    else if (!expected && got) fp += 1;
    else tn += 1;
    if (!hit) missesByCause.wrong_crossing += 1;
    return { ...base, predicted: got ? "crosses" : "does not cross", hit, ...(hit ? {} : { cause: "wrong_crossing" as const }) };
  });
  const elementOutcomes = outcomes.filter((o) => o.type === "element_boundary");
  const flowOutcomes = outcomes.filter((o) => o.type === "flow_crossing");
  const elementHits = elementOutcomes.filter((o) => o.hit).length;
  const flowHits = flowOutcomes.filter((o) => o.hit).length;
  return {
    elements: { labels: elementOutcomes.length, hits: elementHits, accuracy: rate(elementHits, elementOutcomes.length), byKind },
    flows: {
      labels: flowOutcomes.length,
      hits: flowHits,
      accuracy: rate(flowHits, flowOutcomes.length),
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
      trueNegatives: tn,
      recall: rate(tp, tp + fn),
      precision: rate(tp, tp + fp),
    },
    missesByCause,
    outcomes,
  };
}
