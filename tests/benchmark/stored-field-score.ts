/**
 * Stored-field census scorer. Pure: takes the census labels and the scanner's personal-data hits, so it needs no
 * scan to be tested. How a hit is attributed to a field, and the limits of that, are in
 * tests/benchmark/README.md ("Stored-field census") and are repeated here.
 *
 * A hit is attributed to a field when it is in the field's file and its lines overlap the field's lines (the
 * declaration from `start_line` to `end_line`, or `line`, and the lines of each `also`). Two kinds of attribution:
 * - the hit NAMES the field: it overlaps the line that holds the field's name (not only the decorator or the
 *   continuation lines of a multi-line declaration) and gives the field's name (the column or field key it was
 *   matched to), or the word it matched is a whole word, or a run of whole words, of the field's name, or the
 *   scanner's rule for the hit's type fires on the field's name alone. Only these hits count as found.
 * - the hit is ELSEWHERE on the field's lines: a help text, a comment option, a validator, a type alias. It is
 *   reported apart and is never counted as found.
 * When the hit's lines overlap more than one labelled field, it is attributed only to the fields whose name it gives;
 * with no such field it is attributed to none and counted as ambiguous.
 */
import { personalDataAncestry } from "../../src/pii-signals/personal-data-taxonomy";
import type {
  FieldLabel,
  FieldShape,
  SettledBy,
  StoredFieldCensus,
} from "./stored-field-census";
import {
  FIELD_SHAPES,
  SETTLED_BY,
  expectedTypes,
  fieldLineRanges,
} from "./stored-field-census";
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
  /** The word of the line the hit matched, when the scanner records it. */
  token?: string;
}

/** Lower case, letters and digits only, so `created_by` and `createdBy` are one name. */
export function normaliseFieldName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Two concepts are related when one is an ancestor of the other in the taxonomy (`pd:Name` and `dpx:FirstName`).
 * Siblings are not related, and the shared top-level categories do not count: only the concept ids themselves.
 */
export function typesRelated(a: string, b: string): boolean {
  if (a === b) return true;
  return (
    personalDataAncestry(a).includes(b) || personalDataAncestry(b).includes(a)
  );
}

/** Shortest word that can name a field by being inside its name, or the other way round. */
const MIN_NAME_OVERLAP = 3;

/** Why a file of a census cannot be scored: the scanner cannot hit it. */
export type NotScoredReason =
  "sql_catalog_only" | "not_ingested" | "outside_manifest_scope";

export type FieldResult =
  "exact" | "related" | "partial" | "other_type" | "elsewhere" | "none";

export interface FieldOutcome {
  census: string;
  id: string;
  entity: string;
  name: string;
  line: number;
  state: FieldLabel["state"];
  /** The types a personal field holds. */
  types: string[];
  possible_types?: string[];
  settled_by?: SettledBy;
  name_says_type?: boolean;
  /**
   * The scanner's own reading of the name: true when its rule for any labelled type fires on the field's name (or an
   * `also` name) alone. Only set on personal fields, and only when the scorer had a `nameFires` function.
   */
  rule_fires_on_name?: boolean;
  shape: FieldShape;
  mixed: boolean;
  in_comment: boolean;
  person_attribute: boolean;
  exposed: boolean;
  /** The field is in a complete census. */
  complete: boolean;
  /** False when the census file cannot be scored (see `not_scored_reason`); the field is then in no rate. */
  scored: boolean;
  not_scored_reason?: NotScoredReason;
  /**
   * Personal fields, from the hits that name the field: every labelled type found (`exact`, or `related` when a
   * related type stands for one), some of them (`partial`), only unrelated types (`other_type`). `elsewhere`: no hit
   * names the field, some hit is elsewhere on its lines. `none`: no hit at all. Other states: `other_type` when a hit
   * names the field, `elsewhere` or `none`.
   */
  result: FieldResult;
  /** Distinct types of the hits that name the field. */
  scanner_types: string[];
  /** Distinct types of the hits elsewhere on the field's lines. */
  elsewhere_types: string[];
  /** The hits elsewhere on the lines would give every labelled type, if they counted. */
  elsewhere_matches: boolean;
}

export interface RateCount {
  fields: number;
  /** Found: the hits that name the field give every labelled type. */
  found: number;
  /** Found some of several labelled types. Reported apart; not in `found`. */
  partial: number;
  /** Hits name the field but only with unrelated types. */
  wrongType: number;
  /** No hit names the field, and a hit elsewhere on its lines has the labelled type(s). Not in `found`. */
  foundElsewhere: number;
  recall: number | null;
  /** (found + foundElsewhere) / fields, to show what the lines-only hits would add. */
  recallIncludingElsewhere: number | null;
}

