/**
 * Stored-field mismatch file (`stored-field-mismatches/1`): every personal field the scanner did not find, every
 * field marked not personal that the scanner classified, the possible fields it classified, and the listed types the
 * census does not hold, each with empty root-cause fields for the person or agent who reads the code. Written by
 * `run-stored-field-report --mismatches` under `history/mismatches/` with the name of the run record. The process is
 * in tests/benchmark/README.md, "Root-cause loop (stored fields)".
 */
import fs from "fs";
import path from "path";

import type { ReviewState } from "./schema";
import type { FieldOutcome, ScannerFieldHit, StoredFieldScore, TypeListScore } from "./stored-field-score";

export const STORED_FIELD_MISMATCH_FILE_SCHEMA = "stored-field-mismatches/1";

/** Lines around a field in which a scanner hit is listed as near. */
const NEAR_LINES = 5;
/** At most this many near hits per mismatch. */
const NEAR_LIMIT = 8;

export type StoredFieldMissCause = "no_scanner_type" | "unrelated_type";

export interface NearHit {
  type: string;
  lines: string;
}

interface Review {
  root_cause: string;
  note: string;
  action: string;
}

export interface StoredFieldMiss extends Review {
  id: string;
  packet: string;
  census: string;
  entity: string;
  name: string;
  line: number;
  expected: string;
  evidence_class?: string;
  exposed: boolean;
  cause: StoredFieldMissCause;
  /** Types the scanner gave at the field (unrelated to the label). */
  scanner_types: string[];
  /** Scanner hits of the same file within a few lines of the field, of a type the scanner did not give at the field. */
  near_hits: NearHit[];
  /** Lines of the same file where the scanner gave the labelled type. */
  same_type_elsewhere_in_file: string[];
}

export interface StoredFieldFalsePositive extends Review {
  id: string;
  packet: string;
  census: string;
  entity: string;
  name: string;
  line: number;
  evidence_class?: string;
  exposed: boolean;
  scanner_types: string[];
}

export interface StoredFieldPossibleClassified {
  id: string;
  packet: string;
  census: string;
  name: string;
  line: number;
  possible_types: string[];
  scanner_types: string[];
}

export interface StoredFieldMatched {
  id: string;
  packet: string;
  census: string;
  name: string;
  line: number;
  expected: string;
  result: string;
}

export interface StoredFieldMismatchFile {
  schema: typeof STORED_FIELD_MISMATCH_FILE_SCHEMA;
  run_record: string | null;
  eval: "stored-fields";
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: ReviewState[];
  totals: unknown;
  matched: StoredFieldMatched[];
  misses: StoredFieldMiss[];
  false_positives: StoredFieldFalsePositive[];
  possible_classified: StoredFieldPossibleClassified[];
  /** Per packet: listed types that no personal field holds. */
  types_not_held: Array<{ packet: string; types: string[]; undetermined: string[] }>;
}

export interface StoredFieldMismatchPacket {
  repoKey: string;
  outcomes: FieldOutcome[];
  hits: ScannerFieldHit[];
  typeList: TypeListScore;
  score: StoredFieldScore;
}

function lineRef(hit: ScannerFieldHit): string {
  return hit.startLine === hit.endLine ? `${hit.startLine}` : `${hit.startLine}-${hit.endLine}`;
}

const empty: Review = { root_cause: "", note: "", action: "" };

export function buildStoredFieldMismatches(packets: StoredFieldMismatchPacket[]): Pick<
  StoredFieldMismatchFile,
  "matched" | "misses" | "false_positives" | "possible_classified" | "types_not_held"
> {
  const matched: StoredFieldMatched[] = [];
  const misses: StoredFieldMiss[] = [];
  const falsePositives: StoredFieldFalsePositive[] = [];
  const possibleClassified: StoredFieldPossibleClassified[] = [];
  const typesNotHeld: StoredFieldMismatchFile["types_not_held"] = [];
  for (const packet of packets) {
    // Fields' lines per census file, to tell which hits no field received.
    for (const o of packet.outcomes) {
      const base = { id: o.id, packet: packet.repoKey, census: o.census, name: o.name, line: o.line };
      if (o.state === "personal") {
        if (o.result === "exact" || o.result === "related") {
          matched.push({ ...base, expected: o.type!, result: o.result });
          continue;
        }
        const fileHits = packet.hits.filter((h) => h.filePath === o.census);
        const near = fileHits
          .filter((h) => h.endLine >= o.line - NEAR_LINES && h.startLine <= o.line + NEAR_LINES)
          .filter((h) => !o.scanner_types.includes(h.type))
          .slice(0, NEAR_LIMIT)
          .map((h) => ({ type: h.type, lines: lineRef(h) }));
        misses.push({
          ...base,
          entity: o.entity,
          expected: o.type!,
          ...(o.evidence_class ? { evidence_class: o.evidence_class } : {}),
          exposed: o.exposed,
          cause: o.result === "none" ? "no_scanner_type" : "unrelated_type",
          scanner_types: o.scanner_types,
          near_hits: near,
          same_type_elsewhere_in_file: fileHits.filter((h) => h.type === o.type).slice(0, NEAR_LIMIT).map(lineRef),
          ...empty,
        });
      } else if (o.state === "not_personal") {
        if (o.result !== "none") {
          falsePositives.push({
            ...base,
            entity: o.entity,
            ...(o.evidence_class ? { evidence_class: o.evidence_class } : {}),
            exposed: o.exposed,
            scanner_types: o.scanner_types,
            ...empty,
          });
        }
      } else if (o.result !== "none") {
        possibleClassified.push({ ...base, possible_types: o.possible_types ?? [], scanner_types: o.scanner_types });
      }
    }
    if (packet.typeList.notHeld.length > 0 || packet.typeList.undetermined.length > 0) {
      typesNotHeld.push({ packet: packet.repoKey, types: packet.typeList.notHeld, undetermined: packet.typeList.undetermined });
    }
  }
  const byId = (a: { packet: string; census: string; line: number; id: string }, b: { packet: string; census: string; line: number; id: string }) =>
    a.packet.localeCompare(b.packet) || a.census.localeCompare(b.census) || a.line - b.line || a.id.localeCompare(b.id);
  return {
    matched: matched.sort(byId),
    misses: misses.sort(byId),
    false_positives: falsePositives.sort(byId),
    possible_classified: possibleClassified.sort(byId),
    types_not_held: typesNotHeld.sort((a, b) => a.packet.localeCompare(b.packet)),
  };
}

export function writeStoredFieldMismatchFile(file: StoredFieldMismatchFile, name: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, name);
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
