/**
 * Mismatch file of one scorecard run, data-items layer: every accepted gold data item the scanner
 * did not match (miss) and every in-scope scanner data item that matched no gold record (false
 * positive), with empty fields for the root-cause classification. Written by
 * `benchmark:scorecard:mismatches` next to the component mismatch file, as
 * `history/mismatches/<run record>.data-items.json`.
 *
 * A scanner data item is one concept per packet (`data_item:pd:EmailAddress`) with every code line
 * where the concept was seen. The scorer cuts it into one slice per line and pairs gold records with
 * slices (same concept, same file, overlapping lines). The finding counts as matched for precision
 * when any slice is paired. This file uses the scorer's own assignment, so the counts add up to the
 * scorecard's: misses = gold - matched, false positives = in-scope predictions - matched.
 */
import fs from "fs";
import path from "path";

import type { EvalCase, LayerFinding } from "../eval/types";
import { evaluateCanonical } from "../eval/canonical/evaluate-fixture";
import { dataItemsEvidenceOverlaps } from "../../src/eval/canonical/match";
import { isEvalPathContractValid, normalizeEvalPath } from "../../src/eval/path";
import type { CanonicalGoldExpectation, CanonicalScannerFinding, EvidenceLocation } from "../../src/eval/canonical/types";
import { loadAnnotations } from "./manifest";
import type { AnnotationRecord } from "./schema";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";

export const DATA_ITEM_MISMATCH_SCHEMA = "data-item-mismatches/1";

/** File name suffix: the component mismatch file of the same run has the run record's own name. */
export const DATA_ITEM_MISMATCH_SUFFIX = ".data-items.json";

export const DATA_ITEM_ROOT_CAUSES = [
  "scanner_miss",
  "scanner_false_positive",
  "label_wrong",
  "label_missing",
  "naming_mismatch",
  "scope_mismatch",
  "identity_model",
  "uncertain",
] as const;
export const DATA_ITEM_ACTIONS = ["scanner_fix", "label_fix", "scorer_fix", "none"] as const;
export type DataItemRootCause = (typeof DATA_ITEM_ROOT_CAUSES)[number];
export type DataItemMismatchAction = (typeof DATA_ITEM_ACTIONS)[number];

/**
 * Mechanical cause, from comparing the two sides at the same lines. Not a root cause.
 *
 * Misses: `no_finding_at_location` (no scanner line of any concept overlaps the gold evidence),
 * `concept_differs` (a scanner line of another concept overlaps it), `same_concept_elsewhere_in_file`
 * (the scanner saw the gold concept in the same file, at other lines), `ambiguous_assignment` (a
 * pair existed and the one-to-one rule dropped it).
 * False positives: `no_gold_at_location` (no gold record overlaps any in-scope line of the finding),
 * `gold_concept_differs` (an accepted gold record of another concept overlaps one of its lines),
 * `negative_gold_at_location` (a negative or rejected record overlaps one of its lines),
 * `ambiguous_assignment`.
 */
export type DataItemMismatchCause =
  | "no_finding_at_location"
  | "concept_differs"
  | "same_concept_elsewhere_in_file"
  | "ambiguous_assignment"
  | "no_gold_at_location"
  | "gold_concept_differs"
  | "negative_gold_at_location";