export interface ClassRecall {
  /** Every counted label. */
  withExposed: RateCount;
  /** Labels not marked exposed. */
  withoutExposed: RateCount;
}

export interface NotPersonalCount {
  fields: number;
  /** Fields with at least one scanner hit that names them. */
  flagged: number;
  /** Fields with only hits elsewhere on their lines. Not in `flagged`. */
  flaggedElsewhere: number;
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

/** Keys of `StoredFieldScore.recall`: `all`, then the groups reported apart. */
export const RECALL_KEYS = [
  "all",
  ...SETTLED_BY.map((s) => `settled_by.${s}`),
  "name_says_type.true",
  "name_says_type.false",
  ...FIELD_SHAPES.map((s) => `shape.${s}`),
  "mixed",
  "multi_type",
  "in_comment",
] as const;
export type RecallKey = (typeof RECALL_KEYS)[number];

export interface NotScoredSummary {
  fields: number;
  files: number;
  byReason: Record<string, { files: number; fields: number }>;
}

export interface OutcomeSummary {
  /** Personal-field recall: over all fields, and per group (what settled the label, whether the name says the type, shape, mixed, several types, declared in a comment). */
  recall: Record<RecallKey, ClassRecall>;
  /** Recall over the personal fields of complete censuses only. */
  recallCompleteOnly: RateCount;
  notPersonal: {
    withExposed: NotPersonalCount;
    withoutExposed: NotPersonalCount;
    /** Per group: `settled_by.*`, `shape.*`, `person_attribute`. Only groups with fields. */
    by: Record<string, NotPersonalCount>;
  };
  /** Possible fields: reported apart, never counted as found. */
  possible: {
    fields: number;
    classifiedByScanner: number;
    elsewhereOnly: number;
    by: Record<string, { fields: number; classifiedByScanner: number }>;
  };
  /** Fields of census files the scanner cannot hit: in no rate above. */
  notScored: NotScoredSummary;
  /** The labeller's `name_says_type` beside the scorer's own `rule_fires_on_name`, on scored personal fields. */
  nameSays: NameSaysAgreement;
}

export interface NameSaysAgreement {
  /** Scored personal fields with both values. */
  fields: number;
  bothTrue: number;
  bothFalse: number;
  /** The labeller says the name says the type, the scanner's rule does not fire on it. */
  labellerOnly: number;
  /** The scanner's rule fires on the name, the labeller says the name does not say the type. */
  ruleOnly: number;
  /** (bothTrue + bothFalse) / fields, or null. */
  agreement: number | null;
}

function nameSaysAgreement(scored: FieldOutcome[]): NameSaysAgreement {
  const both = scored.filter(
    (o) =>
      o.state === "personal" &&
      o.name_says_type !== undefined &&
      o.rule_fires_on_name !== undefined,
  );
  const count = (labeller: boolean, rule: boolean) =>
    both.filter(
      (o) => o.name_says_type === labeller && o.rule_fires_on_name === rule,
    ).length;
  const bothTrue = count(true, true);
  const bothFalse = count(false, false);
  return {
    fields: both.length,
    bothTrue,
    bothFalse,
    labellerOnly: count(true, false),
    ruleOnly: count(false, true),
    agreement: both.length === 0 ? null : (bothTrue + bothFalse) / both.length,
  };
}

export interface StoredFieldScore extends OutcomeSummary {
  censuses: { complete: number; partial: number };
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
  const count = (pick: (o: FieldOutcome) => boolean) =>
    outcomes.filter(pick).length;
  const found = count((o) => o.result === "exact" || o.result === "related");
  const foundElsewhere = count(
    (o) => o.result === "elsewhere" && o.elsewhere_matches,
  );
  return {
    fields: outcomes.length,
    found,
    partial: count((o) => o.result === "partial"),
    wrongType: count((o) => o.result === "other_type"),
    foundElsewhere,
    recall: rate(found, outcomes.length),
    recallIncludingElsewhere: rate(found + foundElsewhere, outcomes.length),
  };
}

function notPersonalCount(outcomes: FieldOutcome[]): NotPersonalCount {
  const flagged = outcomes.filter((o) => o.result === "other_type").length;
  const flaggedElsewhere = outcomes.filter(
    (o) => o.result === "elsewhere",
  ).length;
  return {
    fields: outcomes.length,
    flagged,
    flaggedElsewhere,
    precision: rate(outcomes.length - flagged, outcomes.length),
  };
}

/** The recall groups a personal outcome belongs to. */
function recallGroups(o: FieldOutcome): RecallKey[] {
  const keys: RecallKey[] = ["all"];
  if (o.settled_by) keys.push(`settled_by.${o.settled_by}` as RecallKey);
  if (o.name_says_type !== undefined)
    keys.push(`name_says_type.${o.name_says_type}` as RecallKey);
  keys.push(`shape.${o.shape}` as RecallKey);
  if (o.mixed) keys.push("mixed");
  if (o.types.length > 1) keys.push("multi_type");
  if (o.in_comment) keys.push("in_comment");
  return keys;
}

/** How the types of some hits compare with the labelled types: how many labelled types are matched, and whether all by identity. */
function matchTypes(
  expected: string[],
  types: string[],
): { matched: number; allExact: boolean } {
  let matched = 0;
  let allExact = true;
  for (const e of expected) {
    if (types.includes(e)) matched += 1;
    else if (types.some((t) => typesRelated(t, e))) {
      matched += 1;
      allExact = false;
    }
  }
  return { matched, allExact };
}

function resultOf(
  field: FieldLabel,
  named: string[],
  elsewhere: string[],
): { result: FieldResult; elsewhereMatches: boolean } {
  const expected = expectedTypes(field);
  const elsewhereMatches =
    expected.length > 0 &&
    matchTypes(expected, elsewhere).matched === expected.length;
  if (named.length === 0)
    return {
      result: elsewhere.length > 0 ? "elsewhere" : "none",
      elsewhereMatches,
    };
  if (expected.length === 0) return { result: "other_type", elsewhereMatches };
  const { matched, allExact } = matchTypes(expected, named);
  if (matched === expected.length)
    return { result: allExact ? "exact" : "related", elsewhereMatches };
  return { result: matched > 0 ? "partial" : "other_type", elsewhereMatches };
}

export interface ScoreOptions {
  /** Review states of the labels to count. Default: proposed and accepted. */
  reviewStates?: ReviewState[];
  /** Census files the scanner cannot hit, by file path, with the reason. Their fields are in no rate. */
  notScored?: ReadonlyMap<string, NotScoredReason>;
  /**
   * True when the scanner's rule for `type` fires on the field name alone (the name as written), taken out of its
   * line. A diagnostic only (`rule_fires_on_name`, the agreement with `name_says_type`): it credits no hit.
   */
  nameFires?: (type: string, fieldName: string) => boolean;
  /**
   * True when the detection that fired covers the name `name` of `field` at its declaration: the rule's own match,
   * run on the declaration lines the hit spans, overlaps the name. This is the evidence that lets a hit that names
   * no column and carries no alias word still name the field. Without it only hits that give the name count.
   */
  matchesName?: (
    hit: ScannerFieldHit,
    field: FieldLabel,
    name: string,
  ) => boolean;
}

/** The hit gives the name of the field (or of one of its `also` names). */
export function hitNamesField(
  hit: ScannerFieldHit,
  field: FieldLabel,
  matchesName?: ScoreOptions["matchesName"],
): boolean {
  const hitNames = new Set(hit.names);
  const token = hit.token ? normaliseFieldName(hit.token) : "";
  return [field.name, ...(field.also ?? []).map((a) => a.name)].some((raw) => {
    const name = normaliseFieldName(raw);
    if (name === "") return false;
    if (hitNames.has(name)) return true;
    if (token.length >= MIN_NAME_OVERLAP && wordRunEquals(raw, token))
      return true;
    return matchesName?.(hit, field, raw) ?? false;
  });
}

/** The lower-case words of a field name: split at separators and at camel-case changes. */
export function nameWords(raw: string): string[] {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== "")
    .map((w) => w.toLowerCase());
}

