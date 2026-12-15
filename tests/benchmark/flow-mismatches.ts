/**
 * Mismatch file of one scorecard run, data-flows layer: every accepted gold flow the scanner did not
 * match (miss) and every in-scope scanner flow that matched no gold flow (false positive), with empty
 * fields for the root-cause classification. Written by `benchmark:scorecard:mismatches` (and
 * `--flow-mismatches`, as in `benchmark:scorecard:data-flows-dev:mismatches`) in
 * `tests/benchmark/history/mismatches/data-flows/`, named like the run record.
 *
 * The lists come from the scorer's own assignment and scope rules, so the counts add up to the
 * scorecard's data-flows layer: misses = gold - matched, false positives = in-scope predictions -
 * matched.
 */
import fs from "fs";
import path from "path";

import type { EvalCase, FlowFindingDisplay, LayerFinding } from "../eval/types";
import { evaluateCanonical, type BucketObservation } from "../eval/canonical/evaluate-fixture";
import { evidenceLocationsOverlap } from "../../src/eval/canonical/identity";
import { attributeGraphMatch } from "../../src/eval/canonical/graph/attribution";
import type { GraphMatchStage, TypedComponentEndpoint } from "../../src/eval/canonical/graph/types";
import { isEvalPathContractValid, normalizeEvalPath } from "../../src/eval/path";
import type { CanonicalGoldExpectation, CanonicalScannerFinding } from "../../src/eval/canonical/types";
import { COMPONENT_ACTIONS, COMPONENT_ROOT_CAUSES, MAX_LISTED_LOCATIONS } from "./component-mismatches";
import { loadAnnotations } from "./manifest";
import type { AnnotationRecord } from "./schema";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";

export const FLOW_MISMATCH_SCHEMA = "flow-mismatches/2";
export const FLOW_ROOT_CAUSES = COMPONENT_ROOT_CAUSES;
export const FLOW_ACTIONS = COMPONENT_ACTIONS;
export type FlowRootCause = (typeof FLOW_ROOT_CAUSES)[number];
export type FlowMismatchAction = (typeof FLOW_ACTIONS)[number];

/**
 * Mechanical cause, from comparing the gold flow with the scanner flows at the same evidence location.
 * It says which stage of the strict match failed for the closest pair; it is not the root cause.
 *
 * Misses: `no_finding_at_location` (no scanner flow overlaps the gold evidence), `identity_differs`
 * (a scanner flow overlaps with another `flow:<type>:<subtype>-><type>:<subtype>` key),
 * `endpoint_differs` (same key, the endpoint keys, subtypes or vendors differ), `flow_type_differs`
 * (same endpoints, other flow type), `data_categories_differ`, `ambiguous_assignment` (a strict match
 * existed and the one-to-one rule dropped it).
 * False positives: `no_gold_at_location`, `unscored_gold_at_location` (only a gold record that is not
 * accepted, or has no canonical endpoints, overlaps), `gold_differs` (an accepted gold flow overlaps
 * with another identity), `gold_already_matched`, `ambiguous_assignment`.
 */
export type FlowMismatchCause =
  | "no_finding_at_location"
  | "identity_differs"
  | "endpoint_differs"
  | "flow_type_differs"
  | "data_categories_differ"
  | "ambiguous_assignment"
  | "no_gold_at_location"
  | "unscored_gold_at_location"
  | "gold_differs"
  | "gold_already_matched";

