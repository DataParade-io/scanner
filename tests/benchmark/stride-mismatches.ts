/**
 * Mismatch file of the STRIDE label report. The labels are definite cases only, so a mismatch is a label
 * the scanner did not hit; the scanner's decisions that have no label are listed too, as candidates for a
 * missing label (never counted wrong). Every entry has empty `root_cause`, `note` and `action` fields for
 * the root-cause pass. Files live in `tests/benchmark/history/mismatches/`, named like the run record.
 */
import fs from "fs";
import path from "path";

import type { StrideLabelLocation, StrideLabelsFile } from "./stride-labels";
import type { StrideReport } from "./stride-report";

export const STRIDE_MISMATCH_SCHEMA = "stride-mismatches/1";

export const STRIDE_ROOT_CAUSES = [
  "scanner_miss",
  "scanner_false_positive",
  "label_wrong",
  "label_missing",
  "naming_mismatch",
  "scope_mismatch",
  "identity_model",
  "uncertain",
] as const;
export const STRIDE_ACTIONS = ["scanner_fix", "label_fix", "scorer_fix", "none"] as const;

export interface StrideMismatch {
  /** `<packet>/<label id>/miss`, or `<packet>/<key>#<category>/unlabeled` for a decision without a label. */
  id: string;
  packet: string;
  kind: "miss" | "unlabeled_decision";
  /** The report's cause (`element_missing`, `category_not_applied`, `left_unknown`, `wrong_status`), or `no_label`. */
  cause: string;
  label_id: string | null;
  subject_key: string;
  category: string;
  expected: string | null;
  predicted: string | null;
  root_cause: (typeof STRIDE_ROOT_CAUSES)[number] | null;
  note: string;
  action: (typeof STRIDE_ACTIONS)[number] | null;
  /** Where the label cites code (misses). */
  label_evidence?: StrideLabelLocation[];
  /** Where the scanner's status comes from. */
  scanner_evidence?: StrideLabelLocation[];
  /** Optional, scanner or scorer side: the kind of change that would fix it. The same text for the same fix, so fixes can be counted. */
  fix?: string;
  /** Optional: the label edit made for this mismatch. */
  label_change?: string;
}

/** A label the scanner hit: the audit pool. */
export interface StrideMatched {
  packet: string;
  label_id: string;
  subject_key: string;
  category: string;
  status: string;
  evidence_file_match: boolean;
}

/** A judgment call of the pass that is not one mismatch: a convention applied, a scope change, a question for the owner. */
export interface StrideMismatchDecision {
  item: string;
  decision: string;
}

/** Audit of a seeded random sample of matched labels: the bias guard against reading only where the scanner disagrees. */
export interface StrideMismatchAudit {
  seed: number;
  pool: number;
  sampled: number;
  wrong: number;
  results: Record<string, { result: "ok" | "wrong"; note: string; label_change?: string }>;
}

export interface StrideMismatchFile {
  schema: typeof STRIDE_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "stride";
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  totals: { labels: number; hits: number; misses: number; unlabeled_decisions: number; decided?: number };
  matched?: StrideMatched[];
  mismatches: StrideMismatch[];
  audit?: StrideMismatchAudit;
  decisions?: StrideMismatchDecision[];
}

export function strideMismatches(
  report: StrideReport,
  labelsByPacket: Map<string, StrideLabelsFile> = new Map(),
): Pick<StrideMismatchFile, "mismatches" | "totals"> & { matched: StrideMatched[] } {
  const mismatches: StrideMismatch[] = [];
  const matched: StrideMatched[] = [];
  let labels = 0;
  let hits = 0;
  let unlabeled = 0;
  for (const packet of report.packets) {
    const byId = new Map((labelsByPacket.get(packet.repoKey)?.labels ?? []).map((l) => [l.id, l]));
    for (const outcome of packet.score.outcomes) {
      labels += 1;
      if (outcome.hit) {
        hits += 1;
        matched.push({
          packet: packet.repoKey,
          label_id: outcome.id,
          subject_key: outcome.subject_key,
          category: outcome.category,
          status: outcome.expected_status,
          evidence_file_match: outcome.evidence_file_match ?? false,
        });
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
        label_evidence: byId.get(outcome.id)?.evidence.map(({ file_path, line }) => ({ file_path, line })) ?? [],
        scanner_evidence: outcome.scanner_evidence ?? [],
        root_cause: null,
        note: "",
        action: null,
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
        label_evidence: [],
        scanner_evidence: decision.evidence,
        root_cause: null,
        note: "",
        action: null,
      });
    }
  }
  return { mismatches, matched, totals: { labels, hits, misses: labels - hits, unlabeled_decisions: unlabeled, decided: report.totals?.decided } };
}

/** Problems in a (possibly filled-in) STRIDE mismatch file. */
export function validateStrideMismatchFile(value: unknown): string[] {
  const file = value as Partial<StrideMismatchFile>;
  if (!file || file.schema !== STRIDE_MISMATCH_SCHEMA) return [`schema must be ${STRIDE_MISMATCH_SCHEMA}`];
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !STRIDE_ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !STRIDE_ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
    if ((m.root_cause === "scanner_miss" || m.root_cause === "scanner_false_positive") && m.action === "label_fix") {
      problems.push(`${m.id}: ${m.root_cause} cannot take label_fix`);
    }
  }
  return problems;
}

export function writeStrideMismatchFile(file: StrideMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
