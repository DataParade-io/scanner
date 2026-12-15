import {
  createDefaultScanConfiguration,
  scan,
} from "../../src/core/pipeline/orchestrator";
import {
  buildPersonalDataFindingsPayload,
  buildPersonalDataInventory,
  buildPersonalDataInventoryFromIngest,
} from "../../src/eval-layers/collect-personal-data-findings";
import { ensureDeclarationEngine } from "../../src/eval-layers/personal-data-inventory";
import { readSchemaFiles } from "../../src/ingest/schema-files";
import type { OrchestratorLedgerContext } from "../../src/core/pipeline/orchestrator-result";
import { buildOrchestratorEvalLedgers } from "../../src/eval-layers/fixture-scan-ledger";
import type { DetectedComponent } from "../../src/core/types/component";
import type { DetectedDataFlow } from "../../src/core/types/data-flow";
import type { SourceLocation } from "../../src/core/types/file";
import type { BenchmarkLayer } from "./schema";
import type { EvalLayer, FixtureScanResult, LayerFinding } from "../eval/types";
import { componentIdentity, dfd3KindOfComponentFinding } from "../eval/layers/components/adapter";
import { componentDataActionFindings } from "../eval/layers/data-actions/adapter";
import { toDataFlowLayerFinding } from "../eval/layers/data-flows/adapter";
import { isInternalHubFlow } from "../../src/eval/canonical/scanner/data-flows";
import { personalDataFindingToLayerFinding } from "../eval/layers/personal-data-adapter";
import { normalizeEvalPath } from "../../src/eval/path";
import {
  layerLedgerFromOutcomes,
  mergeFixtureLedgers,
} from "../eval/eligibility/build-fixture-result";
import { eligibleProcessedPaths } from "../eval/eligibility/ledger-access";

export function normalizeRepoRelativePath(filePath: string): string {
  return normalizeEvalPath(filePath);
}

const BENCHMARK_TO_EVAL_LAYER: Record<string, EvalLayer> = {
  components: "components",
  data_flows: "data-flows",
  raw_hits: "raw-hits",
  occurrences: "occurrences",
  data_items: "data-items",
  data_actions: "data-actions",
  pii_signals: "occurrences",
  mentions: "occurrences",
};

const PERSONAL_DATA_BENCHMARK_LAYERS = new Set([
  "occurrences",
  "raw_hits",
  "data_items",
  "pii_signals",
  "mentions",
]);

function collectFlowSourceLocations(flow: DetectedDataFlow): SourceLocation[] {
  if (flow.sourceLocations && flow.sourceLocations.length > 0) {
    return flow.sourceLocations;
  }
  if (flow.sourceLocation) {
    return [flow.sourceLocation];
  }
  return [];
}

function toComponentFinding(component: DetectedComponent): LayerFinding {
  const labels: string[] = [component.type];
  if (component.subType) {
    labels.push(component.subType);
  }

  const sourceLines = component.sourceLocations.map((location) => ({
    file_path: normalizeRepoRelativePath(location.filePath),
    start_line: location.startLine,
    end_line: location.endLine,
  }));

  return {
    key: componentIdentity(component),
    labels,
    layer: "components",
    ...dfd3KindOfComponentFinding(component),
    sourceFilePaths: [...new Set(sourceLines.map((line) => line.file_path))],
    sourceLines,
  };
}

function toDataFlowFinding(
  flow: DetectedDataFlow,
  componentsById: Map<string, DetectedComponent>,
): LayerFinding {
  return {
    ...toDataFlowLayerFinding(flow, componentsById),
    layer: "data-flows",
    sourceFilePaths: collectFlowSourceLocations(flow).map((location) =>
      normalizeRepoRelativePath(location.filePath),
    ),
    sourceLines: collectFlowSourceLocations(flow).map((location) => ({
      file_path: normalizeRepoRelativePath(location.filePath),
      start_line: location.startLine,
      end_line: location.endLine,
    })),
  };
}

function toDataActionFindings(component: DetectedComponent): LayerFinding[] {
  return componentDataActionFindings(component).map((finding) => ({
    ...finding,
    sourceFilePaths: finding.sourceFilePaths.map(normalizeRepoRelativePath),
    sourceLines: finding.sourceLines.map((line) => ({
      ...line,
      file_path: normalizeRepoRelativePath(line.file_path),
    })),
  }));
}

function tagPersonalDataFinding(
  finding: ReturnType<typeof personalDataFindingToLayerFinding>,
  layer: EvalLayer,
): LayerFinding {
  return {
    ...finding,
    layer,
    sourceFilePaths: finding.sourceFilePaths.map(normalizeRepoRelativePath),
    sourceLines: finding.sourceLines.map((line) => ({
      ...line,
      file_path: normalizeRepoRelativePath(line.file_path),
    })),
  };
}

