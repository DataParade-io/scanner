/**
 * Builds the inputs of the flow backward trace (`flow-backtrace.ts`) from scorecard results.
 *
 * Nothing here scores: the gold flows, the predicted flows, the one-to-one pairs and the per-pair
 * failed stages come from the scorer (`evaluateCanonical`, `attributeGraphMatch`), the component
 * verdicts from the component layer's own case results, and the in-scope false positives from
 * `buildFlowMismatches`. This file only reshapes them.
 */
import path from "path";

import type { EvalCase, LayerFinding } from "../eval/types";
import { evaluateCanonical } from "../eval/canonical/evaluate-fixture";
import { canonicalFindingFromLayerFinding } from "../eval/canonical/bridge";
import { attributeGraphMatch } from "../../src/eval/canonical/graph/attribution";
import { thirdPartyVendorKey } from "../../src/eval/canonical/scanner/components";
import { normalizeEvalPath } from "../../src/eval/path";
import type { CanonicalGoldExpectation, CanonicalScannerFinding, EvidenceLocation, TypedComponentEndpoint } from "../../src/eval/canonical/types";
import { buildFlowMismatches, type FlowMismatch, type FlowMismatchTotals } from "./flow-mismatches";
import { loadAnnotations } from "./manifest";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";
import type { AnnotationRecord } from "./schema";
import {
  DATA_NEAR_LINES,
  bucketFalsePositive,
  flowSides,
  traceFlow,
  type BacktraceRecord,
  type EndpointSpec,
  type FalsePositiveRecord,
  type GoldComponentRef,
  type GoldFlowInput,
  type Loc,
  type MatchStage,
  type PacketBacktraceInput,
  type PredComponentInput,
  type PredDataItemInput,
  type PredFlowInput,
} from "./flow-backtrace";
import { buildFunnel, predictedFunnelFlags, type FlowFunnel, type PredFunnelFlags } from "./flow-funnel";

export interface BacktraceResult {
  records: BacktraceRecord[];
  falsePositives: FalsePositiveRecord[];
  /** The scorer's own totals for the data-flows layer, so the trace can be checked against the scorecard. */
  totals: FlowMismatchTotals;
  packets: Array<{ packet: string; gold: number; matched: number; predicted_in_scope: number }>;
  funnel: FlowFunnel;
}

function toLoc(location: EvidenceLocation): Loc {
  return { file_path: normalizeEvalPath(location.file_path), start_line: location.start_line, end_line: location.end_line };
}

function endpointSpec(identity: string, endpoint: TypedComponentEndpoint | undefined): EndpointSpec {
  return {
    identity,
    endpoint_key: endpoint?.endpointKey ?? null,
    vendor: endpoint?.optionalAssertion?.vendor ?? null,
  };
}

function specs(identityKey: string, endpoints: CanonicalGoldExpectation["flowEndpoints"]): { source: EndpointSpec; target: EndpointSpec } {
  const sides = flowSides(identityKey);
  return {
    source: endpointSpec(sides?.source ?? "", endpoints?.source),
    target: endpointSpec(sides?.target ?? "", endpoints?.target),
  };
}

/**
 * Flow-level identity of a predicted component, as the flow adapter reads it
 * (`flowComponentIdentityKey` in `src/eval/canonical/scanner/data-flows.ts`): a third party by its
 * subtype, an asset by subtype with `application` read as `service`.
 */
export function predictedComponentIdentity(finding: Pick<LayerFinding, "key" | "labels">): { identity: string; vendor: string | null } {
  const type = (finding.labels[0] ?? finding.key.split(":")[0] ?? "").trim().toLowerCase();
  const subtype = finding.labels[1]?.trim().toLowerCase();
  const nameKey = finding.key.includes(":") ? finding.key.slice(finding.key.indexOf(":") + 1) : finding.key;
  if (type === "third_party") {
    return { identity: subtype ? `third_party:${subtype}` : `third_party:${thirdPartyVendorKey(nameKey)}`, vendor: thirdPartyVendorKey(nameKey) };
  }
  return { identity: subtype ? `${type}:${subtype === "application" ? "service" : subtype}` : finding.key.toLowerCase(), vendor: null };
}

function predictedComponents(result: BenchmarkRepoResult): PredComponentInput[] {
  return result.scanResult.findings
    .filter((finding) => finding.layer === "components")
    .map((finding, index) => {
      const { identity, vendor } = predictedComponentIdentity(finding);
      return {
        id: `${result.repoKey}::component-${index}`,
        name: finding.key,
        identity,
        vendor,
        locations: finding.sourceLines.map(toLoc),
      };
    });
}

function predictedDataItems(result: BenchmarkRepoResult): PredDataItemInput[] {
  const items: PredDataItemInput[] = [];
  for (const layer of ["occurrences", "data-items"] as const) {
    result.scanResult.findings
      .filter((finding) => finding.layer === layer && finding.sourceLines.length > 0)
      .forEach((finding, index) => {
        const canonical = canonicalFindingFromLayerFinding(finding, layer, `${result.repoKey}::${layer}-${index}`);
        items.push({
          layer,
          category: canonical.classification.conceptLeaf,
          ancestry: [...canonical.classification.conceptAncestry],
          locations: canonical.evidenceLocations.map(toLoc),
        });
      });
  }
  return items;
}

