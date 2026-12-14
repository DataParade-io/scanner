/**
 * Mismatch file of one scorecard run, occurrences layer: every accepted gold occurrence the scanner
 * did not match (miss) and every in-scope scanner occurrence that matched no gold record (false
 * positive), with empty fields for the root-cause classification. Written by
 * `benchmark:scorecard:mismatches` to `tests/benchmark/history/mismatches/occurrences/`, named like
 * the run record it belongs to.
 *
 * The mismatches come from the scorer's own assignment (the same pairs, the same scope rules), so
 * misses = gold - matched and false positives = in-scope predictions - matched, as in the scorecard.
 * Each entry carries the source line from the pinned clone and the rule or alias that fired, so a
 * reader sees what the scanner saw; the root cause still needs the surrounding code.
 */
import fs from "fs";
import path from "path";

import type { EvalCase } from "../eval/types";
import { evaluateCanonical } from "../eval/canonical/evaluate-fixture";
import { evidenceLocationsOverlap } from "../../src/eval/canonical/identity";
import { isEvalPathContractValid, normalizeEvalPath } from "../../src/eval/path";
import type { CanonicalScannerFinding, EvidenceLocation } from "../../src/eval/canonical/types";
import { matchPiiSignalsInFile } from "../../src/pii-signals/match-pii-signals";
import { loadAnnotations } from "./manifest";
import type { AnnotationRecord } from "./schema";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";
import { COMPONENT_ACTIONS, COMPONENT_ROOT_CAUSES, type ComponentMismatchAction, type ComponentRootCause } from "./component-mismatches";

export const OCCURRENCE_MISMATCH_SCHEMA = "occurrence-mismatches/1";

/**
 * Mechanical cause. Misses: `no_finding_at_location` (no scanner occurrence on the gold lines),
 * `concept_differs` (a scanner occurrence of another concept is there), `ambiguous_assignment`
 * (a pair existed and the one-to-one rule dropped it).
 * False positives: `no_label_at_location` (no occurrence record of any review state on the line),
 * `unaccepted_label_at_location` (a proposed or needs_adjudication record of the same concept is on
 * the line; it does not count until accepted), `negative_label_at_location` (a record of the same
 * concept says the line is not an occurrence), `gold_differs` (an accepted record of another concept
 * is on the line), `gold_already_matched` (the accepted record on the line matched another finding).
 */
export type OccurrenceMismatchCause =
  | "no_finding_at_location"
  | "concept_differs"
  | "ambiguous_assignment"
  | "no_label_at_location"
  | "unaccepted_label_at_location"
  | "negative_label_at_location"
  | "gold_differs"
  | "gold_already_matched";

export interface OccurrenceLocation {
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface OccurrenceNearRecord {
  side: "scanner" | "label";
  concept: string;
  /** Label side: the record id, review state and status. */
  id?: string;
  review_state?: string;
  status?: string;
  evidence: OccurrenceLocation;
}

export interface OccurrenceMismatch {
  /** `<packet>/<gold id>/miss`, or `<packet>/<concept>#<file>:<line>/false_positive`. Unique within the file. */
  id: string;
  packet: string;
  kind: "miss" | "false_positive";
  cause: OccurrenceMismatchCause;
  /** Concept CURIE, for example `pd:EmailAddress`. */
  concept: string;
  location: OccurrenceLocation;
  /** The source line at the pinned commit (trimmed, capped), or null when the file is missing. */
  line_text: string | null;
  /** False positives: what fired, from the matcher's reason (`signal` for a rule pattern, `alias:<token>` for a name alias). */
  match: string | null;
  /** Misses: the gold record. */
  label: null | {
    id: string;
    subject_key: string;
    labels: string[];
    review_state: string;
    review_method: string | null;
    rationale: string;
  };
  near: OccurrenceNearRecord[];
  root_cause: ComponentRootCause | null;
  note: string;
  action: ComponentMismatchAction | null;
  fix?: string;
  label_change?: string;
  basis?: "read" | "rule";
}

export interface OccurrenceMatch {
  packet: string;
  label: { id: string; subject_key: string; labels: string[]; review_method: string | null; evidence: OccurrenceLocation };
  scanner: { concept: string; evidence: OccurrenceLocation; line_text: string | null };
}

export interface OccurrenceMismatchFile {
  schema: typeof OCCURRENCE_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "scorecard";
  layer: "occurrences";
  set: "benchmark" | "components-dev";
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  totals: { gold: number; matched: number; predicted: number; predicted_matched: number };
  /** Filled in by the root-cause pass: how the mismatches were read (seed, sample size, counts). */
  read?: Record<string, unknown>;
  mismatches: OccurrenceMismatch[];
  matched: OccurrenceMatch[];
  audit?: Record<string, unknown>;
}

const MAX_LINE_TEXT = 240;

function firstLocation(locations: readonly EvidenceLocation[]): OccurrenceLocation {
  const { file_path, start_line, end_line } = locations[0];
  return { file_path: normalizeEvalPath(file_path), start_line, end_line };
}

function recordLocations(record: AnnotationRecord): EvidenceLocation[] {
  return [record.evidence, ...(record.evidence_locations ?? [])].map(({ file_path, start_line, end_line }) => ({
    file_path,
    start_line,
    end_line,
  }));
}

function conceptOfKey(key: string): string {
  return key.replace(/^(?:occurrence|mention):/i, "");
}

/** Reads clone files once per packet; returns the line text and the matcher's reason per line and concept. */
class CloneLines {
  private readonly files = new Map<string, { lines: string[]; reasons: Map<string, string> } | null>();