function benchmarkLayerToPersonalDataLayer(
  layer: BenchmarkLayer,
): "occurrences" | "raw-hits" | "data-items" {
  switch (layer) {
    case "occurrences":
    case "pii_signals":
    case "mentions":
      return "occurrences";
    case "raw_hits":
      return "raw-hits";
    case "data_items":
      return "data-items";
    default:
      throw new Error(`Not a personal-data benchmark layer: ${layer}`);
  }
}

/**
 * Scan a materialized corpus packet for the requested layers.
 * Orchestrator `scan()` runs at most once; personal-data matching runs at most once.
 */
export async function scanRepoByManifestLayers(
  repoKey: string,
  repoRoot: string,
  layers: BenchmarkLayer[],
): Promise<FixtureScanResult> {
  const wanted = new Set(
    layers.map((layer) => (layer === "pii_signals" || layer === "mentions" ? "occurrences" : layer)),
  );
  const findings: LayerFinding[] = [];
  const eligibilityLedgers: Partial<
    Record<EvalLayer, ReturnType<typeof layerLedgerFromOutcomes>>
  > = {};

  const needsOrchestrator =
    wanted.has("components") || wanted.has("data_flows") || wanted.has("data_actions");
  const needsPersonalData = layers.some((layer) =>
    PERSONAL_DATA_BENCHMARK_LAYERS.has(layer),
  );

  let sharedIngest: OrchestratorLedgerContext | undefined;

  if (needsOrchestrator) {
    const config = createDefaultScanConfiguration({ enableAiInference: false });
    const { scanResult, ledgerContext } = await scan(repoRoot, config);
    if (!ledgerContext) {
      throw new Error("Orchestrator scan missing ledger context");
    }
    sharedIngest = ledgerContext;
    const orchestratorLedgers = buildOrchestratorEvalLedgers(ledgerContext);

    if (wanted.has("components")) {
      eligibilityLedgers.components = layerLedgerFromOutcomes(
        "components",
        orchestratorLedgers.components ?? [],
      );
      findings.push(...scanResult.components.map(toComponentFinding));
    }

    if (wanted.has("data_flows")) {
      eligibilityLedgers["data-flows"] = layerLedgerFromOutcomes(
        "data-flows",
        orchestratorLedgers["data-flows"] ?? [],
      );
      const componentsById = new Map(
        scanResult.components.map((component) => [component.id, component]),
      );
      findings.push(
        ...scanResult.dataFlows
          .filter((flow) => !isInternalHubFlow(flow))
          .map((flow) => toDataFlowFinding(flow, componentsById)),
      );
    }

    if (wanted.has("data_actions")) {
      eligibilityLedgers["data-actions"] = layerLedgerFromOutcomes(
        "data-actions",
        orchestratorLedgers["data-actions"] ?? [],
      );
      findings.push(...scanResult.components.flatMap(toDataActionFindings));
    }
  }

  if (needsPersonalData) {
    await ensureDeclarationEngine();
    const inventory = sharedIngest
      ? buildPersonalDataInventoryFromIngest(
          sharedIngest.allIngestedFiles,
          sharedIngest.ingestOutcomes,
          await readSchemaFiles(repoRoot),
        )
      : await buildPersonalDataInventory(repoRoot);

    for (const benchmarkLayer of layers) {
      if (!PERSONAL_DATA_BENCHMARK_LAYERS.has(benchmarkLayer)) {
        continue;
      }
      const personalLayer = benchmarkLayerToPersonalDataLayer(benchmarkLayer);
      const evalLayer = BENCHMARK_TO_EVAL_LAYER[benchmarkLayer]!;
      const payload = buildPersonalDataFindingsPayload(inventory, personalLayer);
      eligibilityLedgers[evalLayer] = layerLedgerFromOutcomes(
        evalLayer,
        payload.layerOutcomes,
      );

      findings.push(
        ...payload.findings.map((finding) =>
          tagPersonalDataFinding(personalDataFindingToLayerFinding(finding), evalLayer),
        ),
      );
    }
  }

  const merged = mergeFixtureLedgers(repoKey, findings, eligibilityLedgers);
  return {
    ...merged,
    scannedFiles: [...new Set(
      Object.values(eligibilityLedgers).flatMap((ledger) =>
        ledger ? eligibleProcessedPaths(ledger) : [],
      ),
    )].sort(),
  };
}