export interface DataItemLocation {
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface DataItemNear {
  side: "scanner" | "label";
  reason: "same_location" | "same_concept_in_file";
  /** Scanner: the concept identity (`data_item:pd:Name`). Label: the gold id. */
  key: string;
  concept: string;
  /** Labels only: review state and expected status, so a rejected record is visible as such. */
  review_state?: string;
  status?: string;
  evidence: DataItemLocation[];
}

export interface DataItemMismatch {
  /** `<packet>/<gold id>/miss` or `<packet>/<concept identity>/false_positive`. Unique within the file. */
  id: string;
  packet: string;
  kind: "miss" | "false_positive";
  cause: DataItemMismatchCause;
  /** Concept identity the scorer pairs on: `data_item:<concept>`. */
  identity_key: string;
  /** Misses: the gold record. */
  label: null | {
    id: string;
    subject_key: string;
    subject_name: string | null;
    labels: string[];
    concept: string;
    review_state: string;
    reviewed_by: string | null;
    rationale: string;
    evidence: DataItemLocation[];
  };
  /** False positives: the scanner data item, with its lines in the packet's data-items scope. */
  scanner: null | {
    key: string;
    labels: string[];
    concept: string;
    /** The finding's lines in scope files (the lines that make it a prediction), first few. */
    in_scope_evidence: DataItemLocation[];
    in_scope_total: number;
    /** All lines of the finding, in and out of scope. */
    evidence_total: number;
  };
  near: DataItemNear[];
  root_cause: DataItemRootCause | null;
  note: string;
  action: DataItemMismatchAction | null;
  /** Optional, scanner side only: the kind of scanner change that would fix it. */
  fix?: string;
  /** Optional: the label edit made for this mismatch. */
  label_change?: string;
  /** Set when the data is there but one side gives it the wrong data category: the label's category (`label_wrong`) or the scanner's (`scanner_false_positive`, `scanner_miss`). */
  wrong_category?: "label" | "scanner";
  /** `read` (someone opened the code for this one) or `rule` (a mechanical rule applied to a group). */
  basis?: "read" | "rule";
}

/** A gold record the scanner matched, with the scanner line it was paired with (the audit pool). */
export interface DataItemMatch {
  packet: string;
  label: { id: string; subject_key: string; labels: string[]; concept: string; reviewed_by: string | null; evidence: DataItemLocation[] };
  scanner: { key: string; concept: string; evidence: DataItemLocation[] };
}

export interface DataItemMismatchAudit {
  seed: number;
  pool: number;
  sampled: number;
  wrong: number;
  results: Record<string, { result: "ok" | "wrong"; note: string; label_change?: string }>;
}

export interface DataItemMismatchFile {
  schema: typeof DATA_ITEM_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "scorecard";
  set: "benchmark" | "components-dev";
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  /** Data-items layer totals of the run, so the file can be checked against the scorecard. */
  totals: { gold: number; matched: number; predicted: number; predicted_matched: number; unread_gold: number };
  read?: Record<string, unknown>;
  mismatches: DataItemMismatch[];
  matched: DataItemMatch[];
  audit?: DataItemMismatchAudit;
  decisions?: Record<string, unknown>;
}

/** A finding can hold hundreds of lines; a file keeps the first few and the total. */
export const MAX_LISTED_LOCATIONS = 12;

function toLocation(location: EvidenceLocation): DataItemLocation {
  return { file_path: location.file_path, start_line: location.start_line, end_line: location.end_line };
}

function linesOverlap(a: EvidenceLocation, b: EvidenceLocation): boolean {
  return normalizeEvalPath(a.file_path) === normalizeEvalPath(b.file_path) && a.start_line <= b.end_line && b.start_line <= a.end_line;
}

function sameFile(a: EvidenceLocation, b: EvidenceLocation): boolean {
  return normalizeEvalPath(a.file_path) === normalizeEvalPath(b.file_path);
}

function inScope(location: EvidenceLocation, scopeFiles: Set<string>): boolean {
  return isEvalPathContractValid(location.file_path) && scopeFiles.has(normalizeEvalPath(location.file_path));
}

/** Mismatches of the data-items layer for the packets of one run, in packet order. */
export function buildDataItemMismatches(
  results: BenchmarkRepoResult[],
  benchmarkRoot?: string,
): { mismatches: DataItemMismatch[]; matched: DataItemMatch[]; totals: DataItemMismatchFile["totals"] } {
  const mismatches: DataItemMismatch[] = [];
  const matched: DataItemMatch[] = [];
  const totals = { gold: 0, matched: 0, predicted: 0, predicted_matched: 0, unread_gold: 0 };

  for (const result of results) {
    const cases: EvalCase[] = result.evalCases.filter((evalCase) => evalCase.layer === "data-items");
    if (cases.length === 0) continue;
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
    const records = new Map<string, AnnotationRecord>(loadAnnotations(repoDir, "data_items").map((record) => [record.id, record]));
    const layerFindings: LayerFinding[] = result.scanResult.findings.filter(
      (finding) => finding.layer === undefined || finding.layer === "data-items",
    );

    evaluateCanonical(cases, [result.scanResult], (bucket) => {
      const metaById = new Map(bucket.expectationMeta.map((meta) => [meta.id, meta]));
      const findingIndex = new Map(bucket.findings.map((finding, index) => [finding.id, index]));
      const layerFindingOf = (finding: CanonicalScannerFinding & { id: string }): LayerFinding => layerFindings[findingIndex.get(finding.id)!];
      const goldById = new Map(bucket.expectations.map((gold) => [gold.id, gold]));
      const caseById = new Map(cases.map((evalCase) => [evalCase.id, evalCase]));
      const pairs = bucket.report.assignment.pairs;
      const matchedGold = new Set(pairs.map((pair) => pair.expectationId));
      const matchedFindings = new Set(pairs.map((pair) => pair.findingId));
      const evaluableGold = bucket.expectations.filter((gold) => {
        const meta = metaById.get(gold.id)!;
        return meta.isRecallEvaluable && !meta.unread;
      });
      totals.gold += evaluableGold.length;
      totals.matched += evaluableGold.filter((gold) => matchedGold.has(gold.id)).length;
      totals.unread_gold += bucket.expectations.filter((gold) => metaById.get(gold.id)!.isRecallEvaluable && metaById.get(gold.id)!.unread).length;

      const findingById = new Map(bucket.findings.map((finding) => [finding.id, finding]));
      const goldEvidence = (gold: CanonicalGoldExpectation) => gold.evidenceLocations.map(toLocation);
      const labelOf = (gold: CanonicalGoldExpectation & { id: string }) => records.get(gold.id);

      for (const pair of pairs) {
        const gold = goldById.get(pair.expectationId);
        const finding = findingById.get(pair.findingId);
        const record = records.get(pair.expectationId);
        if (!gold || !finding || !record || !metaById.get(gold.id)?.isRecallEvaluable) continue;
        const paired = finding.evidenceLocations.filter((location) => dataItemsEvidenceOverlaps(gold.evidenceLocations, [location]));
        matched.push({
          packet: result.repoKey,
          label: {
            id: gold.id,
            subject_key: record.subject.key,
            labels: record.expected.labels,
            concept: gold.classification.conceptLeaf,
            reviewed_by: record.provenance.reviewed_by ?? null,
            evidence: goldEvidence(gold),
          },
          scanner: {
            key: layerFindingOf(finding).key,
            concept: finding.classification.conceptLeaf,
            evidence: paired.slice(0, MAX_LISTED_LOCATIONS).map(toLocation),
          },
        });
      }

      // Misses.
      for (const gold of evaluableGold) {
        if (matchedGold.has(gold.id)) continue;
        const record = labelOf(gold);
        const evalCase = caseById.get(gold.id);
        if (!record || !evalCase) continue;
        const sameConcept = (finding: CanonicalScannerFinding) => finding.identity.identityKey === gold.identity.identityKey;
        const blocked = bucket.findings.some(
          (finding) => sameConcept(finding) && dataItemsEvidenceOverlaps(gold.evidenceLocations, finding.evidenceLocations),
        );
        const near: DataItemNear[] = [];
        for (const finding of bucket.findings) {
          const atLines = finding.evidenceLocations.filter((location) => gold.evidenceLocations.some((g) => linesOverlap(g, location)));
          const inFile = sameConcept(finding)
            ? finding.evidenceLocations.filter((location) => gold.evidenceLocations.some((g) => sameFile(g, location)))
            : [];
          if (atLines.length > 0) {
            near.push({ side: "scanner", reason: "same_location", key: finding.identity.identityKey, concept: finding.classification.conceptLeaf, evidence: atLines.slice(0, MAX_LISTED_LOCATIONS).map(toLocation) });
          } else if (inFile.length > 0) {
            near.push({ side: "scanner", reason: "same_concept_in_file", key: finding.identity.identityKey, concept: finding.classification.conceptLeaf, evidence: inFile.slice(0, MAX_LISTED_LOCATIONS).map(toLocation) });
          }
        }
        near.sort((a, b) => (a.reason === b.reason ? a.key.localeCompare(b.key) : a.reason === "same_location" ? -1 : 1));
        let cause: DataItemMismatchCause = "no_finding_at_location";
        if (blocked) cause = "ambiguous_assignment";
        else if (near.some((entry) => entry.reason === "same_location")) cause = "concept_differs";
        else if (near.some((entry) => entry.reason === "same_concept_in_file")) cause = "same_concept_elsewhere_in_file";
        mismatches.push({
          id: `${result.repoKey}/${gold.id}/miss`,
          packet: result.repoKey,
          kind: "miss",
          cause,
          identity_key: gold.identity.identityKey,
          label: {
            id: gold.id,
            subject_key: record.subject.key,
            subject_name: record.subject.name ?? null,
            labels: record.expected.labels,
            concept: gold.classification.conceptLeaf,
            review_state: record.provenance.review_state,
            reviewed_by: record.provenance.reviewed_by ?? null,
            rationale: record.rationale,
            evidence: goldEvidence(gold),
          },
          scanner: null,
          near,
          root_cause: null,
          note: "",
          action: null,
        });
      }

      // False positives: in-scope findings that matched no gold record.
      const scopeFiles = new Set(bucket.scopeFiles.filter(isEvalPathContractValid).map(normalizeEvalPath));
      const conceptScopeFiles = (finding: CanonicalScannerFinding) =>
        new Set(
          bucket.conceptScopes
            .filter((scope) => scope.subjectKeys.includes(finding.identity.identityKey))
            .flatMap((scope) => scope.files.map(normalizeEvalPath)),
        );
      for (const finding of bucket.findings) {
        if (finding.evidenceLocations.length === 0) continue;
        const findingScope = new Set([...scopeFiles, ...conceptScopeFiles(finding)]);
        const inScopeLocations = finding.evidenceLocations.filter((location) => inScope(location, findingScope));
        if (inScopeLocations.length === 0) continue;
        totals.predicted += 1;
        if (matchedFindings.has(finding.id)) {
          totals.predicted_matched += 1;
          continue;
        }
        const near: DataItemNear[] = [];
        let negativeHere = false;
        let otherConceptHere = false;
        let blocked = false;
        for (const gold of bucket.expectations) {
          const record = labelOf(gold);
          const status = record?.expected.status ?? "";
          const atLines = inScopeLocations.filter((location) => gold.evidenceLocations.some((g) => linesOverlap(g, location)));
          const sameConcept = gold.identity.identityKey === finding.identity.identityKey;
          if (atLines.length > 0) {
            if (sameConcept && gold.disposition === "accepted" && status === "positive") blocked = true;
            if (sameConcept && status === "negative") negativeHere = true;
            if (!sameConcept && gold.disposition === "accepted" && status === "positive") otherConceptHere = true;
            near.push({
              side: "label",
              reason: "same_location",
              key: gold.id,
              concept: gold.classification.conceptLeaf,
              review_state: record?.provenance.review_state,
              status,
              evidence: goldEvidence(gold),
            });
          } else if (sameConcept && gold.evidenceLocations.some((g) => inScopeLocations.some((location) => sameFile(g, location)))) {
            near.push({
              side: "label",
              reason: "same_concept_in_file",
              key: gold.id,
              concept: gold.classification.conceptLeaf,
              review_state: record?.provenance.review_state,
              status,
              evidence: goldEvidence(gold),
            });
          }
        }
        // Records the scorer does not load (rejected, proposed) still show what a reviewer decided at these lines.
        for (const record of records.values()) {
          if (goldById.has(record.id)) continue;
          const evidence = [record.evidence, ...(record.evidence_locations ?? [])];
          if (!evidence.some((g) => inScopeLocations.some((location) => linesOverlap(g, location)))) continue;
          if (record.expected.status === "negative" || record.provenance.review_state === "rejected") negativeHere = true;
          near.push({
            side: "label",
            reason: "same_location",
            key: record.id,
            concept: record.candidate?.kind === "data_item" ? record.candidate.proposed_concept_leaf : record.expected.labels[0] ?? record.subject.key,
            review_state: record.provenance.review_state,
            status: record.expected.status,
            evidence: evidence.map(toLocation),
          });
        }
        near.sort((a, b) => (a.reason === b.reason ? a.key.localeCompare(b.key) : a.reason === "same_location" ? -1 : 1));
        let cause: DataItemMismatchCause = "no_gold_at_location";
        if (blocked) cause = "ambiguous_assignment";
        else if (otherConceptHere) cause = "gold_concept_differs";
        else if (negativeHere) cause = "negative_gold_at_location";
        const layerFinding = layerFindingOf(finding);
        mismatches.push({
          id: `${result.repoKey}/${finding.identity.identityKey}/false_positive`,
          packet: result.repoKey,
          kind: "false_positive",
          cause,
          identity_key: finding.identity.identityKey,
          label: null,
          scanner: {
            key: layerFinding.key,
            labels: layerFinding.labels,
            concept: finding.classification.conceptLeaf,
            in_scope_evidence: inScopeLocations.slice(0, MAX_LISTED_LOCATIONS).map(toLocation),
            in_scope_total: inScopeLocations.length,
            evidence_total: finding.evidenceLocations.length,
          },
          near: near.slice(0, 8),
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

/** Problems in a (possibly filled-in) data-item mismatch file. */
export function validateDataItemMismatchFile(value: unknown): string[] {
  const problems: string[] = [];
  const file = value as Partial<DataItemMismatchFile>;
  if (!file || file.schema !== DATA_ITEM_MISMATCH_SCHEMA) return [`schema must be ${DATA_ITEM_MISMATCH_SCHEMA}`];
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !DATA_ITEM_ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !DATA_ITEM_ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
    if ((m.root_cause === "scanner_miss" || m.root_cause === "scanner_false_positive") && m.action === "label_fix") {
      problems.push(`${m.id}: ${m.root_cause} cannot take label_fix`);
    }
    if (m.wrong_category === "label" && m.root_cause !== "label_wrong") problems.push(`${m.id}: wrong_category label needs root_cause label_wrong`);
    if (m.wrong_category === "scanner" && m.root_cause !== "scanner_false_positive" && m.root_cause !== "scanner_miss") {
      problems.push(`${m.id}: wrong_category scanner needs a scanner root_cause`);
    }
  }
  return problems;
}

export function dataItemMismatchFileName(runRecordFile: string | null, fallbackName: string): string {
  return path.basename(runRecordFile ?? fallbackName).replace(/\.json$/i, DATA_ITEM_MISMATCH_SUFFIX);
}

export function writeDataItemMismatchFile(file: DataItemMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, dataItemMismatchFileName(runRecordFile, fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