function optionalAnnotations(repoDir: string, layer: string): AnnotationRecord[] {
  try {
    return loadAnnotations(repoDir, layer);
  } catch {
    return [];
  }
}

/** Gold component records of the packet by entity id, with the scorer's verdict on each. */
function goldComponents(result: BenchmarkRepoResult, repoDir: string): Map<string, GoldComponentRef> {
  const cases = new Map<string, EvalCase>(result.evalCases.filter((c) => c.layer === "components").map((c) => [c.id, c]));
  if (cases.size === 0) return new Map();
  const matched = new Map((result.layerScores.components?.caseResults ?? []).map((c) => [c.caseId, c.matched]));
  const refs = new Map<string, GoldComponentRef>();
  for (const record of optionalAnnotations(repoDir, "components")) {
    const evalCase = cases.get(record.id);
    if (!evalCase) continue;
    const entityId = record.canonical?.entity_id ?? `${result.repoKey}::${record.id}`;
    refs.set(entityId, {
      id: record.id,
      name: record.subject.name ?? null,
      identity_key: record.canonical?.identity_key ?? record.subject.key,
      locations: (evalCase.evidenceLocations ?? [evalCase.evidence]).map(toLoc),
      matched: matched.get(record.id) ?? false,
    });
  }
  return refs;
}

function predView(finding: CanonicalScannerFinding & { id: string }, layerFinding: LayerFinding): PredFlowInput {
  const { source, target } = specs(finding.identity.identityKey, finding.flowEndpoints);
  const first = finding.evidenceLocations[0];
  return {
    id: finding.id,
    key: `${finding.identity.identityKey} at ${first ? `${normalizeEvalPath(first.file_path)}:${first.start_line}` : "no-location"}`,
    identity_key: finding.identity.identityKey,
    source,
    target,
    ...(layerFinding.flowDisplay?.source.name ? { source_name: layerFinding.flowDisplay.source.name } : {}),
    ...(layerFinding.flowDisplay?.target.name ? { target_name: layerFinding.flowDisplay.target.name } : {}),
    flow_type: finding.classification.conceptLeaf,
    categories: [...(finding.flowAssertion?.dataCategories ?? [])],
    locations: finding.evidenceLocations.map(toLoc),
    ...(layerFinding.flowDisplay?.relationship ? { relationship: layerFinding.flowDisplay.relationship } : {}),
    ...(layerFinding.flowDisplay?.rules ? { rules: layerFinding.flowDisplay.rules } : {}),
  };
}

/** One packet's trace input from its scorecard result. Null when the packet has no data-flow gold. */
export function buildPacketInput(result: BenchmarkRepoResult, benchmarkRoot?: string): PacketBacktraceInput | null {
  const cases = result.evalCases.filter((evalCase) => evalCase.layer === "data-flows");
  if (cases.length === 0) return null;
  const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
  const flowRecords = new Map(optionalAnnotations(repoDir, "data_flows").map((record) => [record.id, record]));
  const components = goldComponents(result, repoDir);
  const layerFindings = result.scanResult.findings.filter((finding) => finding.layer === undefined || finding.layer === "data-flows");

  let input: PacketBacktraceInput | null = null;
  evaluateCanonical(cases, [result.scanResult], (bucket) => {
    const metaById = new Map(bucket.expectationMeta.map((meta) => [meta.id, meta]));
    const findingIndex = new Map(bucket.findings.map((finding, index) => [finding.id, index]));
    const pairByGold = new Map(bucket.report.assignment.pairs.map((pair) => [pair.expectationId, pair.findingId]));
    const goldById = new Map(bucket.expectations.map((gold) => [gold.id, gold]));
    const findingById = new Map(bucket.findings.map((finding) => [finding.id, finding]));

    const predicted = bucket.findings.map((finding) => predView(finding, layerFindings[findingIndex.get(finding.id)!]!));
    const gold: GoldFlowInput[] = bucket.expectations
      .filter((expectation) => metaById.get(expectation.id)?.isRecallEvaluable)
      .map((expectation) => {
        const record = flowRecords.get(expectation.id);
        const { source, target } = specs(expectation.identity.identityKey, expectation.flowEndpoints);
        const canonical = record?.flow_canonical;
        return {
          id: expectation.id,
          subject_name: record?.subject.name ?? null,
          identity_key: expectation.identity.identityKey,
          flow_type: expectation.classification.conceptLeaf,
          categories: [...(expectation.flowAssertion?.dataCategories ?? [])],
          locations: expectation.evidenceLocations.map(toLoc),
          source,
          target,
          source_component: canonical?.source_entity_id ? (components.get(canonical.source_entity_id) ?? null) : null,
          target_component: canonical?.target_entity_id ? (components.get(canonical.target_entity_id) ?? null) : null,
          matched_pred_id: pairByGold.get(expectation.id) ?? null,
          unread: metaById.get(expectation.id)?.unread ?? false,
          disposition_candidate: canonical?.disposition_candidate ?? null,
        };
      });

    const stageCache = new Map<string, MatchStage[]>();
    input = {
      packet: result.repoKey,
      gold,
      predicted,
      components: predictedComponents(result),
      dataItems: predictedDataItems(result),
      stagesFor: (goldId, predId) => {
        const key = `${goldId}\u0000${predId}`;
        let stages = stageCache.get(key);
        if (!stages) {
          const g = goldById.get(goldId);
          const f = findingById.get(predId);
          stages = g && f ? attributeGraphMatch(g, f).failedStages : [];
          stageCache.set(key, stages);
        }
        return stages;
      },
    };
  });
  return input;
}

