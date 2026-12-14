/**
 * Mismatch file of one third-party run: every gold vendor the scanner missed and every
 * vendor it reported that no label names, with empty fields for the root-cause classification.
 * Written by `benchmark:third-parties:mismatches`, read by a person (or an agent) who opens the
 * cited code in the pinned clone and fills in `root_cause`, `note` and `action`.
 * Files live in `tests/benchmark/history/mismatches/`, named like the run record they belong to.
 */
import fs from "fs";
import path from "path";

import type { ThirdPartyPacketRow } from "./third-party-report";
import type { ThirdPartyLocation, VendorMissCause } from "./third-party-labels";

export const MISMATCH_FILE_SCHEMA = "third-party-mismatches/1";

export const ROOT_CAUSES = [
  "scanner_miss",
  "scanner_false_positive",
  "label_wrong",
  "label_missing",
  "naming_mismatch",
  "scope_mismatch",
  "uncertain",
] as const;
export const ACTIONS = ["scanner_fix", "label_fix", "none"] as const;
export type RootCause = (typeof ROOT_CAUSES)[number];
export type MismatchAction = (typeof ACTIONS)[number];
export type MismatchCause = VendorMissCause | "false_positive";

export interface Mismatch {
  /** `<packet>/<vendor key>/<kind>`, unique within the file. */
  id: string;
  packet: string;
  /** `miss`: a gold vendor not found. `false_positive`: reported, but no label names it. */
  kind: "miss" | "false_positive";
  /** Component key (`third_party:<vendor>`). */
  vendor: string;
  cause: MismatchCause;
  /** Label route, for misses. */
  route: string | null;
  uncertain: boolean | null;
  label_review_state: string | null;
  /** Where the label says the vendor is (misses): manifest, imports, call sites. */
  label_evidence: { manifest: ThirdPartyLocation[]; imports: ThirdPartyLocation[]; call_sites: ThirdPartyLocation[] } | null;
  /** Where the scanner reported it, in manifest scope (false positives and provenance_wrong). */
  scanner_evidence: ThirdPartyLocation[];
  /** Classification, empty until someone has read the code. */
  root_cause: RootCause | null;
  note: string;
  action: MismatchAction | null;
  /** Optional, scanner-side only: the kind of scanner change that would fix it. The same text for the same fix, so fixes can be counted. */
  fix?: string;
  /** Optional: the label edit made for this mismatch, when the label side was at fault. */
  label_change?: string;
  /** Optional: the mismatch file of the earlier pass whose classification this entry carries over unchanged (same cause, same evidence). */
  carried_from?: string;
  /** Optional: true when a carried entry was read again in this pass and its note or fix tag was corrected. */
  reread?: boolean;
}

/** A judgment call of the pass that is not one mismatch: a convention applied, a rename, a record deleted or kept, a decision flagged for the owner. */
export interface MismatchDecision {
  /** What the decision is about (a record, a group of records or a convention). */
  item: string;
  decision: string;
  convention?: string;
  note: string;
}

/** Audit of a seeded random sample of matched records (true positives): the bias guard against fixing labels only where the scanner disagrees. */
export interface MismatchAudit {
  seed: number;
  /** Matched gold records the sample was drawn from. */
  pool: number;
  sampled: number;
  wrong: number;
  results: Record<string, { result: "ok" | "wrong"; note: string; label_change?: string }>;
}

export interface MismatchFile {
  schema: typeof MISMATCH_FILE_SCHEMA;
  /** File name of the run record in `history/runs/`, or null when the run wrote none (`--no-history`). */
  run_record: string | null;
  eval: "third-party";
  set: "benchmark" | "heldout";
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  mismatches: Mismatch[];
  /** Filled in by the root-cause pass. */
  audit?: MismatchAudit;
  /** Filled in by the root-cause pass (since pass 4). */
  decisions?: MismatchDecision[];
}

export function buildMismatches(rows: ThirdPartyPacketRow[]): Mismatch[] {
  const out: Mismatch[] = [];
  for (const row of rows) {
    const evidence = row.mismatchEvidence;
    for (const miss of row.score.misses) {
      const label = evidence?.labels[miss.subject_key];
      const keys = label ? [label.subject_key, ...(label.aliases ?? [])] : [miss.subject_key];
      out.push({
        id: `${row.repoKey}/${miss.subject_key}/miss`,
        packet: row.repoKey,
        kind: "miss",
        vendor: miss.subject_key,
        cause: miss.cause,
        route: miss.route,
        uncertain: miss.uncertain,
        label_review_state: label?.review_state ?? null,
        label_evidence: label
          ? {
              manifest: label.provenance.manifest.map(({ file_path, line }) => ({ file_path, line })),
              imports: label.provenance.imports.map(({ file_path, line }) => ({ file_path, line })),
              call_sites: label.provenance.call_sites,
            }
          : null,
        scanner_evidence: miss.cause === "provenance_wrong" ? keys.flatMap((key) => evidence?.predicted[key] ?? []) : [],
        root_cause: null,
        note: "",
        action: null,
      });
    }
    for (const key of row.score.falsePositives) {
      out.push({
        id: `${row.repoKey}/${key}/false_positive`,
        packet: row.repoKey,
        kind: "false_positive",
        vendor: key,
        cause: "false_positive",
        route: null,
        uncertain: null,
        label_review_state: null,
        label_evidence: null,
        scanner_evidence: evidence?.predicted[key] ?? [],
        root_cause: null,
        note: "",
        action: null,
      });
    }
  }
  return out;
}

/** Same stem as the run record (`<stamp>-<eval>-<set>-<sha>`), so the two files sort and read together. */
export function mismatchFilename(runRecordFile: string): string {
  return path.basename(runRecordFile);
}

/** Problems in a (possibly filled-in) mismatch file. Empty classification is allowed; a half-filled one is not. */
export function validateMismatchFile(value: unknown): string[] {
  const problems: string[] = [];
  const file = value as Partial<MismatchFile>;
  if (!file || file.schema !== MISMATCH_FILE_SCHEMA) return [`schema must be ${MISMATCH_FILE_SCHEMA}`];
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
    if (m.root_cause === "scanner_miss" || m.root_cause === "scanner_false_positive") {
      if (m.action === "label_fix") problems.push(`${m.id}: ${m.root_cause} cannot take label_fix`);
    }
  }
  return problems;
}

export function writeMismatchFile(file: MismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, runRecordFile ? mismatchFilename(runRecordFile) : fallbackName);
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