/**
 * True when `token` (already normalised) is the whole name or a run of whole words of the name: the token `email`
 * is in `user_email`, the token `display_name` (normalised `displayname`) is not in `name`, and `mail` is not in
 * `email`.
 */
function wordRunEquals(rawName: string, token: string): boolean {
  const words = nameWords(rawName);
  for (let from = 0; from < words.length; from += 1) {
    let joined = "";
    for (let to = from; to < words.length; to += 1) {
      joined += words[to];
      if (joined === token) return true;
      if (joined.length >= token.length) break;
    }
  }
  return false;
}

/** The lines that hold the field's name: its `line`, and the lines of each `also`. */
function nameLineRanges(
  field: FieldLabel,
): Array<{ from: number; to: number }> {
  return [
    { from: field.line, to: field.line },
    ...(field.also ?? []).map((a) => ({
      from: a.line,
      to: Math.max(a.end_line ?? a.line, a.line),
    })),
  ];
}

/** Names the field and overlaps a line that holds its name: the only hits that count as found. */
function hitCreditsField(
  hit: ScannerFieldHit,
  field: FieldLabel,
  matchesName?: ScoreOptions["matchesName"],
): boolean {
  return (
    nameLineRanges(field).some(
      (r) => r.from <= hit.endLine && r.to >= hit.startLine,
    ) && hitNamesField(hit, field, matchesName)
  );
}

