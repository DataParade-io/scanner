/**
 * Mismatch file of one scorecard run, components layer: every accepted gold component the scanner
 * did not match (miss) and every in-scope scanner component that matched no gold record (false
 * positive), with empty fields for the root-cause classification. Written by
 * `benchmark:scorecard:mismatches`, read by a person (or an agent) who opens the cited code in the
 * pinned clone and fills in `root_cause`, `note` and `action`. Files live in
 * `tests/benchmark/history/mismatches/`, named like the run record they belong to.
 *
 * The mismatches are computed from the scorer's own assignment (the same pairs, the same scope
 * rules), so the counts add up to the scorecard's: misses = gold - matched, false positives =
 * in-scope predictions - matched.
 */
import fs from "fs";
import path from "path";

import type { EvalCase, LayerFinding } from "../eval/types";
import { evaluateCanonical, type BucketObservation } from "../eval/canonical/evaluate-fixture";
import { evidenceLocationsOverlap } from "../../src/eval/canonical/identity";
import { isEvalPathContractValid, normalizeEvalPath } from "../../src/eval/path";
import type { CanonicalGoldExpectation, CanonicalScannerFinding } from "../../src/eval/canonical/types";
import { loadAnnotations } from "./manifest";
import type { AnnotationRecord } from "./schema";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";

export const COMPONENT_MISMATCH_SCHEMA = "component-mismatches/1";

export const COMPONENT_ROOT_CAUSES = [
  "scanner_miss",
  "scanner_false_positive",
  "label_wrong",
  "label_missing",
  "naming_mismatch",
  "scope_mismatch",
  "identity_model",
  "uncertain",
] as const;
export const COMPONENT_ACTIONS = ["scanner_fix", "label_fix", "scorer_fix", "none"] as const;
export type ComponentRootCause = (typeof COMPONENT_ROOT_CAUSES)[number];
export type ComponentMismatchAction = (typeof COMPONENT_ACTIONS)[number];

/**
 * Mechanical cause, from comparing the pair at the same evidence location. Not a root cause: a person
 * decides that after reading the code.
 *
 * Misses: `no_finding_at_location` (nothing the scanner reported overlaps the gold evidence),
 * `subtype_differs` and `type_differs` (a scanner component overlaps, with another subtype or type),
 * `vendor_differs` (same type and subtype, other vendor), `ambiguous_assignment` (a matching pair
 * existed and the one-to-one rule dropped it).
 * False positives: `no_gold_at_location`, `gold_differs` (a gold record overlaps, with another
 * identity), `gold_already_matched` (the overlapping gold record matched another finding),
 * `ambiguous_assignment`.
 */
export type ComponentMismatchCause =
  | "no_finding_at_location"
  | "subtype_differs"
  | "type_differs"
  | "vendor_differs"
  | "ambiguous_assignment"
  | "no_gold_at_location"
  | "gold_differs"
  | "gold_already_matched";

