import path from "path";

import {
  createDefaultScanConfiguration,
  scan,
} from "../../../../src/core/pipeline/orchestrator";
import { buildOrchestratorEvalLedgers } from "../../../../src/eval-layers/fixture-scan-ledger";
import type { DetectedComponent } from "../../../../src/core/types/component";
import type { DetectedDataFlow } from "../../../../src/core/types/data-flow";
import type { SourceLocation } from "../../../../src/core/types/file";
import { dfd3FlowFacts } from "../../../../src/dfd3/dfd3";
import { adaptDetectedDataFlow, dataFlowScannerIdentityKey, isInternalHubFlow } from "../../../../src/eval/canonical/scanner/data-flows";
import {
  fixtureScanResultWithLedger,
  layerLedgerFromOutcomes,
} from "../../eligibility/build-fixture-result";
import type { CanonicalFixtureScanResult } from "../personal-data-adapter";
import type { FixtureScanResult, FlowFindingDisplay, LayerFinding } from "../../types";

const FIXTURES_ROOT = path.join(__dirname, "../../../fixtures");

function collectSourceLocations(flow: DetectedDataFlow): SourceLocation[] {
  if (flow.sourceLocations && flow.sourceLocations.length > 0) {
    return flow.sourceLocations;
  }
  if (flow.sourceLocation) {
    return [flow.sourceLocation];
  }
  return [];
}

/** Edge identity aligned with canonical flow keys: `flow:type:endpoint->type:endpoint` */
export function dataFlowIdentity(
  flow: DetectedDataFlow,
  componentsById: Map<string, DetectedComponent>,
): string {
  return dataFlowScannerIdentityKey(flow, componentsById);
}

export function toDataFlowLayerFinding(
  flow: DetectedDataFlow,
  componentsById: Map<string, DetectedComponent>,
): LayerFinding {
  const adapted = adaptDetectedDataFlow(flow, componentsById);
  const locations = collectSourceLocations(flow);

  return {
    key: adapted.identity.identityKey,
    labels: adapted.classification.conceptLeaf
      ? [adapted.classification.conceptLeaf]
      : [],
    sourceFilePaths: [...new Set(locations.map((location) => location.filePath))],
    sourceLines: locations.map((location) => ({
      file_path: location.filePath,
      start_line: location.startLine,
      end_line: location.endLine,
    })),
    flowEndpoints: adapted.flowEndpoints,
    flowAssertion: adapted.flowAssertion,
    dfd3Kind: dfd3FlowFacts(flow).kind,
    flowDisplay: flowFindingDisplay(flow, componentsById),
  };
}

function endpointDisplay(component: DetectedComponent | undefined, fallbackId: string): FlowFindingDisplay["source"] {
  if (!component) {
    return { name: fallbackId, type: "unknown" };
  }
  return {
    name: component.name,
    type: component.type,
    ...(component.subType ? { subType: component.subType } : {}),
  };
}

function flowFindingDisplay(
  flow: DetectedDataFlow,
  componentsById: Map<string, DetectedComponent>,
): FlowFindingDisplay {
  return {
    source: endpointDisplay(componentsById.get(flow.sourceComponentId), flow.sourceComponentId),
    target: endpointDisplay(componentsById.get(flow.targetComponentId), flow.targetComponentId),
    ...(flow.relationship ? { relationship: flow.relationship } : {}),
    ...(flow.producedByRules?.length ? { rules: [...flow.producedByRules] } : {}),
  };
}

function toLayerFinding(
  flow: DetectedDataFlow,
  componentsById: Map<string, DetectedComponent>,
): LayerFinding {
  return toDataFlowLayerFinding(flow, componentsById);
}

export async function scanFixtureDataFlows(fixture: string): Promise<FixtureScanResult> {
  const root = path.join(FIXTURES_ROOT, fixture);
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult, ledgerContext } = await scan(root, config);
  if (!ledgerContext) {
    throw new Error("Orchestrator scan missing ledger context");
  }
  const ledgers = buildOrchestratorEvalLedgers(ledgerContext);
  const layerLedger = layerLedgerFromOutcomes("data-flows", ledgers["data-flows"] ?? []);

  const componentsById = new Map(
    scanResult.components.map((component) => [component.id, component]),
  );

  return fixtureScanResultWithLedger(
    fixture,
    scanResult.dataFlows.filter((flow) => !isInternalHubFlow(flow)).map((flow) => toLayerFinding(flow, componentsById)),
    layerLedger,
  );
}

export async function scanCanonicalDataFlows(fixture: string): Promise<CanonicalFixtureScanResult> {
  const root = path.join(FIXTURES_ROOT, fixture);
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult, ledgerContext } = await scan(root, config);
  if (!ledgerContext) {
    throw new Error("Orchestrator scan missing ledger context");
  }
  const ledgers = buildOrchestratorEvalLedgers(ledgerContext);
  const layerLedger = layerLedgerFromOutcomes("data-flows", ledgers["data-flows"] ?? []);

  const componentsById = new Map(
    scanResult.components.map((component) => [component.id, component]),
  );

  return {
    fixture,
    findings: scanResult.dataFlows
      .filter((flow) => !isInternalHubFlow(flow))
      .map((flow) => adaptDetectedDataFlow(flow, componentsById)),
    scannedFiles: layerLedger.outcomes
      .filter((outcome) => outcome.reason === "successfully_processed")
      .map((outcome) => outcome.path),
    eligibilityLedgers: { "data-flows": layerLedger },
  };
}