interface Attribution {
  named: Map<string, ScannerFieldHit[]>;
  elsewhere: Map<string, ScannerFieldHit[]>;
  ambiguous: number;
  outside: number;
}

/** Hits of one census file, attributed to its fields. */
function attribute(
  fields: FieldLabel[],
  hits: ScannerFieldHit[],
  matchesName: ScoreOptions["matchesName"],
): Attribution {
  const named = new Map<string, ScannerFieldHit[]>();
  const elsewhere = new Map<string, ScannerFieldHit[]>();
  let ambiguous = 0;
  let outside = 0;
  const push = (
    map: Map<string, ScannerFieldHit[]>,
    id: string,
    hit: ScannerFieldHit,
  ) => map.set(id, [...(map.get(id) ?? []), hit]);
  for (const hit of hits) {
    const overlapping = fields.filter((f) =>
      fieldLineRanges(f).some(
        (r) => r.from <= hit.endLine && r.to >= hit.startLine,
      ),
    );
    if (overlapping.length === 0) {
      outside += 1;
      continue;
    }
    if (overlapping.length === 1) {
      const owner = overlapping[0]!;
      push(
        hitCreditsField(hit, owner, matchesName) ? named : elsewhere,
        owner.id,
        hit,
      );
      continue;
    }
    const owners = overlapping.filter((f) =>
      hitCreditsField(hit, f, matchesName),
    );
    if (owners.length === 0) {
      ambiguous += 1;
      continue;
    }
    for (const owner of owners) push(named, owner.id, hit);
  }
  return { named, elsewhere, ambiguous, outside };
}

/**
 * Types of the scanner that a field of the census holds. `listed` is every distinct type the scanner lists for the
 * repository (or for the census files only; the caller decides).
 */
export function scoreTypeList(
  listed: string[],
  fields: FieldLabel[],
): TypeListScore {
  const personal = fields
    .filter((f) => f.state === "personal")
    .flatMap(expectedTypes);
  const possible = fields
    .filter((f) => f.state === "possible")
    .flatMap((f) => f.possible_types ?? []);
  const distinct = [...new Set(listed)].sort();
  const held: string[] = [];
  const undetermined: string[] = [];
  const notHeld: string[] = [];
  for (const type of distinct) {
    if (personal.some((p) => typesRelated(type, p))) held.push(type);
    else if (possible.some((p) => typesRelated(type, p)))
      undetermined.push(type);
    else notHeld.push(type);
  }
  return {
    listed: distinct,
    held,
    undetermined,
    notHeld,
    precision: rate(held.length, distinct.length),
    precisionExcludingUndetermined: rate(
      held.length,
      distinct.length - undetermined.length,
    ),
  };
}

function notScoredSummary(outcomes: FieldOutcome[]): NotScoredSummary {
  const skipped = outcomes.filter((o) => !o.scored);
  const files = new Map<string, { reason: string; fields: number }>();
  for (const o of skipped) {
    const entry = files.get(o.census) ?? {
      reason: o.not_scored_reason ?? "unknown",
      fields: 0,
    };
    entry.fields += 1;
    files.set(o.census, entry);
  }
  const byReason: Record<string, { files: number; fields: number }> = {};
  for (const { reason, fields } of files.values()) {
    const entry = (byReason[reason] ??= { files: 0, fields: 0 });
    entry.files += 1;
    entry.fields += fields;
  }
  return { fields: skipped.length, files: files.size, byReason };
}

