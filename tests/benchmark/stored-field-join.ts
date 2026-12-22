/**
 * Join of chunk censuses: the partial censuses that different labellers wrote for different line ranges of one file
 * become one complete census.
 *
 * The join fails, and writes nothing, when
 * - the chunks name different files;
 * - two chunks account for the same line: entities that overlap, a `non_field` range of one chunk inside an entity or
 *   a `non_field` range of another, or fields of two chunks that share a line;
 * - two fields have the same id (or the same entity and name);
 * - a non-blank line of the file is in no chunk (a gap). This needs the source text; without it, only the
 *   structure of the joined census is checked.
 * The joined census is also checked with the structural validator, so any problem of a chunk shows too.
 *
 * Messages hold line numbers, entity names and ids, never file text.
 */
import YAML from "yaml";

import {
  type FieldLabel,
  type StoredFieldCensus,
  checkCensusAgainstText,
  fieldLineRanges,
  validateCensusStructure,
} from "./stored-field-census";

interface Claim {
  chunk: number;
  from: number;
  to: number;
  what: string;
}

function claimsOf(chunk: StoredFieldCensus, index: number): Claim[] {
  return [
    ...chunk.entities.map((e) => ({
      chunk: index,
      from: e.from,
      to: e.to,
      what: `entity '${e.name}'`,
    })),
    ...chunk.non_field.map((r) => ({
      chunk: index,
      from: r.from,
      to: r.to,
      what: `non_field range (${r.reason})`,
    })),
  ];
}

export interface JoinResult {
  census?: StoredFieldCensus;
  problems: string[];
}

export function joinChunkCensuses(
  chunks: StoredFieldCensus[],
  options: { text?: string } = {},
): JoinResult {
  const problems: string[] = [];
  if (chunks.length === 0) return { problems: ["no chunks to join"] };
  const file = chunks[0]!.file_path;
  const other = chunks.find((c) => c.file_path !== file);
  if (other)
    return {
      problems: [
        `chunks name different files ('${file}' and '${other.file_path}')`,
      ],
    };
  const name = (i: number): string => `chunk ${i + 1}`;
  const claims = chunks.flatMap(claimsOf);
  for (let i = 0; i < claims.length; i += 1)
    for (let j = i + 1; j < claims.length; j += 1) {
      const a = claims[i]!;
      const b = claims[j]!;
      if (a.chunk === b.chunk) continue;
      if (a.from <= b.to && b.from <= a.to)
        problems.push(
          `${file}: ${name(a.chunk)} (${a.what}, lines ${a.from}-${a.to}) and ${name(b.chunk)} (${b.what}, lines ${b.from}-${b.to}) overlap on lines ${Math.max(a.from, b.from)}-${Math.min(a.to, b.to)}`,
        );
    }
  const owner = new Map<string, number>();
  const seenName = new Map<string, number>();
  const fieldLines: Array<{
    chunk: number;
    id: string;
    from: number;
    to: number;
  }> = [];
  chunks.forEach((chunk, i) => {
    for (const field of chunk.fields) {
      const first = owner.get(field.id);
      if (first !== undefined)
        problems.push(
          `${file}: field id '${field.id}' is in ${name(first)} and in ${name(i)}`,
        );
      else owner.set(field.id, i);
      const key = `${field.entity}\u0000${field.name.toLowerCase()}`;
      const seen = seenName.get(key);
      if (seen !== undefined && seen !== i)
        problems.push(
          `${file}: field '${field.entity}.${field.name}' is in ${name(seen)} and in ${name(i)}`,
        );
      else seenName.set(key, i);
      for (const r of fieldLineRanges(field))
        fieldLines.push({ chunk: i, id: field.id, from: r.from, to: r.to });
    }
  });
  for (let i = 0; i < fieldLines.length; i += 1)
    for (let j = i + 1; j < fieldLines.length; j += 1) {
      const a = fieldLines[i]!;
      const b = fieldLines[j]!;
      if (a.chunk !== b.chunk && a.from <= b.to && b.from <= a.to)
        problems.push(
          `${file}: field '${a.id}' (${name(a.chunk)}) and field '${b.id}' (${name(b.chunk)}) share lines ${Math.max(a.from, b.from)}-${Math.min(a.to, b.to)}`,
        );
    }
  const joined: StoredFieldCensus = {
    version: chunks[0]!.version,
    file_path: file,
    completeness: "complete",
    entities: chunks
      .flatMap((c) => c.entities)
      .sort((a, b) => a.from - b.from || a.to - b.to),
    non_field: chunks
      .flatMap((c) => c.non_field)
      .sort((a, b) => a.from - b.from || a.to - b.to),
    fields: chunks
      .flatMap((c) => c.fields)
      .sort((a, b) => a.line - b.line || a.id.localeCompare(b.id)),
  };
  // Already reported: overlaps between chunks. The structural check adds what a chunk got wrong on its own.
  const structural = validateCensusStructure(joined).filter(
    (message) => !problems.some((p) => p.includes(message)),
  );
  problems.push(...structural);
  if (options.text !== undefined)
    problems.push(
      ...checkCensusAgainstText(joined, options.text).map((message) =>
        message.replace(
          "are not accounted for",
          "are not accounted for by any chunk (a gap)",
        ),
      ),
    );
  return problems.length === 0 ? { census: joined, problems } : { problems };
}

// ---- writing a census file ----

const FIELD_KEY_ORDER: Array<keyof FieldLabel> = [
  "id",
  "entity",
  "name",
  "line",
  "start_line",
  "end_line",
  "also",
  "state",
  "type",
  "types",
  "possible_types",
  "settled_by",
  "name_says_type",
  "shape",
  "mixed",
  "person_attribute",
  "in_comment",
  "exposed",
  "rationale",
  "review_state",
  "proposed_by",
  "proposed_at",
  "provenance",
];

/**
 * The name of the census file of a source file: the whole path, with the separators written as `__`
 * (`app/models/user.rb` is `app__models__user.rb.yaml`). Two source files with one base name stay two census files.
 */
export function censusFileName(filePath: string): string {
  return `${filePath.replace(/[\\/]/g, "__")}.yaml`;
}

/** A census as YAML text, keys in a fixed order, every field with all its values (no `defaults`). */
export function censusToYaml(census: StoredFieldCensus): string {
  const doc: Record<string, unknown> = {
    version: census.version,
    file_path: census.file_path,
    completeness: census.completeness,
  };
  if (census.partial_reason !== undefined)
    doc.partial_reason = census.partial_reason;
  doc.entities = census.entities.map((e) => ({
    name: e.name,
    from: e.from,
    to: e.to,
  }));
  doc.non_field = census.non_field.map((r) => ({ ...r }));
  doc.fields = census.fields.map((field) => {
    const out: Record<string, unknown> = {};
    for (const key of FIELD_KEY_ORDER)
      if (field[key] !== undefined) out[key] = field[key];
    return out;
  });
  return YAML.stringify(doc, { lineWidth: 0 });
}
