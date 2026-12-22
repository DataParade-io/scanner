/**
 * Stored-field census labels: for one schema file, every stored field with its state (personal, possible or
 * not personal), type, evidence class, file and line. One census file per schema file, in
 * `annotations/stored-fields/*.yaml` of a packet. Labels come from reading the code, never from scanner output.
 * Format, validation rules and labelling method: tests/benchmark/stored-fields/labelling-guide.md.
 *
 * A census is `complete` when the file is fully accounted for: every non-blank line is either part of a labelled
 * field or inside a `non_field` range with a reason. It is `partial` when only the listed `entities` are
 * accounted for, and then says why. The validator checks this against the file text, so a missed field shows
 * as a line nobody accounts for.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import { isPersonalDataConcept } from "../../src/pii-signals/personal-data-taxonomy";
import { REVIEW_STATES, type ReviewState } from "./schema";

export const STORED_FIELD_CENSUS_VERSION = "stored-field-census/1";
/** Folder of a packet's census files, under `annotations/`. */
export const STORED_FIELD_CENSUS_DIR = "stored-fields";

export const FIELD_STATES = ["personal", "possible", "not_personal"] as const;
export type FieldState = (typeof FIELD_STATES)[number];

/**
 * Why the label has the state it has:
 * - named_for_type: the name says the type (`email`, `phone_number`).
 * - named_for_role: the name says a role, and what it holds comes from elsewhere (`assessed_by`, `entered_by`).
 * - settled_by_reference: a reference, a validator or the column type settles it (a foreign key to a person table,
 *   an email validator, an IP address column type).
 * - free_text_or_json: free text or an open JSON column that may hold personal data.
 * - stored_outside_database: the field is stored in a file or another store, not in a database table.
 */
export const EVIDENCE_CLASSES = [
  "named_for_type",
  "named_for_role",
  "settled_by_reference",
  "free_text_or_json",
  "stored_outside_database",
] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export const COMPLETENESS_VALUES = ["complete", "partial"] as const;
export type Completeness = (typeof COMPLETENESS_VALUES)[number];

/** Why a range of lines holds no stored field. */
export const NON_FIELD_REASONS = [
  "syntax",
  "comment",
  "index_or_constraint",
  "no_stored_column",
  "code_not_schema",
  "other",
] as const;
export type NonFieldReason = (typeof NON_FIELD_REASONS)[number];

export interface FieldLabel {
  id: string;
  /** The entity (table, model, class, schema object) that holds the field; names one of the census `entities`. */
  entity: string;
  /** The field name as written on `line`. */
  name: string;
  /** The line that holds the name. */
  line: number;
  /** First line of the declaration when it starts above `line` (decorators, annotations). */
  start_line?: number;
  /** Last line of the declaration when it ends below `line`. */
  end_line?: number;
  state: FieldState;
  /** Taxonomy concept (`pd:EmailAddress`). Required when the state is personal, forbidden otherwise. */
  type?: string;
  /** Types the field could hold, for a possible field. */
  possible_types?: string[];
  /** Required for personal and possible fields; optional for a field that is not personal. */
  evidence_class?: EvidenceClass;
  /** True when the scanner result for this field was known before the label was written. */
  exposed?: boolean;
  rationale: string;
  review_state: ReviewState;
  proposed_by: string;
  proposed_at: string;
  /** Review record of a later change (review_method, adjudicated_in_run, reviewed_by, reviewed_at, ...). Not scored. */
  provenance?: Record<string, string | number>;
}

export interface CensusEntity {
  name: string;
  /** First and last line of the entity, header and closing line included. */
  from: number;
  to: number;
}

export interface NonFieldRange {
  from: number;
  to: number;
  reason: NonFieldReason;
  note?: string;
}

export interface StoredFieldCensus {
  version: typeof STORED_FIELD_CENSUS_VERSION;
  /** The schema file, relative to the repository root. */
  file_path: string;
  completeness: Completeness;
  /** Required when partial: what the census leaves out. */
  partial_reason?: string;
  entities: CensusEntity[];
  non_field: NonFieldRange[];
  fields: FieldLabel[];
}

const CENSUS_KEYS = new Set(["version", "file_path", "completeness", "partial_reason", "defaults", "entities", "non_field", "fields"]);
const DEFAULT_KEYS = new Set(["review_state", "proposed_by", "proposed_at", "provenance"]);
const FIELD_KEYS = new Set([
  "id",
  "entity",
  "name",
  "line",
  "start_line",
  "end_line",
  "state",
  "type",
  "possible_types",
  "evidence_class",
  "exposed",
  "rationale",
  "review_state",
  "proposed_by",
  "proposed_at",
  "provenance",
]);

