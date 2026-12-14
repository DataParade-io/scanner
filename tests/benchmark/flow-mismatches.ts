/**
 * Mismatch file of one scorecard run, data-flows layer: every accepted gold flow the scanner did not
 * match (miss) and every scanner flow in a fully labelled file that matches no gold flow (false
 * positive), with empty fields for the root-cause classification. Written by
 * `benchmark:scorecard:data-flows-dev:mismatches` (`--flow-mismatches`), read by a person or an agent
 * who opens the cited code in the pinned clone and fills in `root_cause`, `note` and `action`.
 *
 * The lists come from the scorer itself: misses are the gold flows the one-to-one flow assignment left
 * unpaired, false positives are the findings in the layer scope that the graph precision counts as
 * unmatched. So misses = gold - matched and false positives = predicted - predicted_matched.
 */
import fs from "fs";
import path from "path";

import type { EvalCase, LayerFinding } from "../eval/types";
import { evaluateCanonical } from "../eval/canonical/evaluate-fixture";
import { evidenceLocationsOverlap } from "../../src/eval/canonical/identity";
import { attributeGraphMatch } from "../../src/eval/canonical/graph/attribution";
import { graphStrictCorrectness } from "../../src/eval/canonical/graph/match";
import { isEvalPathContractValid, normalizeEvalPath } from "../../src/eval/path";
import type { CanonicalGoldExpectation, CanonicalScannerFinding, EvidenceLocation } from "../../src/eval/canonical/types";
import { loadAnnotations } from "./manifest";
import type { AnnotationRecord } from "./schema";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";

export const FLOW_MISMATCH_SCHEMA = "flow-mismatches/1";

export const FLOW_ROOT_CAUSES = [
  "scanner_miss",
  "scanner_false_positive",
  "label_wrong",
  "label_missing",
  "naming_mismatch",
  "scope_mismatch",
  "identity_model",
  "uncertain",
] as const;
export const FLOW_ACTIONS = ["scanner_fix", "label_fix", "scorer_fix", "none"] as const;
export type FlowRootCause = (typeof FLOW_ROOT_CAUSES)[number];
export type FlowMismatchAction = (typeof FLOW_ACTIONS)[number];

/**
 * Mechanical cause, from the scorer's match stages on the flows that overlap the evidence. Not a root
 * cause: a person decides that after reading the code.
 *
 * Misses: `no_flow_at_location` (no scanner flow overlaps the gold evidence), `identity_differs` (a flow
 * overlaps with another `flow:<type>:<subtype>-><type>:<subtype>` key), `endpoints_differ` (same key,
 * another endpoint key or subtype), `flow_type_differs`, `vendor_differs`, `categories_missing` (the
 * flow lacks a gold data category), `ambiguous_assignment` (a matching flow existed and the one-to-one
 * rule dropped it). False positives: `no_gold_at_location`, `gold_differs` (a gold flow overlaps and
 * does not match).
 */
export type FlowMismatchCause =
  | "no_flow_at_location"
  | "identity_differs"
  | "endpoints_differ"
  | "flow_type_differs"
  | "vendor_differs"
  | "categories_missing"
  | "ambiguous_assignment"
  | "no_gold_at_location"
  | "gold_differs";

