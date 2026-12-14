/**
 * Mismatch files of the boundary and STRIDE label reports. Their labels are definite cases only, so a
 * mismatch is a label the scanner did not hit; STRIDE also lists the scanner's decisions that have no
 * label, as candidates for a missing label (never counted wrong). Every entry has empty `root_cause`,
 * `note` and `action` fields for the root-cause pass. Files live in `tests/benchmark/history/mismatches/`,
 * named like the run record of the run.
 */
import fs from "fs";
import path from "path";

import type { BoundaryReport } from "./boundary-report";
import type { StrideReport } from "./stride-report";

export const BOUNDARY_MISMATCH_SCHEMA = "boundary-mismatches/1";
export const STRIDE_MISMATCH_SCHEMA = "stride-mismatches/1";

export const LABEL_REPORT_ROOT_CAUSES = [
  "scanner_miss",
  "scanner_false_positive",
  "label_wrong",
  "label_missing",
  "naming_mismatch",
  "scope_mismatch",
  "identity_model",
  "uncertain",
] as const;
export const LABEL_REPORT_ACTIONS = ["scanner_fix", "label_fix", "scorer_fix", "none"] as const;

export interface LabelReportMismatch {
  /** `<packet>/<label id>/miss`, or `<packet>/<key>#<category>/unlabeled` for a STRIDE decision without a label. */
  id: string;
  packet: string;
  kind: "miss" | "unlabeled_decision";
  /** The report's mechanical cause (`element_missing`, `wrong_kind`, `left_unknown`, ...), or `no_label`. */
  cause: string;
  label_id: string | null;
  subject_key: string;
  /** STRIDE category, or null for boundary labels. */
  category: string | null;
  expected: string | null;
  predicted: string | null;
  root_cause: (typeof LABEL_REPORT_ROOT_CAUSES)[number] | null;
  note: string;
  action: (typeof LABEL_REPORT_ACTIONS)[number] | null;
}

export interface LabelReportMismatchFile {
  schema: typeof BOUNDARY_MISMATCH_SCHEMA | typeof STRIDE_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "boundaries" | "stride";
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  totals: { labels: number; hits: number; misses: number; unlabeled_decisions: number };
  mismatches: LabelReportMismatch[];
}

const empty = { root_cause: null, note: "", action: null } as const;

export function boundaryMismatches(report: BoundaryReport): Pick<LabelReportMismatchFile, "mismatches" | "totals"> {
  const mismatches: LabelReportMismatch[] = [];
  let labels = 0;
  let hits = 0;
  for (const packet of report.packets) {
    for (const outcome of packet.score.outcomes) {
      labels += 1;
      if (outcome.hit) {
        hits += 1;
        continue;
      }
      mismatches.push({
        id: `${packet.repoKey}/${outcome.id}/miss`,
        packet: packet.repoKey,
        kind: "miss",
        cause: outcome.cause ?? "wrong_crossing",
        label_id: outcome.id,
        subject_key: outcome.subject_key,
        category: null,
        expected: outcome.expected,
        predicted: outcome.predicted,
        ...empty,
      });
    }
  }
  return { mismatches, totals: { labels, hits, misses: labels - hits, unlabeled_decisions: 0 } };
}

export function strideMismatches(report: StrideReport): Pick<LabelReportMismatchFile, "mismatches" | "totals"> {
  const mismatches: LabelReportMismatch[] = [];
  let labels = 0;
  let hits = 0;
  let unlabeled = 0;
  for (const packet of report.packets) {
    for (const outcome of packet.score.outcomes) {
      labels += 1;
      if (outcome.hit) {
        hits += 1;
        continue;
      }
      mismatches.push({
        id: `${packet.repoKey}/${outcome.id}/miss`,
        packet: packet.repoKey,
        kind: "miss",
        cause: outcome.cause ?? "wrong_status",
        label_id: outcome.id,
        subject_key: outcome.subject_key,
        category: outcome.category,
        expected: outcome.expected_status,
        predicted: outcome.predicted_status,
        ...empty,
      });
    }
    for (const decision of packet.score.unlabeledDecisions) {
      unlabeled += 1;
      mismatches.push({
        id: `${packet.repoKey}/${decision.key}#${decision.category}/unlabeled`,
        packet: packet.repoKey,
        kind: "unlabeled_decision",
        cause: "no_label",
        label_id: null,
        subject_key: decision.key,
        category: decision.category,
        expected: null,
        predicted: decision.status,
        ...empty,
      });
    }
  }
  return { mismatches, totals: { labels, hits, misses: labels - hits, unlabeled_decisions: unlabeled } };
}

/** Problems in a (possibly filled-in) boundary or STRIDE mismatch file. */
export function validateLabelReportMismatchFile(value: unknown): string[] {
  const file = value as Partial<LabelReportMismatchFile>;
  if (!file || (file.schema !== BOUNDARY_MISMATCH_SCHEMA && file.schema !== STRIDE_MISMATCH_SCHEMA)) {
    return [`schema must be ${BOUNDARY_MISMATCH_SCHEMA} or ${STRIDE_MISMATCH_SCHEMA}`];
  }
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !LABEL_REPORT_ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !LABEL_REPORT_ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
  }
  return problems;
}

export function writeLabelReportMismatchFile(file: LabelReportMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
