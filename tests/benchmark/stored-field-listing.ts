/**
 * Does the scanner's stored-field list (`storedFields` of the scan result) hold the fields that the census names?
 * Pure: takes the census labels, the list and (optionally) the census scoring outcomes, so it needs no scan to be
 * tested. The list is a measure of what the scanner read, not of what it found: the share of labelled fields that
 * the list has is the "listed" share, and it has nothing to say about personal data.
 *
 * A label and a listed field are the same stored field when they are in the same file, the label's name (or one of
 * its `also` names) is the field's name, and the field is declared on the
 * label's lines or within a few lines of its name line. A label named by the property of a mapped column (`id` for the
 * column `user_id`) is matched by its lines. One label takes one listed declaration.
 */
import type { StoredField } from "../../src/core/types/stored-field";
import type { StoredFieldCensus } from "./stored-field-census";
import type { FieldOutcome } from "./stored-field-score";
import { normaliseFieldName } from "./stored-field-score";
import type { ReviewState } from "./schema";

/** How far (in lines) a listed declaration may be from the label's name line when the names are equal. */
const NEAR_LINES = 12;

export interface ListingMiss {
  census: string;
  id: string;
  name: string;
  line: number;
  state: string;
}

export interface ListingScore {
  /** Labelled fields counted (in the review states asked for). */
  labelled: number;
  /** Labelled fields that the list has. */
  listed: number;
  /** The labelled fields the list lacks. */
  missing: ListingMiss[];
  /** Listed fields declared in a census file that no label knows. */
  unlabelled: number;
  unlabelledIds: string[];
  /**
   * Personal labelled fields that the list has, against the census scoring: found by the scorer and classified in
   * the list, found and not classified, classified and not found (the scorer says a hit names another type or only
   * the lines).
   */
  personal: { listed: number; foundAndClassified: number; foundNotClassified: number; classifiedNotFound: number };
  /** Listed labelled fields by the label's state, then by the state the list gives (`possible` -> `unknown`: 20). */
  states: StateTable;
}

export type StateTable = Record<string, Record<string, number>>;

interface Declaration {
  field: StoredField;
  line: number;
  names: Set<string>;
}

function declarations(fields: StoredField[]): Map<string, Declaration[]> {
  const byFile = new Map<string, Declaration[]>();
  for (const field of fields) {
    const names = new Set([normaliseFieldName(field.name)]);
    for (const location of field.locations) {
      const list = byFile.get(location.file) ?? [];
      list.push({ field, line: location.line, names });
      byFile.set(location.file, list);
    }
  }
  return byFile;
}

export function scoreListing(
  censuses: StoredFieldCensus[],
  storedFields: StoredField[],
  options: { reviewStates?: ReviewState[]; outcomes?: FieldOutcome[] } = {},
): ListingScore {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const byFile = declarations(storedFields);
  const taken = new Set<Declaration>();
  const known = new Set<string>();
  const outcomeOf = new Map((options.outcomes ?? []).map((o) => [`${o.census}\u0000${o.id}`, o]));
  const score: ListingScore = {
    labelled: 0,
    listed: 0,
    missing: [],
    unlabelled: 0,
    unlabelledIds: [],
    personal: { listed: 0, foundAndClassified: 0, foundNotClassified: 0, classifiedNotFound: 0 },
    states: {},
  };
  for (const census of censuses) {
    const candidates = byFile.get(census.file_path) ?? [];
    for (const label of census.fields) {
      if (!reviewStates.includes(label.review_state)) continue;
      score.labelled += 1;
      const wanted = new Set([label.name, ...(label.also ?? []).map((a) => a.name)].map(normaliseFieldName));
      const from = label.start_line ?? label.line;
      const to = label.end_line ?? label.line;
      const free = candidates.filter((c) => !taken.has(c));
      const named = free
        .filter((c) => [...wanted].some((name) => c.names.has(name)))
        .sort((a, b) => Math.abs(a.line - label.line) - Math.abs(b.line - label.line));
      const hit =
        named[0] && Math.abs(named[0].line - label.line) <= NEAR_LINES ? named[0] : free.find((c) => c.line >= from && c.line <= to);
      if (!hit) {
        score.missing.push({ census: census.file_path, id: label.id, name: label.name, line: label.line, state: label.state });
        continue;
      }
      taken.add(hit);
      known.add(hit.field.id);
      score.listed += 1;
      const row = (score.states[label.state] ??= {});
      row[hit.field.state] = (row[hit.field.state] ?? 0) + 1;
      const outcome = outcomeOf.get(`${census.file_path}\u0000${label.id}`);
      if (label.state === "personal" && outcome?.scored) {
        const found = outcome.result === "exact" || outcome.result === "related";
        const classified = hit.field.state === "personal";
        score.personal.listed += 1;
        if (found && classified) score.personal.foundAndClassified += 1;
        else if (found) score.personal.foundNotClassified += 1;
        else if (classified) score.personal.classifiedNotFound += 1;
      }
    }
  }
  const files = new Set(censuses.map((c) => c.file_path));
  for (const field of storedFields) {
    if (known.has(field.id) || !field.locations.some((l) => files.has(l.file))) continue;
    score.unlabelled += 1;
    score.unlabelledIds.push(field.id);
  }
  return score;
}

/** Add the listing scores of several packets. */
export function sumListings(listings: ListingScore[]): Omit<ListingScore, "missing" | "unlabelledIds"> & { share: number | null } {
  const sum = (pick: (l: ListingScore) => number): number => listings.reduce((n, l) => n + pick(l), 0);
  const labelled = sum((l) => l.labelled);
  const listed = sum((l) => l.listed);
  const states: StateTable = {};
  for (const listing of listings) {
    for (const [label, row] of Object.entries(listing.states)) {
      const total = (states[label] ??= {});
      for (const [state, count] of Object.entries(row)) total[state] = (total[state] ?? 0) + count;
    }
  }
  return {
    labelled,
    listed,
    unlabelled: sum((l) => l.unlabelled),
    personal: {
      listed: sum((l) => l.personal.listed),
      foundAndClassified: sum((l) => l.personal.foundAndClassified),
      foundNotClassified: sum((l) => l.personal.foundNotClassified),
      classifiedNotFound: sum((l) => l.personal.classifiedNotFound),
    },
    states,
    share: labelled === 0 ? null : listed / labelled,
  };
}
