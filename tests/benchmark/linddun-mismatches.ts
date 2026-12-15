/**
 * Mismatch file of the LINDDUN label report. A mismatch is a label the scanner got wrong: an `applies`
 * label it does not apply (`element_missing`, `category_not_applied`) or a `not_applicable` label it
 * applies (`wrong_applied`). The scanner's categories on pairs without a label are listed too, as
 * candidates for a missing label (never counted wrong). Every entry has empty `root_cause`, `note` and
 * `action` fields for the root-cause pass. Files live in `tests/benchmark/history/mismatches/`, named
 * like the run record. Labels the scanner got right are listed in `matched` (the audit pool).
 */
import fs from "fs";
import path from "path";

import type { LinddunReport } from "./linddun-report";
import { STRIDE_ACTIONS, STRIDE_ROOT_CAUSES } from "./stride-mismatches";

export const LINDDUN_MISMATCH_SCHEMA = "linddun-mismatches/1";
export const LINDDUN_ROOT_CAUSES = STRIDE_ROOT_CAUSES;
export const LINDDUN_ACTIONS = STRIDE_ACTIONS;

export interface LinddunMismatch {
  /** `<packet>/<label id>/miss`, or `<packet>/<key>#<category>/unlabeled` for a decision without a label. */
  id: string;
  packet: string;
  kind: "miss" | "false_positive" | "unlabeled_decision";
  /** The report's outcome (`element_missing`, `category_not_applied`, `wrong_applied`), or `no_label`. */
  cause: string;
  label_id: string | null;
  subject_key: string;
  category: string;
  expected: string | null;
  /** `applies`, `not_applied`, or null when the scanner has no element with the key. */
  predicted: string | null;
  root_cause: (typeof LINDDUN_ROOT_CAUSES)[number] | null;
  note: string;
  action: (typeof LINDDUN_ACTIONS)[number] | null;
}

export interface LinddunMismatchFile {
  schema: typeof LINDDUN_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "linddun";
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  totals: { labels: number; hits: number; correct_abstains: number; misses: number; false_positives: number; unlabeled_decisions: number };
  matched: Array<{ packet: string; label_id: string; subject_key: string; category: string; expected: string }>;
  mismatches: LinddunMismatch[];
}

export function linddunMismatches(report: LinddunReport): Pick<LinddunMismatchFile, "mismatches" | "totals" | "matched"> {
  const mismatches: LinddunMismatch[] = [];
  const matched: LinddunMismatchFile["matched"] = [];
  const totals = { labels: 0, hits: 0, correct_abstains: 0, misses: 0, false_positives: 0, unlabeled_decisions: 0 };
  for (const packet of report.packets) {
    for (const o of packet.score.outcomes) {
      totals.labels += 1;
      if (o.outcome === "hit" || o.outcome === "correct_abstain") {
        if (o.outcome === "hit") totals.hits += 1;
        else totals.correct_abstains += 1;
        matched.push({ packet: packet.repoKey, label_id: o.id, subject_key: o.subject_key, category: o.category, expected: o.expected });
        continue;
      }
      const falsePositive = o.outcome === "wrong_applied";
      if (falsePositive) totals.false_positives += 1;
      else totals.misses += 1;
      mismatches.push({
        id: `${packet.repoKey}/${o.id}/${falsePositive ? "false_positive" : "miss"}`,
        packet: packet.repoKey,
        kind: falsePositive ? "false_positive" : "miss",
        cause: o.outcome,
        label_id: o.id,
        subject_key: o.subject_key,
        category: o.category,
        expected: o.expected,
        predicted: o.predicted_applies === null ? null : o.predicted_applies ? "applies" : "not_applied",
        root_cause: null,
        note: "",
        action: null,
      });
    }
    for (const decision of packet.score.unlabeledDecisions) {
      totals.unlabeled_decisions += 1;
      mismatches.push({
        id: `${packet.repoKey}/${decision.key}#${decision.category}/unlabeled`,
        packet: packet.repoKey,
        kind: "unlabeled_decision",
        cause: "no_label",
        label_id: null,
        subject_key: decision.key,
        category: decision.category,
        expected: null,
        predicted: "applies",
        root_cause: null,
        note: "",
        action: null,
      });
    }
  }
  return { mismatches, totals, matched };
}

/** Problems in a (possibly filled-in) LINDDUN mismatch file. */
export function validateLinddunMismatchFile(value: unknown): string[] {
  const file = value as Partial<LinddunMismatchFile>;
  if (!file || file.schema !== LINDDUN_MISMATCH_SCHEMA) return [`schema must be ${LINDDUN_MISMATCH_SCHEMA}`];
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !LINDDUN_ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !LINDDUN_ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
  }
  return problems;
}

export function writeLinddunMismatchFile(file: LinddunMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