export interface FlowLocation {
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface FlowEndpointView {
  type: string;
  endpoint_key: string;
  subtype: string | null;
  vendor: string | null;
  /** Scanner side only: the name of the scanner component at this end. */
  component_name?: string;
}

export interface FlowView {
  identity_key: string;
  flow_type: string;
  source: FlowEndpointView | null;
  target: FlowEndpointView | null;
  data_categories: string[];
}

export interface FlowNear {
  side: "scanner" | "label";
  reason: "same_location" | "same_key_elsewhere";
  /** Gold id (label side) or scanner key (scanner side). */
  ref: string;
  view: FlowView;
  /** Strict-match stages that fail for this pair. Empty for a pair that matches. */
  failed_stages: GraphMatchStage[];
  relationship?: string;
  evidence: FlowLocation[];
  evidence_total: number;
  /** Label side: review state, so unscored records can be told apart. */
  review_state?: string;
}

export interface FlowMismatch {
  /** `<packet>/<gold id>/miss`, or `<packet>/<scanner key>#<file>:<line>/false_positive` (`~2` for a second one). */
  id: string;
  packet: string;
  kind: "miss" | "false_positive";
  cause: FlowMismatchCause;
  identity_key: string;
  label: null | {
    id: string;
    subject_key: string;
    subject_name: string | null;
    labels: string[];
    view: FlowView;
    disposition_candidate: string | null;
    source_entity_id: string | null;
    target_entity_id: string | null;
    /** Both ends are the same gold component entity. */
    self_loop: boolean;
    review_state: string;
    reviewed_by: string | null;
    review_method: string | null;
    rationale: string;
    evidence: FlowLocation;
  };
  scanner: null | {
    key: string;
    view: FlowView;
    relationship?: string;
    rules?: string[];
    evidence: FlowLocation[];
    evidence_total: number;
  };
  near: FlowNear[];
  root_cause: FlowRootCause | null;
  note: string;
  action: FlowMismatchAction | null;
  fix?: string;
  label_change?: string;
  basis?: "read" | "rule";
}

export interface FlowMatch {
  packet: string;
  label: { id: string; subject_key: string; view: FlowView; disposition_candidate: string | null; evidence: FlowLocation };
  scanner: { key: string; view: FlowView; relationship?: string; evidence: FlowLocation[]; evidence_total: number };
}

export interface FlowMismatchTotals {
  gold: number;
  matched: number;
  predicted: number;
  predicted_matched: number;
  unread_gold: number;
  /**
   * Sum over packets of min(gold flows, in-scope predictions): the most predictions that can match,
   * because a gold flow pairs with one prediction. Over `predicted` it is the precision cap.
   */
  precision_cap_matches: number;
}

/**
 * The highest precision a scanner could reach with today's number of predictions: the layer scope
 * counts every flow in a scope file, and the gold has far fewer flows than those files hold.
 */
export function flowPrecisionCap(totals: Pick<FlowMismatchTotals, "predicted" | "precision_cap_matches">): number | null {
  return totals.predicted === 0 ? null : totals.precision_cap_matches / totals.predicted;
}

export interface FlowMismatchFile {
  schema: typeof FLOW_MISMATCH_SCHEMA;
  run_record: string | null;
  eval: "scorecard";
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: string[];
  /** Data-flows layer totals of the run, so the file can be checked against the scorecard. */
  totals: FlowMismatchTotals;
  read?: Record<string, unknown>;
  mismatches: FlowMismatch[];
  matched: FlowMatch[];
  audit?: Record<string, unknown>;
}

function endpointView(endpoint: TypedComponentEndpoint | undefined, display?: FlowFindingDisplay["source"]): FlowEndpointView | null {
  if (!endpoint) return null;
  return {
    type: endpoint.componentType,
    endpoint_key: endpoint.endpointKey,
    subtype: endpoint.componentSubtype ?? null,
    vendor: endpoint.optionalAssertion?.vendor ?? null,
    ...(display ? { component_name: display.name } : {}),
  };
}

function flowView(record: CanonicalGoldExpectation | CanonicalScannerFinding, display?: FlowFindingDisplay): FlowView {
  return {
    identity_key: record.identity.identityKey,
    flow_type: record.classification.conceptLeaf,
    source: endpointView(record.flowEndpoints?.source, display?.source),
    target: endpointView(record.flowEndpoints?.target, display?.target),
    data_categories: [...(record.flowAssertion?.dataCategories ?? [])],
  };
}

function locations(
  record: CanonicalGoldExpectation | CanonicalScannerFinding,
  anchor?: CanonicalGoldExpectation["evidenceLocations"],
): FlowLocation[] {
  const all = record.evidenceLocations.map(({ file_path, start_line, end_line }) => ({ file_path, start_line, end_line }));
  const overlapping = anchor ? all.filter((location) => evidenceLocationsOverlap([location], anchor)) : [];
  const rest = all.filter((location) => !overlapping.includes(location));
  return [...overlapping, ...rest].slice(0, MAX_LISTED_LOCATIONS);
}

function findingInScope(finding: CanonicalScannerFinding, scopeFiles: Set<string>, conceptScopes: BucketObservation["conceptScopes"]): boolean {
  if (finding.evidenceLocations.length === 0) return false;
  const inFiles = (files: Set<string>) =>
    finding.evidenceLocations.some((loc) => isEvalPathContractValid(loc.file_path) && files.has(normalizeEvalPath(loc.file_path)));
  if (scopeFiles.size > 0 && inFiles(scopeFiles)) return true;
  return conceptScopes.some(
    (scope) => scope.subjectKeys.includes(finding.identity.identityKey) && inFiles(new Set(scope.files.map(normalizeEvalPath))),
  );
}

const STAGE_ORDER: GraphMatchStage[] = [
  "topology_detection",
  "endpoint_resolution",
  "semantic_classification",
  "vendor_resolution",
  "data_categories",
];

/** Stages that fail for a pair, ignoring evidence: the pair was chosen because it overlaps. */
function failedStages(gold: CanonicalGoldExpectation, finding: CanonicalScannerFinding): GraphMatchStage[] {
  return attributeGraphMatch(gold, finding).failedStages;
}

function missCause(gold: CanonicalGoldExpectation, overlapping: CanonicalScannerFinding[], blocked: boolean): FlowMismatchCause {
  if (blocked) return "ambiguous_assignment";
  if (overlapping.length === 0) return "no_finding_at_location";
  const sameIdentity = overlapping.filter((finding) => finding.identity.identityKey === gold.identity.identityKey);
  if (sameIdentity.length === 0) return "identity_differs";
  const stages = sameIdentity.map((finding) => failedStages(gold, finding));
  if (stages.every((failed) => failed.includes("endpoint_resolution"))) return "endpoint_differs";
  const endpointsOk = stages.filter((failed) => !failed.includes("endpoint_resolution"));
  if (endpointsOk.every((failed) => failed.includes("semantic_classification"))) return "flow_type_differs";
  return "data_categories_differ";
}

function isSelfLoop(record: AnnotationRecord | undefined): boolean {
  const block = record?.flow_canonical;
  return Boolean(block && block.source_entity_id && block.source_entity_id === block.target_entity_id);
}

function sortNear(near: FlowNear[]): FlowNear[] {
  const rank = (entry: FlowNear) =>
    (entry.reason === "same_location" ? 0 : 10) +
    (entry.failed_stages.length === 0 ? 0 : STAGE_ORDER.indexOf(entry.failed_stages[0]!) + 1);
  return [...near].sort((a, b) => rank(a) - rank(b));
}

/** Mismatches of the data-flows layer for the packets of one run, in packet order. */
export function buildFlowMismatches(
  results: BenchmarkRepoResult[],
  benchmarkRoot?: string,
): { mismatches: FlowMismatch[]; matched: FlowMatch[]; totals: FlowMismatchFile["totals"] } {
  const mismatches: FlowMismatch[] = [];
  const matched: FlowMatch[] = [];
  const totals: FlowMismatchTotals = { gold: 0, matched: 0, predicted: 0, predicted_matched: 0, unread_gold: 0, precision_cap_matches: 0 };

  for (const result of results) {
    const cases: EvalCase[] = result.evalCases.filter((evalCase) => evalCase.layer === "data-flows");
    if (cases.length === 0) continue;
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
    const allRecords = loadAnnotations(repoDir, "data_flows");
    const records = new Map<string, AnnotationRecord>(allRecords.map((record) => [record.id, record]));
    const layerFindings: LayerFinding[] = result.scanResult.findings.filter(
      (finding) => finding.layer === undefined || finding.layer === "data-flows",
    );

    evaluateCanonical(cases, [result.scanResult], (bucket) => {
      const metaById = new Map(bucket.expectationMeta.map((meta) => [meta.id, meta]));
      const findingIndex = new Map(bucket.findings.map((finding, index) => [finding.id, index]));
      const layerFindingOf = (finding: CanonicalScannerFinding & { id: string }): LayerFinding => layerFindings[findingIndex.get(finding.id)!]!;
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

      const strict = (gold: CanonicalGoldExpectation, finding: CanonicalScannerFinding) => attributeGraphMatch(gold, finding).strictCorrect;
      const scannerSide = (finding: CanonicalScannerFinding & { id: string }) => {
        const layerFinding = layerFindingOf(finding);
        return {
          key: layerFinding.key,
          view: flowView(finding, layerFinding.flowDisplay),
          ...(layerFinding.flowDisplay?.relationship ? { relationship: layerFinding.flowDisplay.relationship } : {}),
          ...(layerFinding.flowDisplay?.rules ? { rules: layerFinding.flowDisplay.rules } : {}),
        };
      };
      const labelEvidence = (evalCase: EvalCase): FlowLocation => ({
        file_path: evalCase.evidence.file_path,
        start_line: evalCase.evidence.start_line,
        end_line: evalCase.evidence.end_line,
      });

      const findingById = new Map(bucket.findings.map((finding) => [finding.id, finding]));
      for (const pair of pairs) {
        const gold = goldById.get(pair.expectationId);
        const finding = findingById.get(pair.findingId);
        const record = records.get(pair.expectationId);
        const evalCase = caseById.get(pair.expectationId);
        if (!gold || !finding || !record || !evalCase || !metaById.get(gold.id)?.isRecallEvaluable) continue;
        const side = scannerSide(finding);
        matched.push({
          packet: result.repoKey,
          label: {
            id: gold.id,
            subject_key: record.subject.key,
            view: flowView(gold),
            disposition_candidate: record.flow_canonical?.disposition_candidate ?? null,
            evidence: labelEvidence(evalCase),
          },
          scanner: {
            key: side.key,
            view: side.view,
            ...(side.relationship ? { relationship: side.relationship } : {}),
            evidence: locations(finding, gold.evidenceLocations),
            evidence_total: finding.evidenceLocations.length,
          },
        });
      }

      for (const gold of evaluableGold) {
        if (matchedGold.has(gold.id)) continue;
        const record = records.get(gold.id);
        const evalCase = caseById.get(gold.id);
        if (!record || !evalCase) continue;
        const blocked = bucket.findings.some((finding) => strict(gold, finding));
        const overlapping = bucket.findings.filter((finding) => evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations));
        const near: FlowNear[] = [];
        for (const finding of bucket.findings) {
          const same = overlapping.includes(finding);
          const sameKey = !same && finding.identity.identityKey === gold.identity.identityKey;
          if (!same && !sameKey) continue;
          const side = scannerSide(finding);
          near.push({
            side: "scanner",
            reason: same ? "same_location" : "same_key_elsewhere",
            ref: side.key,
            view: side.view,
            failed_stages: failedStages(gold, finding),
            ...(side.relationship ? { relationship: side.relationship } : {}),
            evidence: locations(finding, gold.evidenceLocations),
            evidence_total: finding.evidenceLocations.length,
          });
        }
        mismatches.push({
          id: `${result.repoKey}/${gold.id}/miss`,
          packet: result.repoKey,
          kind: "miss",
          cause: missCause(gold, overlapping, blocked),
          identity_key: gold.identity.identityKey,
          label: {
            id: gold.id,
            subject_key: record.subject.key,
            subject_name: record.subject.name ?? null,
            labels: record.expected.labels,
            view: flowView(gold),
            disposition_candidate: record.flow_canonical?.disposition_candidate ?? null,
            source_entity_id: record.flow_canonical?.source_entity_id ?? null,
            target_entity_id: record.flow_canonical?.target_entity_id ?? null,
            self_loop: isSelfLoop(record),
            review_state: record.provenance.review_state,
            reviewed_by: record.provenance.reviewed_by ?? null,
            review_method: record.provenance.review_method ?? null,
            rationale: record.rationale,
            evidence: labelEvidence(evalCase),
          },
          scanner: null,
          near: sortNear(near).slice(0, 6),
          root_cause: null,
          note: "",
          action: null,
        });
      }

      const scopeFiles = new Set(bucket.scopeFiles.filter(isEvalPathContractValid).map(normalizeEvalPath));
      const unscoredRecords = allRecords.filter(
        (record) => !evaluableGold.some((gold) => gold.id === record.id) && record.expected.status !== "negative",
      );
      const inScope = bucket.findings.filter((finding) => findingInScope(finding, scopeFiles, bucket.conceptScopes));
      totals.precision_cap_matches += Math.min(evaluableGold.length, inScope.length);
      for (const finding of inScope) {
        totals.predicted += 1;
        if (matchedFindings.has(finding.id)) {
          totals.predicted_matched += 1;
          continue;
        }
        const overlappingGold = evaluableGold.filter((gold) => evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations));
        const strictGold = evaluableGold.filter((gold) => strict(gold, finding));
        const overlappingUnscored = unscoredRecords.filter((record) =>
          evidenceLocationsOverlap(record.evidence_locations ?? [record.evidence], finding.evidenceLocations),
        );
        let cause: FlowMismatchCause = "no_gold_at_location";
        if (strictGold.length > 0) {
          cause = strictGold.every((gold) => matchedGold.has(gold.id)) ? "gold_already_matched" : "ambiguous_assignment";
        } else if (overlappingGold.length > 0) {
          cause = "gold_differs";
        } else if (overlappingUnscored.length > 0) {
          cause = "unscored_gold_at_location";
        }
        const near: FlowNear[] = [];
        for (const gold of evaluableGold) {
          const same = overlappingGold.includes(gold);
          const sameKey =
            !same &&
            gold.identity.identityKey === finding.identity.identityKey &&
            gold.evidenceLocations.some((loc) =>
              finding.evidenceLocations.some((other) => normalizeEvalPath(loc.file_path) === normalizeEvalPath(other.file_path)),
            );
          if (!same && !sameKey) continue;
          near.push({
            side: "label",
            reason: same ? "same_location" : "same_key_elsewhere",
            ref: gold.id,
            view: flowView(gold),
            failed_stages: failedStages(gold, finding),
            evidence: locations(gold, finding.evidenceLocations),
            evidence_total: gold.evidenceLocations.length,
            review_state: records.get(gold.id)?.provenance.review_state,
          });
        }
        for (const record of overlappingUnscored) {
          near.push({
            side: "label",
            reason: "same_location",
            ref: record.id,
            view: {
              identity_key: record.flow_canonical?.identity_key ?? record.subject.key,
              flow_type: record.flow_canonical?.flow_type ?? "",
              source: null,
              target: null,
              data_categories: [...(record.flow_canonical?.data_categories ?? [])],
            },
            failed_stages: [],
            evidence: (record.evidence_locations ?? [record.evidence]).slice(0, MAX_LISTED_LOCATIONS).map(({ file_path, start_line, end_line }) => ({
              file_path,
              start_line,
              end_line,
            })),
            evidence_total: (record.evidence_locations ?? [record.evidence]).length,
            review_state: record.provenance.review_state,
          });
        }
        const side = scannerSide(finding);
        const first = finding.evidenceLocations[0]!;
        mismatches.push({
          id: `${result.repoKey}/${side.key}#${first.file_path}:${first.start_line}/false_positive`,
          packet: result.repoKey,
          kind: "false_positive",
          cause,
          identity_key: finding.identity.identityKey,
          label: null,
          scanner: {
            ...side,
            evidence: locations(finding),
            evidence_total: finding.evidenceLocations.length,
          },
          near: sortNear(near).slice(0, 6),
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

/** Problems in a (possibly filled-in) flow mismatch file. */
export function validateFlowMismatchFile(value: unknown): string[] {
  const problems: string[] = [];
  const file = value as Partial<FlowMismatchFile>;
  if (!file || file.schema !== FLOW_MISMATCH_SCHEMA) return [`schema must be ${FLOW_MISMATCH_SCHEMA}`];
  if (!Array.isArray(file.mismatches)) return ["mismatches must be a list"];
  const ids = new Set<string>();
  for (const m of file.mismatches) {
    if (ids.has(m.id)) problems.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (m.root_cause !== null && !FLOW_ROOT_CAUSES.includes(m.root_cause)) problems.push(`${m.id}: unknown root_cause ${m.root_cause}`);
    if (m.action !== null && !FLOW_ACTIONS.includes(m.action)) problems.push(`${m.id}: unknown action ${m.action}`);
    if ((m.root_cause === null) !== (m.action === null)) problems.push(`${m.id}: root_cause and action must be set together`);
    if (m.root_cause !== null && m.note.trim() === "") problems.push(`${m.id}: a classified mismatch needs a note`);
    if ((m.root_cause === "scanner_miss" || m.root_cause === "scanner_false_positive") && m.action === "label_fix") {
      problems.push(`${m.id}: ${m.root_cause} cannot take label_fix`);
    }
  }
  return problems;
}

export function flowMismatchDir(mismatchesDir: string): string {
  return path.join(mismatchesDir, "data-flows");
}

export function writeFlowMismatchFile(file: FlowMismatchFile, runRecordFile: string | null, fallbackName: string, mismatchesDir: string): string {
  const dir = flowMismatchDir(mismatchesDir);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