export interface FlowLocation {
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface FlowView {
  identity_key: string;
  flow_type: string;
  source: string | null;
  target: string | null;
  vendor: string | null;
  categories: string[];
  evidence: FlowLocation[];
  evidence_total: number;
}

export interface FlowMismatch {
  /** `<packet>/<gold id>/miss`, or `<packet>/<identity key>#<file>:<line>/false_positive` (`~2` for a repeat). */
  id: string;
  packet: string;
  kind: "miss" | "false_positive";
  cause: FlowMismatchCause;
  /** Misses: the gold flow. */
  label: null | (FlowView & { id: string; subject_name: string | null; rationale: string; review_method: string | null });
  /** False positives: the scanner flow. */
  scanner: null | (FlowView & { key: string });
  /** The other side at the same location, so the reader sees what the pair looked like. */
  near: Array<FlowView & { side: "scanner" | "label"; failed_stages: string[] }>;
  root_cause: FlowRootCause | null;
  note: string;
  action: FlowMismatchAction | null;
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
  totals: { gold: number; matched: number; predicted: number; predicted_matched: number; unread_gold: number };
  mismatches: FlowMismatch[];
  matched: Array<{ packet: string; gold_id: string; identity_key: string; scanner_key: string }>;
}

const MAX_LOCATIONS = 5;

function endpointText(endpoint: { componentType: string; endpointKey: string; componentSubtype?: string } | undefined): string | null {
  if (!endpoint) return null;
  const subtype = endpoint.componentSubtype && endpoint.componentSubtype !== endpoint.endpointKey ? ` (${endpoint.componentSubtype})` : "";
  return `${endpoint.componentType}:${endpoint.endpointKey}${subtype}`;
}

function locations(record: { evidenceLocations: EvidenceLocation[] }, near?: EvidenceLocation[]): FlowLocation[] {
  const all = record.evidenceLocations.map((loc) => ({ file_path: normalizeEvalPath(loc.file_path), start_line: loc.start_line, end_line: loc.end_line }));
  if (!near) return all.slice(0, MAX_LOCATIONS);
  const overlapping = all.filter((loc) => evidenceLocationsOverlap([loc], near));
  return [...overlapping, ...all.filter((loc) => !overlapping.includes(loc))].slice(0, MAX_LOCATIONS);
}

function view(record: CanonicalGoldExpectation | CanonicalScannerFinding, near?: EvidenceLocation[]): FlowView {
  return {
    identity_key: record.identity.identityKey,
    flow_type: record.classification.conceptLeaf,
    source: endpointText(record.flowEndpoints?.source),
    target: endpointText(record.flowEndpoints?.target),
    vendor: record.optionalAssertion?.vendor ?? null,
    categories: [...(record.flowAssertion?.dataCategories ?? [])],
    evidence: locations(record, near),
    evidence_total: record.evidenceLocations.length,
  };
}

const STAGE_CAUSE: Record<string, FlowMismatchCause> = {
  endpoint_resolution: "endpoints_differ",
  semantic_classification: "flow_type_differs",
  vendor_resolution: "vendor_differs",
  data_categories: "categories_missing",
};

function missCause(gold: CanonicalGoldExpectation, overlapping: CanonicalScannerFinding[]): FlowMismatchCause {
  if (overlapping.length === 0) return "no_flow_at_location";
  const attributions = overlapping.map((finding) => attributeGraphMatch(gold, finding));
  if (attributions.some((a) => a.strictCorrect)) return "ambiguous_assignment";
  const sameKey = attributions.filter((a) => a.topologyDetected);
  if (sameKey.length === 0) return "identity_differs";
  const best = [...sameKey].sort((a, b) => a.failedStages.length - b.failedStages.length)[0]!;
  return STAGE_CAUSE[best.failedStages.find((stage) => stage !== "topology_detection") ?? ""] ?? "endpoints_differ";
}

function inScope(finding: CanonicalScannerFinding, scopeFiles: Set<string>): boolean {
  return finding.evidenceLocations.some((loc) => scopeFiles.has(normalizeEvalPath(loc.file_path)));
}

export function buildFlowMismatches(
  results: BenchmarkRepoResult[],
  benchmarkRoot?: string,
): Pick<FlowMismatchFile, "mismatches" | "matched" | "totals"> {
  const mismatches: FlowMismatch[] = [];
  const matched: FlowMismatchFile["matched"] = [];
  const totals = { gold: 0, matched: 0, predicted: 0, predicted_matched: 0, unread_gold: 0 };

  for (const result of results) {
    const cases: EvalCase[] = result.evalCases.filter((evalCase) => evalCase.layer === "data-flows");
    if (cases.length === 0) continue;
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
    const records = new Map<string, AnnotationRecord>(loadAnnotations(repoDir, "data_flows").map((record) => [record.id, record]));
    const layerFindings: LayerFinding[] = result.scanResult.findings.filter(
      (finding) => finding.layer === undefined || finding.layer === "data-flows",
    );

    evaluateCanonical(cases, [result.scanResult], (bucket) => {
      if (bucket.layer !== "data-flows") return;
      const metaById = new Map(bucket.expectationMeta.map((meta) => [meta.id, meta]));
      const findingIndex = new Map(bucket.findings.map((finding, index) => [finding.id, index]));
      const keyOf = (finding: CanonicalScannerFinding & { id: string }) => layerFindings[findingIndex.get(finding.id)!]?.key ?? finding.identity.identityKey;
      const pairs = bucket.report.assignment.pairs;
      const pairedGold = new Map(pairs.map((pair) => [pair.expectationId, pair.findingId]));
      const findingById = new Map(bucket.findings.map((finding) => [finding.id, finding]));
      const evaluable = bucket.expectations.filter((gold) => {
        const meta = metaById.get(gold.id)!;
        return meta.isPositive && meta.isRecallEvaluable && !meta.unread;
      });
      totals.unread_gold += bucket.expectations.filter((gold) => metaById.get(gold.id)!.isRecallEvaluable && metaById.get(gold.id)!.unread).length;
      totals.gold += evaluable.length;

      for (const gold of evaluable) {
        const findingId = pairedGold.get(gold.id);
        if (findingId !== undefined) {
          totals.matched += 1;
          const finding = findingById.get(findingId)!;
          matched.push({ packet: result.repoKey, gold_id: gold.id, identity_key: gold.identity.identityKey, scanner_key: keyOf(finding) });
          continue;
        }
        const overlapping = bucket.findings.filter((finding) => evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations));
        const record = records.get(gold.id);
        mismatches.push({
          id: `${result.repoKey}/${gold.id}/miss`,
          packet: result.repoKey,
          kind: "miss",
          cause: missCause(gold, overlapping),
          label: {
            ...view(gold),
            id: gold.id,
            subject_name: record?.subject.name ?? null,
            rationale: record?.rationale ?? "",
            review_method: record?.provenance.review_method ?? null,
          },
          scanner: null,
          near: overlapping.slice(0, 6).map((finding) => ({
            ...view(finding, gold.evidenceLocations),
            side: "scanner" as const,
            failed_stages: attributeGraphMatch(gold, finding).failedStages,
          })),
          root_cause: null,
          note: "",
          action: null,
        });
      }

      const positives = bucket.expectations.filter((gold) => gold.disposition === "accepted" && metaById.get(gold.id)!.isPositive);
      const scopeFiles = new Set(bucket.scopeFiles.filter(isEvalPathContractValid).map(normalizeEvalPath));
      for (const finding of bucket.findings) {
        if (finding.evidenceLocations.length === 0 || !inScope(finding, scopeFiles)) continue;
        totals.predicted += 1;
        if (positives.some((gold) => graphStrictCorrectness(gold, finding))) {
          totals.predicted_matched += 1;
          continue;
        }
        const overlapping = positives.filter((gold) => evidenceLocationsOverlap(gold.evidenceLocations, finding.evidenceLocations));
        const first = finding.evidenceLocations.find((loc) => scopeFiles.has(normalizeEvalPath(loc.file_path))) ?? finding.evidenceLocations[0]!;
        const key = keyOf(finding);
        mismatches.push({
          id: `${result.repoKey}/${key}#${normalizeEvalPath(first.file_path)}:${first.start_line}/false_positive`,
          packet: result.repoKey,
          kind: "false_positive",
          cause: overlapping.length > 0 ? "gold_differs" : "no_gold_at_location",
          label: null,
          scanner: { ...view(finding, [first]), key },
          near: overlapping.slice(0, 6).map((gold) => ({
            ...view(gold, finding.evidenceLocations),
            side: "label" as const,
            failed_stages: attributeGraphMatch(gold, finding).failedStages,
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
  }
  return problems;
}

export function writeFlowMismatchFile(file: FlowMismatchFile, runRecordFile: string | null, fallbackName: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(runRecordFile ?? fallbackName));
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