export interface ComponentLocation {
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface ComponentIdentityView {
  /** Layer key as the label or the scanner states it, for example `third_party:stripe` or `asset:database`. */
  key: string;
  type: string;
  subtype: string;
  /** Vendor the pair is compared on (third parties), or null. */
  vendor: string | null;
}

export interface ComponentMismatch {
  /** `<packet>/<gold id>/miss`, or `<packet>/<scanner key>#<file>:<line>/false_positive` (first location; `~2` for a second finding that starts at the same line). Unique within the file. */
  id: string;
  packet: string;
  kind: "miss" | "false_positive";
  cause: ComponentMismatchCause;
  /** Identity key the scorer uses: `<type>:<subtype>`. */
  identity_key: string;
  /** Misses: the gold record. */
  label: null | {
    id: string;
    subject_key: string;
    subject_name: string | null;
    labels: string[];
    identity: ComponentIdentityView;
    review_state: string;
    review_method: string | null;
    prior_reviewed_by: string | null;
    rationale: string;
    evidence: ComponentLocation;
  };
  /** False positives: the scanner component. */
  scanner: null | {
    key: string;
    labels: string[];
    identity: ComponentIdentityView;
    evidence: ComponentLocation[];
    evidence_total: number;
  };
  /** The other side at the same location or the same key, so the reader sees what the pair looked like. */
  near: Array<{
    side: "scanner" | "label";
    reason: "same_location" | "same_key_elsewhere";
    key: string;
    labels: string[];
    identity: ComponentIdentityView;
    evidence: ComponentLocation[];
    /** Locations the record has in all; `evidence` lists the first few. */
    evidence_total: number;
  }>;
  /** Classification, empty until someone has read the code. */
  root_cause: ComponentRootCause | null;
  note: string;
  action: ComponentMismatchAction | null;
  /** Optional, scanner side only: the kind of scanner change that would fix it. */
  fix?: string;
  /** Optional: the label edit made for this mismatch. */
  label_change?: string;
  /** How the classification was reached: `read` (someone opened the code for this one) or `rule` (a mechanical rule applied to a group, with a sample read to check it). Absent when unclassified. */
  basis?: "read" | "rule";
}

/** A gold record the scanner matched, with the scanner component it was paired with (the audit pool). */
export interface ComponentMatch {
  packet: string;
  label: {
    id: string;
    subject_key: string;
    labels: string[];
    identity: ComponentIdentityView;
    review_method: string | null;
    evidence: ComponentLocation;
  };
  scanner: { key: string; labels: string[]; identity: ComponentIdentityView; evidence: ComponentLocation[]; evidence_total: number };
}

export interface ComponentMismatchAudit {
  seed: number;
  pool: number;
  sampled: number;
  wrong: number;
  results: Record<string, { result: "ok" | "wrong"; note: string; label_change?: string }>;
}

export interface ComponentMismatchFile {
  schema: typeof COMPONENT_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "scorecard";
  set: "benchmark" | "components-dev";
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  /** Components layer totals of the run, so the file can be checked against the scorecard. */
  totals: { gold: number; matched: number; predicted: number; predicted_matched: number; unread_gold: number };
  /** Filled in by the root-cause pass: how the mismatches were read, the sampling and the counts. */
  read?: Record<string, unknown>;
  mismatches: ComponentMismatch[];
  /** Every matched gold record with its scanner pair, in packet order. The pool for the audit of matched records. */
  matched: ComponentMatch[];
  audit?: ComponentMismatchAudit;
}

function identityView(key: string, record: CanonicalGoldExpectation | CanonicalScannerFinding): ComponentIdentityView {
  return {
    key,
    type: record.classification.componentType ?? "",
    subtype: record.classification.componentSubtype ?? "",
    vendor: record.optionalAssertion?.vendor ?? null,
  };
}

/** Merged scanner components carry hundreds of locations; a file keeps the first few and the total. */
export const MAX_LISTED_LOCATIONS = 8;

function locations(
  record: CanonicalGoldExpectation | CanonicalScannerFinding,
  anchor?: Array<Pick<ComponentLocation, "file_path" | "start_line" | "end_line">>,
): ComponentLocation[] {
  const all = record.evidenceLocations.map(({ file_path, start_line, end_line }) => ({ file_path, start_line, end_line }));
  // Locations that overlap the other side first, so the reader sees why two records were set side by side.
  const overlapping = anchor ? all.filter((location) => evidenceLocationsOverlap([location], anchor as never)) : [];
  const rest = all.filter((location) => !overlapping.includes(location));
  return [...overlapping, ...rest].slice(0, MAX_LISTED_LOCATIONS);
}

function sameIdentity(a: CanonicalGoldExpectation | CanonicalScannerFinding, b: CanonicalGoldExpectation | CanonicalScannerFinding): boolean {
  return (
    a.classification.componentType === b.classification.componentType &&
    a.classification.componentSubtype === b.classification.componentSubtype &&
    (a.optionalAssertion?.vendor ?? null) === (b.optionalAssertion?.vendor ?? null)
  );
}

function findingInScope(finding: CanonicalScannerFinding, scopeFiles: Set<string>, conceptScopes: BucketObservation["conceptScopes"]): boolean {
  if (finding.evidenceLocations.length === 0) return false;
  const inFiles = (files: Iterable<string>) => {
    const set = files instanceof Set ? files : new Set(files);
    return finding.evidenceLocations.some((loc) => isEvalPathContractValid(loc.file_path) && set.has(normalizeEvalPath(loc.file_path)));
  };
  if (scopeFiles.size > 0 && inFiles(scopeFiles)) return true;
  return conceptScopes.some(
    (scope) => scope.subjectKeys.includes(finding.identity.identityKey) && inFiles(scope.files.map(normalizeEvalPath)),
  );
}

function missCause(
  gold: CanonicalGoldExpectation,
  findings: Array<CanonicalScannerFinding & { id: string }>,
  blocked: boolean,
): ComponentMismatchCause {
  if (blocked) return "ambiguous_assignment";
  const overlapping = findings.filter((f) => evidenceLocationsOverlap(gold.evidenceLocations, f.evidenceLocations));
  if (overlapping.length === 0) return "no_finding_at_location";
  const sameType = overlapping.filter((f) => f.classification.componentType === gold.classification.componentType);
  if (sameType.length === 0) return "type_differs";
  const sameSubtype = sameType.filter((f) => f.classification.componentSubtype === gold.classification.componentSubtype);
  if (sameSubtype.length === 0) return "subtype_differs";
  return "vendor_differs";
}

/** Mismatches of the components layer for the packets of one run, in packet order. */
export function buildComponentMismatches(
  results: BenchmarkRepoResult[],
  benchmarkRoot?: string,
): { mismatches: ComponentMismatch[]; matched: ComponentMatch[]; totals: ComponentMismatchFile["totals"] } {
  const mismatches: ComponentMismatch[] = [];
  const matched: ComponentMatch[] = [];
  const totals = { gold: 0, matched: 0, predicted: 0, predicted_matched: 0, unread_gold: 0 };

  for (const result of results) {
    const cases: EvalCase[] = result.evalCases.filter((evalCase) => evalCase.layer === "components");
    if (cases.length === 0) continue;
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
    const records = new Map<string, AnnotationRecord>(loadAnnotations(repoDir, "components").map((record) => [record.id, record]));
    const layerFindings: LayerFinding[] = result.scanResult.findings.filter(
      (finding) => finding.layer === undefined || finding.layer === "components",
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

      const candidatePair = (gold: CanonicalGoldExpectation, finding: CanonicalScannerFinding) =>
        gold.classification.componentType === finding.classification.componentType &&
        gold.classification.componentSubtype === finding.classification.componentSubtype &&
        (gold.optionalAssertion?.vendor === undefined || gold.optionalAssertion.vendor === finding.optionalAssertion?.vendor) &&
        evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations);

      const findingById = new Map(bucket.findings.map((finding) => [finding.id, finding]));
      for (const pair of pairs) {
        const gold = goldById.get(pair.expectationId);
        const finding = findingById.get(pair.findingId);
        const record = records.get(pair.expectationId);
        const evalCase = caseById.get(pair.expectationId);
        if (!gold || !finding || !record || !evalCase || !metaById.get(gold.id)?.isRecallEvaluable) continue;
        const layerFinding = layerFindingOf(finding);
        matched.push({
          packet: result.repoKey,
          label: {
            id: gold.id,
            subject_key: record.subject.key,
            labels: record.expected.labels,
            identity: identityView(record.subject.key, gold),
            review_method: record.provenance.review_method ?? null,
            evidence: { file_path: evalCase.evidence.file_path, start_line: evalCase.evidence.start_line, end_line: evalCase.evidence.end_line },
          },
          scanner: {
            key: layerFinding.key,
            labels: layerFinding.labels,
            identity: identityView(layerFinding.key, finding),
            evidence: locations(finding, gold.evidenceLocations),
            evidence_total: finding.evidenceLocations.length,
          },
        });
      }

      // Misses.
      for (const gold of evaluableGold) {
        if (matchedGold.has(gold.id)) continue;
        const record = records.get(gold.id);
        const evalCase = caseById.get(gold.id);
        if (!record || !evalCase) continue;
        const blocked = bucket.findings.some((finding) => candidatePair(gold, finding));
        const near: ComponentMismatch["near"] = [];
        for (const finding of bucket.findings) {
          const same = evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations);
          const sameKey =
            !same &&
            finding.classification.componentType === gold.classification.componentType &&
            finding.classification.componentSubtype === gold.classification.componentSubtype &&
            (gold.optionalAssertion?.vendor === undefined || gold.optionalAssertion.vendor === finding.optionalAssertion?.vendor);
          if (!same && !sameKey) continue;
          const layerFinding = layerFindingOf(finding);
          near.push({
            side: "scanner",
            reason: same ? "same_location" : "same_key_elsewhere",
            key: layerFinding.key,
            labels: layerFinding.labels,
            identity: identityView(layerFinding.key, finding),
            evidence: locations(finding, gold.evidenceLocations),
            evidence_total: finding.evidenceLocations.length,
          });
        }
        near.sort((a, b) => (a.reason === b.reason ? 0 : a.reason === "same_location" ? -1 : 1));
        mismatches.push({
          id: `${result.repoKey}/${gold.id}/miss`,
          packet: result.repoKey,
          kind: "miss",
          cause: missCause(gold, bucket.findings, blocked),
          identity_key: `${gold.classification.componentType}:${gold.classification.componentSubtype}`,
          label: {
            id: gold.id,
            subject_key: record.subject.key,
            subject_name: record.subject.name ?? null,
            labels: record.expected.labels,
            identity: identityView(record.subject.key, gold),
            review_state: record.provenance.review_state,
            review_method: record.provenance.review_method ?? null,
            prior_reviewed_by: record.provenance.prior_reviewed_by ?? null,
            rationale: record.rationale,
            evidence: { file_path: evalCase.evidence.file_path, start_line: evalCase.evidence.start_line, end_line: evalCase.evidence.end_line },
          },
          scanner: null,
          near: near.slice(0, 6),
          root_cause: null,
          note: "",
          action: null,
        });
      }

      // False positives: in-scope findings that matched no gold record.
      const scopeFiles = new Set(bucket.scopeFiles.filter(isEvalPathContractValid).map(normalizeEvalPath));
      for (const finding of bucket.findings) {
        if (!findingInScope(finding, scopeFiles, bucket.conceptScopes)) continue;
        totals.predicted += 1;
        if (matchedFindings.has(finding.id)) {
          totals.predicted_matched += 1;
          continue;
        }
        const layerFinding = layerFindingOf(finding);
        const overlappingGold = bucket.expectations.filter(
          (gold) => gold.disposition === "accepted" && evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations),
        );
        let cause: ComponentMismatchCause = "no_gold_at_location";
        if (bucket.expectations.some((gold) => evaluableGold.includes(gold) && candidatePair(gold, finding))) {
          cause = overlappingGold.some((gold) => candidatePair(gold, finding) && matchedGold.has(gold.id)) && !overlappingGold.some((gold) => candidatePair(gold, finding) && !matchedGold.has(gold.id))
            ? "gold_already_matched"
            : "ambiguous_assignment";
        } else if (overlappingGold.length > 0) {
          cause = "gold_differs";
        }
        const near: ComponentMismatch["near"] = [];
        for (const gold of bucket.expectations) {
          if (gold.disposition !== "accepted") continue;
          const same = evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations);
          const sameKey =
            !same &&
            gold.classification.componentType === finding.classification.componentType &&
            gold.classification.componentSubtype === finding.classification.componentSubtype &&
            (gold.optionalAssertion?.vendor === undefined || gold.optionalAssertion.vendor === finding.optionalAssertion?.vendor) &&
            gold.evidenceLocations.some((loc) => finding.evidenceLocations.some((other) => normalizeEvalPath(loc.file_path) === normalizeEvalPath(other.file_path)));
          if (!same && !sameKey) continue;
          const record = records.get(gold.id);
          near.push({
            side: "label",
            reason: same ? "same_location" : "same_key_elsewhere",
            key: record?.subject.key ?? gold.id,
            labels: record?.expected.labels ?? [],
            identity: identityView(record?.subject.key ?? gold.id, gold),
            evidence: locations(gold, finding.evidenceLocations),
            evidence_total: gold.evidenceLocations.length,
          });
        }
        near.sort((a, b) => (a.reason === b.reason ? 0 : a.reason === "same_location" ? -1 : 1));
        const first = finding.evidenceLocations[0];
        mismatches.push({
          id: `${result.repoKey}/${layerFinding.key}#${first.file_path}:${first.start_line}/false_positive`,
          packet: result.repoKey,
          kind: "false_positive",
          cause,
          identity_key: `${finding.classification.componentType}:${finding.classification.componentSubtype}`,
          label: null,
          scanner: {
            key: layerFinding.key,
            labels: layerFinding.labels,
            identity: identityView(layerFinding.key, finding),
            evidence: locations(finding),
            evidence_total: finding.evidenceLocations.length,
          },
          near: near.slice(0, 6),
          root_cause: null,
          note: "",
          action: null,
        });
      }
    });
  }

  // Two findings of one key at one first location would share an id; keep ids unique.
  const seen = new Map<string, number>();
  for (const mismatch of mismatches) {
    const count = (seen.get(mismatch.id) ?? 0) + 1;
    seen.set(mismatch.id, count);
    if (count > 1) mismatch.id = `${mismatch.id}~${count}`;
  }
  return { mismatches, matched, totals };
}

/** Problems in a (possibly filled-in) component mismatch file. */
export function validateComponentMismatchFile(value: unknown): string[] {
  const problems: string[] = [];
  const file = value as Partial<ComponentMismatchFile>;
  if (!file || file.schema !== COMPONENT_MISMATCH_SCHEMA) return [`schema must be ${COMPONENT_MISMATCH_SCHEMA}`];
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

export function writeComponentMismatchFile(file: ComponentMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