function fail(where: string, message: string): never {
  throw new Error(`${where}: ${message}`);
}

function requireString(value: unknown, where: string): string {
  if (typeof value !== "string" || value.trim() === "") fail(where, "expected a non-empty string");
  return value;
}

function requireLine(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) fail(where, "expected a positive integer");
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], where: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) fail(where, `expected one of ${allowed.join(", ")}`);
  return value as T;
}

function asMapping(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(where, "expected a mapping");
  return value as Record<string, unknown>;
}

function noUnknownKeys(record: Record<string, unknown>, allowed: Set<string>, where: string): void {
  for (const key of Object.keys(record)) if (!allowed.has(key)) fail(where, `unknown field '${key}'`);
}

function parseProvenance(raw: unknown, where: string): Record<string, string | number> {
  const mapping = asMapping(raw, where);
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(mapping)) {
    if (typeof value !== "string" && typeof value !== "number") fail(`${where}.${key}`, "expected a string or a number");
    out[key] = value;
  }
  return out;
}

function parseField(raw: unknown, where: string, defaults: Record<string, unknown>): FieldLabel {
  const record = asMapping(raw, where);
  noUnknownKeys(record, FIELD_KEYS, where);
  const merged: Record<string, unknown> = { ...defaults, ...record };
  const state = oneOf(merged.state, FIELD_STATES, `${where}.state`);
  const field: FieldLabel = {
    id: requireString(merged.id, `${where}.id`),
    entity: requireString(merged.entity, `${where}.entity`),
    name: requireString(merged.name, `${where}.name`),
    line: requireLine(merged.line, `${where}.line`),
    state,
    rationale: requireString(merged.rationale, `${where}.rationale`),
    review_state: oneOf(merged.review_state, REVIEW_STATES, `${where}.review_state`),
    proposed_by: requireString(merged.proposed_by, `${where}.proposed_by`),
    proposed_at: requireString(merged.proposed_at, `${where}.proposed_at`),
  };
  if (merged.start_line !== undefined) field.start_line = requireLine(merged.start_line, `${where}.start_line`);
  if (merged.end_line !== undefined) field.end_line = requireLine(merged.end_line, `${where}.end_line`);
  if (state === "personal") field.type = requireString(merged.type, `${where}.type`);
  else if (merged.type !== undefined) fail(`${where}.type`, `a field that is ${state} has no type; use possible_types for a possible field`);
  if (merged.possible_types !== undefined) {
    if (state !== "possible") fail(`${where}.possible_types`, "only a possible field has possible_types");
    if (!Array.isArray(merged.possible_types) || merged.possible_types.length === 0) fail(`${where}.possible_types`, "expected a non-empty list");
    field.possible_types = merged.possible_types.map((t, i) => requireString(t, `${where}.possible_types[${i}]`));
  }
  if (state === "not_personal") {
    if (merged.evidence_class !== undefined) field.evidence_class = oneOf(merged.evidence_class, EVIDENCE_CLASSES, `${where}.evidence_class`);
  } else {
    field.evidence_class = oneOf(merged.evidence_class, EVIDENCE_CLASSES, `${where}.evidence_class`);
  }
  if (merged.exposed !== undefined) {
    if (typeof merged.exposed !== "boolean") fail(`${where}.exposed`, "expected true or false");
    field.exposed = merged.exposed;
  }
  if (merged.provenance !== undefined) field.provenance = parseProvenance(merged.provenance, `${where}.provenance`);
  return field;
}

