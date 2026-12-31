import path from "path";

import { annotateFlowAuthentication } from "../../data-flow/flow-authentication";
import { annotateFlowControls } from "../../data-flow/flow-controls";
import { annotateComponentControls } from "../../threats/component-controls";
import {
  addPublicCdnDataCategories,
  annotateFlowDataCategories,
  propagateFlowDataCategoriesToReceivingThirdParties,
} from "../../data-flow/flow-data-categories";
import { completeFlowInteractionDescriptions } from "../../data-flow/flow-interaction-description";
import { applyHumanInteractionChannels } from "../../data-flow/human-interaction-channels";

import type {
  DetectedDataFlow,
  FileInfo,
  LanguageParserStats,
  RawFinding,
  ScanConfiguration,
  ScanPhase,
  ScanProgress,
  ScanResult,
  TerraformScanSummary,
} from "../types";
import type { DetectedComponent } from "../types/component";
import { validateScanResult } from "../schema/scan-result.schema";
import { dropCrossSectionServiceFlows } from "../../data-flow/drop-cross-section-flows";
import { mergeSharedVendorsAcrossSections } from "../../classifier/merge-shared-vendors-across-sections";
import { detectCrossSectionRouteCalls } from "../../data-flow/cross-section-route-calls";
import { detectLambdaInvocationsByFunctionName, withLambdaInvocationsReplacingPlaceholderHubLinks } from "../../data-flow/lambda-invocations-by-function-name";
import { runStructuralScanPhase } from "./structural-scan";
import { organizationDomainsConfiguredOrDeclaredByRepository } from "../../patterns/detectors/repo-declared-domains";
import { runClassifierPhase } from "./classifier-phase";
import { addServiceLayerIfMissing } from "../../classifier/service-layer";
import { runDataFlowPhase } from "./dataflow-phase";
import { runDataActionPhase } from "../../data-actions";
import {
  sortComponentsDeterministically,
  sortDataFlowsDeterministically,
} from "./sorting";
import type { OrchestratorScanResult } from "./orchestrator-result";
import { attachRuleCatalog } from "./rule-catalog";
import { enrichOrchestratorResultWithPersonalDataLayers } from "./enrich-personal-data-layers";
import { assignStableEntityIds } from "./stable-entity-ids";
import { applyTerraformMinimalServiceScanResult } from "./terraform-minimal-services";
import type { ServiceSection } from "../sectioning/discover-service-sections";

export function emitScanProgress(
  onProgress: ((progress: ScanProgress) => void) | undefined,
  phase: ScanPhase,
  progress: number,
  totalFiles: number,
  message: string,
): void {
  if (!onProgress) return;
  const clamped = Math.max(0, Math.min(progress, 1));
  onProgress({
    phase,
    filesProcessed: totalFiles,
    totalFiles,
    progress: clamped,
    message,
  });
}

export interface DeterministicScanWork {
  components: DetectedComponent[];
  dataFlows: DetectedDataFlow[];
  files: FileInfo[];
  findings: RawFinding[];
  sections: ServiceSection[];
  filesScanned: number;
  totalLines: number;
  languageStats: LanguageParserStats[];
  terraformScanSummary?: TerraformScanSummary;
  warnings: string[];
  errors: string[];
  scanDurationMs: number;
  ingestOutcomes: import("../../ingest/eligibility").PathEligibilityOutcome[];
  allIngestedFiles: FileInfo[];
  config: ScanConfiguration;
}

export interface FinalizeDeterministicScanInput {
  work: DeterministicScanWork;
  aiInferenceSummary?: ScanResult["aiInferenceSummary"];
  structuralEnrichmentSummary?: ScanResult["structuralEnrichmentSummary"];
  aiInferenceProposalDetails?: ScanResult["aiInferenceProposalDetails"];
}

/**
 * Ingest → analyzers → classifier → data-flow, without AI enrichment or tracing.
 */