  constructor(private readonly root: string) {}

  private load(filePath: string) {
    if (!this.files.has(filePath)) {
      const absolute = path.join(this.root, filePath);
      if (!fs.existsSync(absolute)) {
        this.files.set(filePath, null);
      } else {
        const content = fs.readFileSync(absolute, "utf8");
        const reasons = new Map<string, string>();
        for (const hit of matchPiiSignalsInFile({ filePath, content })) {
          reasons.set(`${hit.id}@${hit.evidence.startLine}`, hit.evidence.reason.replace(/^matched pii:\S+ /, ""));
        }
        this.files.set(filePath, { lines: content.split(/\r?\n/), reasons });
      }
    }
    return this.files.get(filePath) ?? null;
  }

  text(location: OccurrenceLocation): string | null {
    const file = this.load(location.file_path);
    if (!file) return null;
    const text = (file.lines[location.start_line - 1] ?? "").trim();
    return text.length > MAX_LINE_TEXT ? `${text.slice(0, MAX_LINE_TEXT)}…` : text;
  }

  reason(concept: string, location: OccurrenceLocation): string | null {
    return this.load(location.file_path)?.reasons.get(`${concept}@${location.start_line}`) ?? null;
  }
}

function inScope(
  finding: CanonicalScannerFinding,
  scopeFiles: Set<string>,
  conceptScopes: Array<{ subjectKeys: readonly string[]; files: readonly string[] }>,
): boolean {
  const inFiles = (files: Set<string>) =>
    finding.evidenceLocations.some((loc) => isEvalPathContractValid(loc.file_path) && files.has(normalizeEvalPath(loc.file_path)));
  if (scopeFiles.size > 0 && inFiles(scopeFiles)) return true;
  return conceptScopes.some(
    (scope) => scope.subjectKeys.includes(finding.identity.identityKey) && inFiles(new Set(scope.files.map(normalizeEvalPath))),
  );
}

/** Mismatches of the occurrences layer for the packets of one run, in packet order. */
export function buildOccurrenceMismatches(
  results: BenchmarkRepoResult[],
  benchmarkRoot?: string,
): { mismatches: OccurrenceMismatch[]; matched: OccurrenceMatch[]; totals: OccurrenceMismatchFile["totals"] } {
  const mismatches: OccurrenceMismatch[] = [];
  const matched: OccurrenceMatch[] = [];
  const totals = { gold: 0, matched: 0, predicted: 0, predicted_matched: 0 };

  for (const result of results) {
    const cases: EvalCase[] = result.evalCases.filter((evalCase) => evalCase.layer === "occurrences");
    if (cases.length === 0) continue;
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
    const allRecords = loadAnnotations(repoDir, "occurrences");
    const records = new Map(allRecords.map((record) => [record.id, record]));
    const clone = new CloneLines(result.materializedPath);

    evaluateCanonical(cases, [result.scanResult], (bucket) => {
      if (bucket.layer !== "occurrences") return;
      const metaById = new Map(bucket.expectationMeta.map((meta) => [meta.id, meta]));
      const pairs = bucket.report.assignment.pairs;
      const matchedGold = new Set(pairs.map((pair) => pair.expectationId));
      const matchedFindings = new Set(pairs.map((pair) => pair.findingId));
      const findingById = new Map(bucket.findings.map((finding) => [finding.id, finding]));
      const evaluableGold = bucket.expectations.filter((gold) => {
        const meta = metaById.get(gold.id)!;
        return meta.isRecallEvaluable && !meta.unread;
      });
      totals.gold += evaluableGold.length;
      totals.matched += evaluableGold.filter((gold) => matchedGold.has(gold.id)).length;

      for (const pair of pairs) {
        const record = records.get(pair.expectationId);
        const finding = findingById.get(pair.findingId);
        if (!record || !finding || !metaById.get(pair.expectationId)?.isRecallEvaluable) continue;
        const location = firstLocation(finding.evidenceLocations);
        matched.push({
          packet: result.repoKey,
          label: {
            id: record.id,
            subject_key: record.subject.key,
            labels: record.expected.labels,
            review_method: record.provenance.review_method ?? null,
            evidence: firstLocation(recordLocations(record)),
          },
          scanner: { concept: finding.classification.conceptLeaf, evidence: location, line_text: clone.text(location) },
        });
      }

      for (const gold of evaluableGold) {
        if (matchedGold.has(gold.id)) continue;
        const record = records.get(gold.id);
        if (!record) continue;
        const overlapping = bucket.findings.filter((finding) => evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations));
        const sameConcept = overlapping.filter((finding) => finding.identity.identityKey === gold.identity.identityKey);
        const location = firstLocation(recordLocations(record));
        mismatches.push({
          id: `${result.repoKey}/${gold.id}/miss`,
          packet: result.repoKey,
          kind: "miss",
          cause: sameConcept.length > 0 ? "ambiguous_assignment" : overlapping.length > 0 ? "concept_differs" : "no_finding_at_location",
          concept: conceptOfKey(record.subject.key),
          location,
          line_text: clone.text(location),
          match: null,
          label: {
            id: record.id,
            subject_key: record.subject.key,
            labels: record.expected.labels,
            review_state: record.provenance.review_state,
            review_method: record.provenance.review_method ?? null,
            rationale: record.rationale,
          },
          near: overlapping.map((finding) => ({
            side: "scanner" as const,
            concept: finding.classification.conceptLeaf,
            evidence: firstLocation(finding.evidenceLocations),
          })),
          root_cause: null,
          note: "",
          action: null,
        });
      }

      const scopeFiles = new Set(bucket.scopeFiles.filter(isEvalPathContractValid).map(normalizeEvalPath));
      for (const finding of bucket.findings) {
        if (finding.evidenceLocations.length === 0 || !inScope(finding, scopeFiles, bucket.conceptScopes)) continue;
        totals.predicted += 1;
        if (matchedFindings.has(finding.id)) {
          totals.predicted_matched += 1;
          continue;
        }
        const concept = finding.classification.conceptLeaf;
        const nearRecords = allRecords.filter((record) => evidenceLocationsOverlap(recordLocations(record), finding.evidenceLocations));
        const sameConcept = nearRecords.filter((record) => conceptOfKey(record.subject.key) === concept);
        const acceptedSame = sameConcept.filter((record) => record.provenance.review_state === "accepted" && record.expected.status === "positive");
        let cause: OccurrenceMismatchCause = "no_label_at_location";
        if (acceptedSame.some((record) => matchedGold.has(record.id))) cause = "gold_already_matched";
        else if (sameConcept.some((record) => record.expected.status === "negative")) cause = "negative_label_at_location";
        else if (sameConcept.length > 0) cause = "unaccepted_label_at_location";
        else if (nearRecords.some((record) => record.provenance.review_state === "accepted")) cause = "gold_differs";
        const location = firstLocation(finding.evidenceLocations);
        mismatches.push({
          id: `${result.repoKey}/${concept}#${location.file_path}:${location.start_line}/false_positive`,
          packet: result.repoKey,
          kind: "false_positive",
          cause,
          concept,
          location,
          line_text: clone.text(location),
          match: clone.reason(concept, location),
          label: null,
          near: nearRecords.map((record) => ({
            side: "label" as const,
            concept: conceptOfKey(record.subject.key),
            id: record.id,
            review_state: record.provenance.review_state,
            status: record.expected.status,
            evidence: firstLocation(recordLocations(record)),
          })),
          root_cause: null,
          note: "",
          action: null,
        });
      }
    });
  }

  const seen = new Map<string, number>();
  for (const mismatch of mismatches) {
    const count = (seen.get(mismatch.id) ?? 0) + 1;
    seen.set(mismatch.id, count);
    if (count > 1) mismatch.id = `${mismatch.id}~${count}`;
  }
  return { mismatches, matched, totals };
}

/** Problems in a (possibly filled-in) occurrence mismatch file. */
export function validateOccurrenceMismatchFile(value: unknown): string[] {
  const problems: string[] = [];
  const file = value as Partial<OccurrenceMismatchFile>;
  if (!file || file.schema !== OCCURRENCE_MISMATCH_SCHEMA) return [`schema must be ${OCCURRENCE_MISMATCH_SCHEMA}`];
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !COMPONENT_ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !COMPONENT_ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
    if ((m.root_cause === "scanner_miss" || m.root_cause === "scanner_false_positive") && m.action === "label_fix") {
      problems.push(`${m.id}: ${m.root_cause} cannot take label_fix`);
    }
  }
  return problems;
}

export function occurrenceMismatchDir(mismatchDir: string): string {
  return path.join(mismatchDir, "occurrences");
}

export function writeOccurrenceMismatchFile(file: OccurrenceMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