/** Shape of one census document. Throws on the first malformed value; `validateCensusStructure` reports the rest. */
export function parseStoredFieldCensus(raw: unknown, filePath: string): StoredFieldCensus {
  const doc = asMapping(raw, filePath);
  noUnknownKeys(doc, CENSUS_KEYS, filePath);
  if (doc.version !== STORED_FIELD_CENSUS_VERSION) fail(`${filePath}:version`, `expected ${STORED_FIELD_CENSUS_VERSION}`);
  const completeness = oneOf(doc.completeness, COMPLETENESS_VALUES, `${filePath}:completeness`);
  let defaults: Record<string, unknown> = {};
  if (doc.defaults !== undefined) {
    defaults = asMapping(doc.defaults, `${filePath}:defaults`);
    noUnknownKeys(defaults, DEFAULT_KEYS, `${filePath}:defaults`);
  }
  if (!Array.isArray(doc.entities) || doc.entities.length === 0) fail(`${filePath}:entities`, "expected a non-empty list");
  const entities = doc.entities.map((entry, index): CensusEntity => {
    const where = `${filePath}:entities[${index}]`;
    const record = asMapping(entry, where);
    noUnknownKeys(record, new Set(["name", "from", "to"]), where);
    return { name: requireString(record.name, `${where}.name`), from: requireLine(record.from, `${where}.from`), to: requireLine(record.to, `${where}.to`) };
  });
  const nonFieldRaw = doc.non_field ?? [];
  if (!Array.isArray(nonFieldRaw)) fail(`${filePath}:non_field`, "expected a list");
  const nonField = nonFieldRaw.map((entry, index): NonFieldRange => {
    const where = `${filePath}:non_field[${index}]`;
    const record = asMapping(entry, where);
    noUnknownKeys(record, new Set(["from", "to", "reason", "note"]), where);
    const range: NonFieldRange = {
      from: requireLine(record.from, `${where}.from`),
      to: requireLine(record.to, `${where}.to`),
      reason: oneOf(record.reason, NON_FIELD_REASONS, `${where}.reason`),
    };
    if (record.note !== undefined) range.note = requireString(record.note, `${where}.note`);
    if (range.reason === "other" && !range.note) fail(`${where}.note`, "a range with reason 'other' needs a note");
    return range;
  });
  if (!Array.isArray(doc.fields)) fail(`${filePath}:fields`, "expected a list");
  const fields = doc.fields.map((entry, index) => parseField(entry, `${filePath}:fields[${index}]`, defaults));
  const census: StoredFieldCensus = {
    version: STORED_FIELD_CENSUS_VERSION,
    file_path: requireString(doc.file_path, `${filePath}:file_path`),
    completeness,
    entities,
    non_field: nonField,
    fields,
  };
  if (doc.partial_reason !== undefined) census.partial_reason = requireString(doc.partial_reason, `${filePath}:partial_reason`);
  return census;
}

export function fieldSpan(field: Pick<FieldLabel, "line" | "start_line" | "end_line">): { from: number; to: number } {
  return { from: Math.min(field.start_line ?? field.line, field.line), to: Math.max(field.end_line ?? field.line, field.line) };
}

function normaliseNameForDuplicate(name: string): string {
  return name.toLowerCase();
}