/** The numbers of a set of outcomes. Also used to total the outcomes of several packets. Fields of files that cannot be scored are left out of every rate. */
export function summariseOutcomes(all: FieldOutcome[]): OutcomeSummary {
  const outcomes = all.filter((o) => o.scored);
  const personal = outcomes.filter((o) => o.state === "personal");
  const classRecall = (list: FieldOutcome[]): ClassRecall => ({
    withExposed: rateCount(list),
    withoutExposed: rateCount(list.filter((o) => !o.exposed)),
  });
  const recall = {} as Record<RecallKey, ClassRecall>;
  for (const key of RECALL_KEYS)
    recall[key] = classRecall(
      personal.filter((o) => recallGroups(o).includes(key)),
    );
  const notPersonal = outcomes.filter((o) => o.state === "not_personal");
  const by: Record<string, NotPersonalCount> = {};
  const groups = [
    ...SETTLED_BY.map((s) => `settled_by.${s}`),
    ...FIELD_SHAPES.map((s) => `shape.${s}`),
    "person_attribute",
  ];
  for (const group of groups) {
    const list = notPersonal.filter((o) =>
      group === "person_attribute"
        ? o.person_attribute
        : group.startsWith("shape.")
          ? `shape.${o.shape}` === group
          : `settled_by.${o.settled_by}` === group,
    );
    if (list.length > 0) by[group] = notPersonalCount(list);
  }
  const possible = outcomes.filter((o) => o.state === "possible");
  const possibleBy: Record<
    string,
    { fields: number; classifiedByScanner: number }
  > = {};
  for (const o of possible) {
    for (const group of [
      `shape.${o.shape}`,
      `settled_by.${o.settled_by ?? "nothing"}`,
    ]) {
      const entry = (possibleBy[group] ??= {
        fields: 0,
        classifiedByScanner: 0,
      });
      entry.fields += 1;
      if (o.result !== "none" && o.result !== "elsewhere")
        entry.classifiedByScanner += 1;
    }
  }
  return {
    recall,
    recallCompleteOnly: rateCount(personal.filter((o) => o.complete)),
    notPersonal: {
      withExposed: notPersonalCount(notPersonal),
      withoutExposed: notPersonalCount(notPersonal.filter((o) => !o.exposed)),
      by,
    },
    possible: {
      fields: possible.length,
      classifiedByScanner: possible.filter(
        (o) => o.result !== "none" && o.result !== "elsewhere",
      ).length,
      elsewhereOnly: possible.filter((o) => o.result === "elsewhere").length,
      by: possibleBy,
    },
    notScored: notScoredSummary(all),
    nameSays: nameSaysAgreement(outcomes),
  };
}

export function scoreStoredFields(
  censuses: StoredFieldCensus[],
  hits: ScannerFieldHit[],
  options: ScoreOptions = {},
): StoredFieldScore {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const outcomes: FieldOutcome[] = [];
  let complete = 0;
  let partial = 0;
  let ambiguousHits = 0;
  let hitsOutsideFields = 0;
  for (const census of censuses) {
    if (census.completeness === "complete") complete += 1;
    else partial += 1;
    const counted = census.fields.filter((f) =>
      reviewStates.includes(f.review_state),
    );
    const reason = options.notScored?.get(census.file_path);
    const fileHits = reason
      ? []
      : hits.filter((h) => h.filePath === census.file_path);
    const attributed = attribute(
      census.fields.filter((f) => f.review_state !== "rejected"),
      fileHits,
      options.matchesName,
    );
    ambiguousHits += attributed.ambiguous;
    hitsOutsideFields += attributed.outside;
    const distinct = (list: ScannerFieldHit[] | undefined) =>
      [...new Set((list ?? []).map((h) => h.type))].sort();
    for (const field of counted) {
      const named = distinct(attributed.named.get(field.id));
      const elsewhere = distinct(attributed.elsewhere.get(field.id));
      const { result, elsewhereMatches } = resultOf(field, named, elsewhere);
      const outcome: FieldOutcome = {
        census: census.file_path,
        id: field.id,
        entity: field.entity,
        name: field.name,
        line: field.line,
        state: field.state,
        types: expectedTypes(field),
        shape: field.shape ?? "plain",
        mixed: field.mixed === true,
        in_comment: field.in_comment === true,
        person_attribute: field.person_attribute === true,
        exposed: field.exposed === true,
        complete: census.completeness === "complete",
        scored: reason === undefined,
        result,
        scanner_types: named,
        elsewhere_types: elsewhere,
        elsewhere_matches: elsewhereMatches,
      };
      if (reason) outcome.not_scored_reason = reason;
      if (field.possible_types) outcome.possible_types = field.possible_types;
      if (field.settled_by) outcome.settled_by = field.settled_by;
      if (field.name_says_type !== undefined)
        outcome.name_says_type = field.name_says_type;
      const nameFires = options.nameFires;
      if (field.state === "personal" && nameFires) {
        const names = [field.name, ...(field.also ?? []).map((a) => a.name)];
        outcome.rule_fires_on_name = expectedTypes(field).some((type) =>
          names.some((n) => nameFires(type, n)),
        );
      }
      outcomes.push(outcome);
    }
  }
  return {
    censuses: { complete, partial },
    ...summariseOutcomes(outcomes),
    ambiguousHits,
    hitsOutsideFields,
    outcomes,
  };
}
