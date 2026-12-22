/**
 * Stored-field census scorer. Pure: takes the census labels and the scanner's personal-data hits, so it needs no
 * scan to be tested. How a hit is attributed to a field, and the limits of that, are in
 * tests/benchmark/stored-fields/labelling-guide.md ("How the scorer decides") and are repeated here.
 *
 * A hit is attributed to a field when it is in the field's file and its lines overlap the field's lines
 * (`start_line`..`end_line`, or `line`). When the hit's lines overlap more than one labelled field, it is attributed
 * only to the fields whose name the hit also gives (the column, the field key or the keyword it matched); with
 * no such name it is attributed to none and counted as ambiguous. The type is not checked against the line text,
 * so a hit on another word of the line counts for the field.
 */
import { personalDataAncestry } from "../../src/pii-signals/personal-data-taxonomy";
import type { EvidenceClass, FieldLabel, StoredFieldCensus } from "./stored-field-census";
import { EVIDENCE_CLASSES, fieldSpan } from "./stored-field-census";
import type { ReviewState } from "./schema";

/** One personal-data hit of the scanner, reduced to what the census needs. */
export interface ScannerFieldHit {
  filePath: string;
  startLine: number;
  endLine: number;
  /** The concept id (`pd:EmailAddress`). */
  type: string;
  /** Normalised names the hit gives for the stored field it names (a column, a field key). May be empty. */
  names: string[];
}

/** Lower case, letters and digits only, so `entered_by` and `enteredBy` are one name. */
export function normaliseFieldName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Two concepts are related when one is an ancestor of the other in the taxonomy (`pd:Name` and `dpx:FirstName`).
 * Siblings are not related, and the shared top-level categories do not count: only the concept ids themselves.
 */
export function typesRelated(a: string, b: string): boolean {
  if (a === b) return true;
  return personalDataAncestry(a).includes(b) || personalDataAncestry(b).includes(a);
}

export type FieldResult = "exact" | "related" | "other_type" | "none";

export interface FieldOutcome {
  census: string;
  id: string;
  entity: string;
  name: string;
  line: number;
  state: FieldLabel["state"];
  type?: string;
  possible_types?: string[];
  evidence_class?: EvidenceClass;
  exposed: boolean;
  /** The field is in a complete census. */
  complete: boolean;
  /** Personal fields: how the scanner's types at the field compare with the label. Other states: `none` or `other_type`. */
  result: FieldResult;
  /** The distinct types the scanner gave at this field. */
  scanner_types: string[];
}

export interface RateCount {
  fields: number;
  found: number;
  foundAnyType: number;
  recall: number | null;
  recallAnyType: number | null;
}

export interface ClassRecall {
  /** Every counted label. */
  withExposed: RateCount;
  /** Labels not marked exposed. */
  withoutExposed: RateCount;
}

export interface NotPersonalCount {
  fields: number;
  /** Fields with at least one scanner hit at them. */
  flagged: number;
  precision: number | null;
}

export interface TypeListScore {
  /** Types the scanner lists, distinct. */
  listed: string[];
  /** Listed types that a personal field of the census holds (same or related type). */
  held: string[];
  /** Listed types no personal field holds but a possible field could. Not counted as held. */
  undetermined: string[];
  /** Listed types that nothing in the census holds. */
  notHeld: string[];
  /** held / listed. */
  precision: number | null;
  /** held / (listed - undetermined). */
  precisionExcludingUndetermined: number | null;
}