export async function runDeterministicScanPhases(
  rootPath: string,
  config: ScanConfiguration,
  onProgress?: (progress: ScanProgress) => void,
  workState?: {
    warnings: string[];
    errors: string[];
    startMs: number;
  },
): Promise<DeterministicScanWork> {
  const start = workState?.startMs ?? Date.now();
  const warnings = workState?.warnings ?? [];
  const errors = workState?.errors ?? [];

  const projectNameFromPath = path.basename(rootPath.toString());
  emitScanProgress(onProgress, "ingest", 0.05, 0, `Ingesting files from ${rootPath}...`);
  emitScanProgress(onProgress, "analyze", 0.25, 0, "Running structural scan...");

  const structural = await runStructuralScanPhase(
    rootPath,
    config,
    (warning) => warnings.push(warning),
  );
  const {
    files,
    findings,
    sections,
    filesScanned,
    totalLines,
    languageStats,
    terraformScanSummary,
    ingestOutcomes,
    allIngestedFiles,
  } = structural;
  const organizationDomains = organizationDomainsConfiguredOrDeclaredByRepository(
    config.organizationDomains,
    files,
  );

  emitScanProgress(
    onProgress,
    "classify",
    0.5,
    filesScanned,
    "Classifying detected components...",
  );

  const components = addServiceLayerIfMissing(
    runClassifierPhase(findings, sections, {
      projectName: config.projectName ?? projectNameFromPath,
      minimumConfidence: config.minimumConfidence,
      organizationDomains,
    }),
    files,
    sections,
  );

  let dataFlows: DetectedDataFlow[] = [];
  if (config.enableDataFlowDetection) {
    emitScanProgress(
      onProgress,
      "data_flow",
      0.7,
      filesScanned,
      "Detecting data flows...",
    );

    try {
      dataFlows = runDataFlowPhase(files, components, findings, sections, {
        enableDataFlowDetection: config.enableDataFlowDetection,
        minimumConfidence: config.minimumConfidence,
        organizationDomains,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Unknown error during data-flow detection.";
      errors.push(`data-flow: ${message}`);
      dataFlows = [];
    }
    try {
      dataFlows.push(...detectCrossSectionRouteCalls(files, components, sections));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error during cross-section route matching.";
      errors.push(`cross-section-routes: ${message}`);
    }
    try {
      dataFlows = withLambdaInvocationsReplacingPlaceholderHubLinks(dataFlows, detectLambdaInvocationsByFunctionName(files, components, sections));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error during Lambda invocation matching.";
      errors.push(`lambda-invocations: ${message}`);
    }
  }

  try {
    annotateFlowAuthentication(dataFlows, files);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Unknown error during flow authentication.";
    errors.push(`flow-authentication: ${message}`);
  }

  try {
    annotateFlowControls(dataFlows, files);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error during flow controls.";
    errors.push(`flow-controls: ${message}`);
  }

  try {
    annotateComponentControls(components, files);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error during component controls.";
    errors.push(`component-controls: ${message}`);
  }

  try {
    annotateFlowDataCategories(dataFlows, files, components);
    addPublicCdnDataCategories(components, dataFlows);
    propagateFlowDataCategoriesToReceivingThirdParties(components, dataFlows);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error during flow data categories.";
    errors.push(`flow-data-categories: ${message}`);
  }

  try {
    runDataActionPhase(components, dataFlows, files, findings);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Unknown error during data-action derivation.";
    errors.push(`data-actions: ${message}`);
  }

  sortComponentsDeterministically(components);
  sortDataFlowsDeterministically(dataFlows);

  return {
    components,
    dataFlows,
    files,
    findings,
    sections,
    filesScanned,
    totalLines,
    languageStats,
    terraformScanSummary,
    warnings,
    errors,
    scanDurationMs: Date.now() - start,
    ingestOutcomes,
    allIngestedFiles,
    config,
  };
}

export function finalizeDeterministicScanResult(
  input: FinalizeDeterministicScanInput,
  onProgress?: (progress: ScanProgress) => void,
): OrchestratorScanResult {
  const { work } = input;
  let { components, dataFlows } = work;
  const { warnings, errors } = work;

  dataFlows = dropCrossSectionServiceFlows(components, dataFlows);
  const sharedVendors = mergeSharedVendorsAcrossSections(components, dataFlows);
  components = sharedVendors.components;
  dataFlows = sharedVendors.dataFlows;

  emitScanProgress(
    onProgress,
    "output",
    0.95,
    work.filesScanned,
    "Assembling scan result...",
  );

  const reduced = applyTerraformMinimalServiceScanResult({
    components,
    dataFlows,
    filesScanned: work.filesScanned,
    filesSkipped: 0,
    totalLines: work.totalLines,
    scanDurationMs: work.scanDurationMs,
    warnings,
    errors,
    languageStats: work.languageStats.length > 0 ? work.languageStats : undefined,
    aiInferenceSummary: input.aiInferenceSummary,
    structuralEnrichmentSummary: input.structuralEnrichmentSummary,
    aiInferenceProposalDetails: input.aiInferenceProposalDetails,
    terraformScanSummary: work.terraformScanSummary,
  });
  try {
    const withInteractionChannels = applyHumanInteractionChannels({
      components: reduced.components,
      flows: reduced.dataFlows,
      files: work.files,
      sections: work.sections,
    });
    reduced.components = withInteractionChannels.components;
    reduced.dataFlows = withInteractionChannels.flows;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error during interaction channel detection.";
    errors.push(`interaction-channels: ${message}`);
  }
  completeFlowInteractionDescriptions(reduced.dataFlows, reduced.components);
  // Content-derived component and flow ids (stable across re-scans); rewrites
  // every component/flow reference, including AI summaries and proposal details.
  const scanResult: ScanResult = assignStableEntityIds(
    {
      ...reduced,
      aiInferenceSummary: input.aiInferenceSummary,
      structuralEnrichmentSummary: input.structuralEnrichmentSummary,
    },
    sharedVendors.mergedComponentIdToSurvivingComponentId,
  );

  const validation = validateScanResult(scanResult);
  if (!validation.ok) {
    errors.push(...validation.errors);
    scanResult.errors = errors;
  }

  emitScanProgress(onProgress, "output", 1, work.filesScanned, "Scan complete.");

  return attachRuleCatalog({
    scanResult,
    files: work.files,
    findings: work.findings,
    occurrences: [],
    dataItems: [],
    ledgerContext: {
      ingestOutcomes: work.ingestOutcomes,
      allIngestedFiles: work.allIngestedFiles,
      processedFiles: work.files,
      languageStats: work.languageStats,
      config: work.config,
    },
  });
}

/**
 * Deterministic structural scan: ingest through data-flow detection and graph assembly.
 * Does not import AI enrichment or LangSmith tracing.
 */
export async function runDeterministicScan(
  rootPath: string,
  config: ScanConfiguration,
  onProgress?: (progress: ScanProgress) => void,
): Promise<OrchestratorScanResult> {
  const work = await runDeterministicScanPhases(rootPath, config, onProgress);
  const result = finalizeDeterministicScanResult({ work }, onProgress);
  return enrichOrchestratorResultWithPersonalDataLayers(rootPath, result);
}