function falsePositiveInput(mismatch: FlowMismatch): { input: Parameters<typeof bucketFalsePositive>[0]; } | null {
  const scanner = mismatch.scanner;
  if (!scanner || mismatch.kind !== "false_positive") return null;
  const view = scanner.view;
  const spec = (end: typeof view.source): EndpointSpec => ({ identity: "", endpoint_key: end?.endpoint_key ?? null, vendor: end?.vendor ?? null });
  const sides = flowSides(view.identity_key);
  const first = scanner.evidence[0];
  const pred: PredFlowInput = {
    id: mismatch.id,
    key: scanner.key,
    identity_key: view.identity_key,
    source: { ...spec(view.source), identity: sides?.source ?? "" },
    target: { ...spec(view.target), identity: sides?.target ?? "" },
    flow_type: view.flow_type,
    categories: view.data_categories,
    locations: scanner.evidence.map((loc) => ({ file_path: normalizeEvalPath(loc.file_path), start_line: loc.start_line, end_line: loc.end_line })),
    ...(scanner.relationship ? { relationship: scanner.relationship } : {}),
    ...(scanner.rules ? { rules: scanner.rules } : {}),
  };
  void first;
  return {
    input: {
      packet: mismatch.packet,
      id: mismatch.id,
      cause: mismatch.cause as Parameters<typeof bucketFalsePositive>[0]["cause"],
      pred,
      related_gold_ids: mismatch.near.filter((n) => n.side === "label" && n.reason === "same_location" && n.review_state === "accepted").map((n) => n.ref),
    },
  };
}

/** The whole trace of a run: one record per gold flow, one bucketed record per in-scope false positive. */
export function buildBacktrace(results: BenchmarkRepoResult[], benchmarkRoot?: string): BacktraceResult {
  const records: BacktraceRecord[] = [];
  const packetInputs = new Map<string, PacketBacktraceInput>();
  for (const result of results) {
    const input = buildPacketInput(result, benchmarkRoot);
    if (!input) continue;
    packetInputs.set(result.repoKey, input);
    for (const gold of input.gold) records.push(traceFlow(gold, input));
  }

  const flows = buildFlowMismatches(results, benchmarkRoot);
  const byId = new Map(records.map((record) => [record.id, record]));
  const falsePositives: FalsePositiveRecord[] = [];
  for (const mismatch of flows.mismatches) {
    const converted = falsePositiveInput(mismatch);
    const packet = packetInputs.get(mismatch.packet);
    if (!converted || !packet) continue;
    falsePositives.push(bucketFalsePositive(converted.input, packet.gold, byId));
  }

  const inScopeByPacket = new Map<string, number>();
  for (const mismatch of flows.mismatches) {
    if (mismatch.kind === "false_positive") inScopeByPacket.set(mismatch.packet, (inScopeByPacket.get(mismatch.packet) ?? 0) + 1);
  }
  const packets = [...packetInputs.values()].map((input) => ({
    packet: input.packet,
    gold: input.gold.length,
    matched: input.gold.filter((gold) => gold.matched_pred_id !== null).length,
    predicted_in_scope: flows.matched.filter((match) => match.packet === input.packet).length + (inScopeByPacket.get(input.packet) ?? 0),
  }));

  // Precision side of the funnel: the predicted flows of the fully labelled scopes, matched ones and in-scope false positives.
  const predFlags: PredFunnelFlags[] = [];
  for (const input of packetInputs.values()) {
    const matchedIds = new Set(input.gold.map((gold) => gold.matched_pred_id).filter((id): id is string => id !== null));
    for (const id of matchedIds) {
      const pred = input.predicted.find((p) => p.id === id);
      if (pred) predFlags.push(predictedFunnelFlags(pred, input.gold, true, DATA_NEAR_LINES));
    }
  }
  for (const mismatch of flows.mismatches) {
    const converted = falsePositiveInput(mismatch);
    const packet = packetInputs.get(mismatch.packet);
    if (converted && packet) predFlags.push(predictedFunnelFlags(converted.input.pred, packet.gold, false, DATA_NEAR_LINES));
  }
  const funnel = buildFunnel(
    records.map((record) => record.funnel),
    predFlags,
  );
  return { records, falsePositives, totals: flows.totals, packets, funnel };
}