export interface StoredFieldScore {
  censuses: { complete: number; partial: number };
  /** Personal-field recall per evidence class, and over all classes (`all`). */
  recall: Record<EvidenceClass | "all", ClassRecall>;
  /** Recall over the personal fields of complete censuses only. */
  recallCompleteOnly: RateCount;
  notPersonal: {
    withExposed: NotPersonalCount;
    withoutExposed: NotPersonalCount;
    byClass: Record<string, NotPersonalCount>;
  };
  /** Possible fields: reported apart, never counted as found. */
  possible: { fields: number; classifiedByScanner: number; byClass: Record<string, { fields: number; classifiedByScanner: number }> };
  /** Hits in a census file that overlap more than one field and name none of them, so no field got them. */
  ambiguousHits: number;
  /** Hits of the census files that overlap no labelled field. */
  hitsOutsideFields: number;
  outcomes: FieldOutcome[];
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function rateCount(outcomes: FieldOutcome[]): RateCount {
  const found = outcomes.filter((o) => o.result === "exact" || o.result === "related").length;
  const anyType = outcomes.filter((o) => o.result !== "none").length;
  return { fields: outcomes.length, found, foundAnyType: anyType, recall: rate(found, outcomes.length), recallAnyType: rate(anyType, outcomes.length) };
}

function notPersonalCount(outcomes: FieldOutcome[]): NotPersonalCount {
  const flagged = outcomes.filter((o) => o.result !== "none").length;
  return { fields: outcomes.length, flagged, precision: rate(outcomes.length - flagged, outcomes.length) };
}

function resultOf(field: FieldLabel, types: string[]): FieldResult {
  if (types.length === 0) return "none";
  if (field.type !== undefined) {
    if (types.includes(field.type)) return "exact";
    if (types.some((t) => typesRelated(t, field.type!))) return "related";
  }
  return "other_type";
}

export interface ScoreOptions {
  /** Review states of the labels to count. Default: proposed and accepted. */
  reviewStates?: ReviewState[];
}

/** Hits of one census file, attributed to its fields. Fields that share a hit by name are both given it. */
function attribute(fields: FieldLabel[], hits: ScannerFieldHit[]): { byField: Map<string, ScannerFieldHit[]>; ambiguous: number; outside: number } {
  const byField = new Map<string, ScannerFieldHit[]>();
  let ambiguous = 0;
  let outside = 0;
  for (const hit of hits) {
    const overlapping = fields.filter((f) => {
      const span = fieldSpan(f);
      return span.from <= hit.endLine && span.to >= hit.startLine;
    });
    let owners = overlapping;
    if (overlapping.length === 0) {
      outside += 1;
      continue;
    }
    if (overlapping.length > 1) {
      const names = new Set(hit.names);
      owners = overlapping.filter((f) => names.has(normaliseFieldName(f.name)));
      if (owners.length === 0) {
        ambiguous += 1;
        continue;
      }
    }
    for (const owner of owners) byField.set(owner.id, [...(byField.get(owner.id) ?? []), hit]);
  }
  return { byField, ambiguous, outside };
}

/**
 * Types of the scanner that a field of the census holds. `listed` is every distinct type the scanner lists for the
 * repository (or for the census files only; the caller decides).
 */
export function scoreTypeList(listed: string[], fields: FieldLabel[]): TypeListScore {
  const personal = fields.filter((f) => f.state === "personal" && f.type !== undefined).map((f) => f.type!);
  const possible = fields.filter((f) => f.state === "possible").flatMap((f) => f.possible_types ?? []);
  const distinct = [...new Set(listed)].sort();
  const held: string[] = [];
  const undetermined: string[] = [];
  const notHeld: string[] = [];
  for (const type of distinct) {
    if (personal.some((p) => typesRelated(type, p))) held.push(type);
    else if (possible.some((p) => typesRelated(type, p))) undetermined.push(type);
    else notHeld.push(type);
  }
  return {
    listed: distinct,
    held,
    undetermined,
    notHeld,
    precision: rate(held.length, distinct.length),
    precisionExcludingUndetermined: rate(held.length, distinct.length - undetermined.length),
  };
}

export type OutcomeSummary = Pick<StoredFieldScore, "recall" | "recallCompleteOnly" | "notPersonal" | "possible">;

/** The numbers of a set of outcomes. Also used to total the outcomes of several packets. */
export function summariseOutcomes(outcomes: FieldOutcome[]): OutcomeSummary {
  const personal = outcomes.filter((o) => o.state === "personal");
  const classRecall = (list: FieldOutcome[]): ClassRecall => ({
    withExposed: rateCount(list),
    withoutExposed: rateCount(list.filter((o) => !o.exposed)),
  });
  const recall = { all: classRecall(personal) } as Record<EvidenceClass | "all", ClassRecall>;
  for (const cls of EVIDENCE_CLASSES) recall[cls] = classRecall(personal.filter((o) => o.evidence_class === cls));
  const notPersonal = outcomes.filter((o) => o.state === "not_personal");
  const byClass: Record<string, NotPersonalCount> = {};
  for (const cls of [...EVIDENCE_CLASSES, "unclassed"] as const) {
    const list = notPersonal.filter((o) => (o.evidence_class ?? "unclassed") === cls);
    if (list.length > 0) byClass[cls] = notPersonalCount(list);
  }
  const possible = outcomes.filter((o) => o.state === "possible");
  const possibleByClass: Record<string, { fields: number; classifiedByScanner: number }> = {};
  for (const o of possible) {
    const entry = (possibleByClass[o.evidence_class ?? "unclassed"] ??= { fields: 0, classifiedByScanner: 0 });
    entry.fields += 1;
    if (o.result !== "none") entry.classifiedByScanner += 1;
  }
  return {
    recall,
    recallCompleteOnly: rateCount(personal.filter((o) => o.complete)),
    notPersonal: {
      withExposed: notPersonalCount(notPersonal),
      withoutExposed: notPersonalCount(notPersonal.filter((o) => !o.exposed)),
      byClass,
    },
    possible: { fields: possible.length, classifiedByScanner: possible.filter((o) => o.result !== "none").length, byClass: possibleByClass },
  };
}

export function scoreStoredFields(censuses: StoredFieldCensus[], hits: ScannerFieldHit[], options: ScoreOptions = {}): StoredFieldScore {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const outcomes: FieldOutcome[] = [];
  let complete = 0;
  let partial = 0;
  let ambiguousHits = 0;
  let hitsOutsideFields = 0;
  for (const census of censuses) {
    if (census.completeness === "complete") complete += 1;
    else partial += 1;
    const counted = census.fields.filter((f) => reviewStates.includes(f.review_state));
    const fileHits = hits.filter((h) => h.filePath === census.file_path);
    const { byField, ambiguous, outside } = attribute(census.fields.filter((f) => f.review_state !== "rejected"), fileHits);
    ambiguousHits += ambiguous;
    hitsOutsideFields += outside;
    for (const field of counted) {
      const types = [...new Set((byField.get(field.id) ?? []).map((h) => h.type))].sort();
      const outcome: FieldOutcome = {
        census: census.file_path,
        id: field.id,
        entity: field.entity,
        name: field.name,
        line: field.line,
        state: field.state,
        exposed: field.exposed === true,
        complete: census.completeness === "complete",
        result: resultOf(field, types),
        scanner_types: types,
      };
      if (field.type !== undefined) outcome.type = field.type;
      if (field.possible_types) outcome.possible_types = field.possible_types;
      if (field.evidence_class) outcome.evidence_class = field.evidence_class;
      outcomes.push(outcome);
    }
  }
  return { censuses: { complete, partial }, ...summariseOutcomes(outcomes), ambiguousHits, hitsOutsideFields, outcomes };
}