/** Problems that need no file: duplicates, unknown types, ranges, entity references, completeness. Empty when valid. */
export function validateCensusStructure(census: StoredFieldCensus): string[] {
  const problems: string[] = [];
  const where = census.file_path;
  if (census.completeness === "partial" && !census.partial_reason) problems.push(`${where}: a partial census needs partial_reason`);
  if (census.completeness === "complete" && census.partial_reason) problems.push(`${where}: a complete census has no partial_reason`);
  const entityNames = new Set<string>();
  for (const entity of census.entities) {
    if (entityNames.has(entity.name)) problems.push(`${where}: duplicate entity '${entity.name}'`);
    entityNames.add(entity.name);
    if (entity.to < entity.from) problems.push(`${where}: entity '${entity.name}' ends (${entity.to}) before it starts (${entity.from})`);
  }
  for (const range of census.non_field) {
    if (range.to < range.from) problems.push(`${where}: non_field range ${range.from}-${range.to} ends before it starts`);
  }
  const entityByName = new Map(census.entities.map((e) => [e.name, e]));
  const ids = new Set<string>();
  const keys = new Set<string>();
  const positions = new Set<string>();
  for (const field of census.fields) {
    const label = `${where}: field '${field.id}'`;
    if (ids.has(field.id)) problems.push(`${label}: duplicate id`);
    ids.add(field.id);
    const key = `${field.entity}#${normaliseNameForDuplicate(field.name)}`;
    if (keys.has(key)) problems.push(`${label}: duplicate field '${field.name}' in entity '${field.entity}'`);
    keys.add(key);
    const position = `${field.line}#${field.name}`;
    if (positions.has(position)) problems.push(`${label}: '${field.name}' is already labelled at line ${field.line}`);
    positions.add(position);
    if (field.type !== undefined && !isPersonalDataConcept(field.type)) problems.push(`${label}: unknown type '${field.type}'`);
    for (const type of field.possible_types ?? []) {
      if (!isPersonalDataConcept(type)) problems.push(`${label}: unknown type '${type}' in possible_types`);
    }
    const span = fieldSpan(field);
    if (field.start_line !== undefined && field.start_line > field.line) problems.push(`${label}: start_line is below line`);
    if (field.end_line !== undefined && field.end_line < field.line) problems.push(`${label}: end_line is above line`);
    const entity = entityByName.get(field.entity);
    if (!entity) problems.push(`${label}: entity '${field.entity}' is not listed in entities`);
    else if (field.line < entity.from || field.line > entity.to) problems.push(`${label}: line ${field.line} is outside entity '${field.entity}' (${entity.from}-${entity.to})`);
    for (const range of census.non_field) {
      if (span.from <= range.to && span.to >= range.from) problems.push(`${label}: lines ${span.from}-${span.to} overlap the non_field range ${range.from}-${range.to}`);
    }
  }
  return problems;
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function compressLines(lines: number[]): string {
  const parts: string[] = [];
  let start = lines[0]!;
  let previous = start;
  for (const line of [...lines.slice(1), Number.POSITIVE_INFINITY]) {
    if (line === previous + 1) {
      previous = line;
      continue;
    }
    parts.push(start === previous ? `${start}` : `${start}-${previous}`);
    start = line;
    previous = line;
  }
  return parts.join(", ");
}

/**
 * Problems with a census against the text of its file: a line past the end, a name that is not on its line, and,
 * for the lines the census must account for (the whole file when complete, the entities when partial), any
 * non-blank line that is neither part of a labelled field nor inside a non_field range. That last check is what
 * finds a field nobody listed. Messages carry line numbers only, never file text.
 */
export function checkCensusAgainstText(census: StoredFieldCensus, text: string): string[] {
  const problems: string[] = [];
  const where = census.file_path;
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const count = lines.length;
  const at = (n: number): string => lines[n - 1] ?? "";
  for (const entity of census.entities) {
    if (entity.to > count) problems.push(`${where}: entity '${entity.name}' ends at ${entity.to}, past the end (${count} lines)`);
  }
  for (const range of census.non_field) {
    if (range.to > count) problems.push(`${where}: non_field range ${range.from}-${range.to} is past the end (${count} lines)`);
  }
  const covered = new Set<number>();
  for (const field of census.fields) {
    const span = fieldSpan(field);
    if (span.to > count) {
      problems.push(`${where}: field '${field.id}' lines ${span.from}-${span.to} are past the end (${count} lines)`);
      continue;
    }
    if (!at(field.line).includes(field.name)) problems.push(`${where}: field '${field.id}': name '${field.name}' is not on line ${field.line}`);
    for (let n = span.from; n <= span.to; n += 1) covered.add(n);
  }
  for (const range of census.non_field) for (let n = range.from; n <= Math.min(range.to, count); n += 1) covered.add(n);
  const domain = new Set<number>();
  if (census.completeness === "complete") {
    for (let n = 1; n <= count; n += 1) domain.add(n);
  } else {
    for (const entity of census.entities) for (let n = entity.from; n <= Math.min(entity.to, count); n += 1) domain.add(n);
  }
  const unaccounted = [...domain].filter((n) => !covered.has(n) && !isBlank(at(n))).sort((a, b) => a - b);
  if (unaccounted.length > 0) {
    problems.push(
      `${where}: ${unaccounted.length} line(s) are not accounted for (${compressLines(unaccounted)}): label the field there, or list the lines in non_field with a reason`,
    );
  }
  return problems;
}

/** A census file of a packet, with the directory entry it came from. */
export interface LoadedCensus {
  census: StoredFieldCensus;
  /** Path of the YAML file. */
  source: string;
}

export function censusDir(repoDir: string): string {
  return path.join(repoDir, "annotations", STORED_FIELD_CENSUS_DIR);
}

export function listCensusFiles(repoDir: string): string[] {
  const dir = censusDir(repoDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => path.join(dir, name));
}

/** Every census of a packet, parsed and structurally valid. Throws with every structural problem. Empty when none. */
export function loadStoredFieldCensuses(repoDir: string): LoadedCensus[] {
  const loaded = listCensusFiles(repoDir).map((source): LoadedCensus => ({ source, census: parseStoredFieldCensus(YAML.parse(fs.readFileSync(source, "utf8")), source) }));
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const { census, source } of loaded) {
    problems.push(...validateCensusStructure(census).map((p) => `${path.basename(source)}: ${p}`));
    const earlier = seen.get(census.file_path);
    if (earlier) problems.push(`${path.basename(source)}: a second census for ${census.file_path} (also in ${earlier})`);
    seen.set(census.file_path, path.basename(source));
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return loaded;
}

/** Problems of every census of a packet against the clone: the file exists, and `checkCensusAgainstText` finds none. */
export function checkCensusesAgainstClone(censuses: LoadedCensus[], cloneRoot: string): string[] {
  const problems: string[] = [];
  for (const { census } of censuses) {
    const full = path.join(cloneRoot, census.file_path);
    if (!fs.existsSync(full)) {
      problems.push(`${census.file_path}: is not in the clone`);
      continue;
    }
    problems.push(...checkCensusAgainstText(census, fs.readFileSync(full, "utf8")));
  }
  return problems;
}
