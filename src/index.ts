export {
  createDefaultScanConfiguration,
  scan,
} from "./core/pipeline/orchestrator";
export type {
  OrchestratorScanResult,
  ScanDataItem,
  ScanOccurrence,
} from "./core/pipeline/orchestrator-result";

export type {
  NotUnderstood,
  NotUnderstoodKind,
  StoredField,
  StoredFieldCoverage,
  StoredFieldRead,
  StoredFieldReason,
  StoredFieldState,
} from "./core/types/stored-field";
export { buildStoredFields } from "./analyze/stored-fields";

export {
  emitScanProgress,
  finalizeDeterministicScanResult,
  runDeterministicScanPhases,
} from "./core/pipeline/deterministic-scan";
export { enrichOrchestratorResultWithPersonalDataLayers } from "./core/pipeline/enrich-personal-data-layers";
export { buildScanPersonalDataLayers } from "./core/pipeline/build-scan-personal-data-layers";
export type {
  DeterministicScanWork,
  FinalizeDeterministicScanInput,
} from "./core/pipeline/deterministic-scan";

export { buildDiagramGraphFromScanResult, selectPrimaryDataAction } from "./core/pipeline/graph-mapping";
export {
  runGraphify,
  loadGraphifyGraph,
  type GraphifyGraph,
  type GraphifyNode,
  type GraphifyLink,
  type StructureGraphConfig,
  type StructureGraphInfo,
} from "./structure/graphify";
export {
  buildDataParadeGraph,
  writeKnowledgeGraph,
  DATAPARADE_GRAPH_FILE,
  DATAPARADE_GRAPH_SCHEMA,
  type DataParadeGraph,
  type DataParadeNode,
  type DataParadeLink,
} from "./graph/build-dataparade-graph";
export { collectEvalFindings } from "./core/pipeline/collect-eval-findings";
export { NAME_FROM_PROJECT_PROPERTY, PROJECT_NAME_KEY_TOKEN, stableComponentKey } from "./core/pipeline/stable-component-ids";
export {
  assignStableComponentIds,
  assignStableEntityIds,
  assignStableEntityIdsWithMaps,
  buildComponentKeyById,
  normalizeFlowEndpoint,
  resolvedStableComponentKey,
  stableComponentId,
  stableFlowId,
  stableFlowKey,
  STABLE_COMPONENT_ID_PATTERN,
  STABLE_COMPONENT_ID_PREFIX,
  STABLE_FLOW_ID_PATTERN,
  STABLE_FLOW_ID_PREFIX,
} from "./core/pipeline/stable-entity-ids";
export type {
  ComponentKeyLookup,
  StableEntityIdAssignment,
} from "./core/pipeline/stable-entity-ids";
export { sortDataFlowsDeterministically } from "./core/pipeline/sorting";
export type {
  CollectEvalFindingsResult,
  EvalFinding,
  EvalFindingsPayload,
} from "./core/pipeline/collect-eval-findings";

export {
  ingestFileSystem,
  resolveScanFilesystemEntry,
} from "./ingest/file-system";
export type { IngestOptions } from "./ingest/file-system";
export { isSensitiveEnvPath } from "./ingest/sensitive-paths";
export {
  gitignorePatternToRegex,
  gitignoreRulesForDir,
  isPathIgnored,
  toPosixPath,
} from "./ingest/gitignore";
export type { IgnoreRule } from "./ingest/gitignore";

export {
  DEFAULT_EXCLUDED_FILE_GLOBS,
  shouldSkipDirectoryName,
} from "./patterns/scan-exclusions";

export { appendTerraformBareProviderAttachmentFlows } from "./data-flow/terraform-flows";
export { dedupeDataFlows } from "./data-flow/dedupe";
export { loadClassifierConfig } from "./classifier/config";
export {
  hostMatchesOrganizationDomains,
  normalizeOrganizationDomains,
} from "./classifier/external-url-third-party";
export { DETECTABLE_PROPERTY_KEYS } from "./classifier/enhance-defaults";
export {
  canonicalFrameworkId,
  frameworkDisplayName,
} from "./patterns/frontend-frameworks";
export { toDisplayName } from "./classifier/naming";
export { runAnalyzers } from "./analyzers/registry";

export * from "./core/schema";
export * from "./core/types";
export type { ServiceSection } from "./core/sectioning/discover-service-sections";
export {
  discoverServiceSections,
  tagFindingsWithServiceSections,
} from "./core/sectioning/discover-service-sections";

export {
  DATA_ACTIONS,
  DATA_ACTION_ALIASES,
  DATA_ACTION_FRAMEWORK_ANCHORS,
  DATA_ACTION_SET,
  isDataAction,
  normalizeDataAction,
  normalizeDataActionToken,
  deriveFromTopology,
  STORAGE_SUBTYPES,
  deriveFromPatterns,
  pathsReferToSameFile,
  deriveFromSubtypes,
  SUBTYPE_STORE_SUBTYPES,
  TERRAFORM_GATEWAY_SUBTYPES,
  dataActionPack,
  DATA_ACTION_RULE_LANGUAGES,
  mergeAssignmentsOntoComponents,
  mergeOneAssignment,
  readDataActions,
  hasVerb,
  runDataActionPhase,
} from "./data-actions";
export type {
  DataAction,
  DataActionFrameworkAnchor,
  DataActionOutcome,
  DataActionRule,
  DataActionRuleLanguage,
  DeriveFromPatternsOptions,
  RunDataActionPhaseOptions,
} from "./data-actions";



export {
  annotateFlowAuthentication,
  flowAuthentication,
  flowAuthenticationRules,
} from "./data-flow/flow-authentication";
export type { FlowAuthenticationRules } from "./data-flow/flow-authentication";
export { annotateComponentControls, loadCodeControlRules } from "./threats/component-controls";
export { annotateFlowControls, flowControls, flowControlRules } from "./data-flow/flow-controls";
export type { FlowControlRules } from "./data-flow/flow-controls";
export {
  loadStrideRules,
  isStructuralFlowForStride,
  strideComponentKind,
  strideThreatsForComponent,
  strideThreatsForFlow,
  strideThreatsForKind,
} from "./threats/stride";
export type {
  ElementThreat,
  StrideElementKind,
  StrideRules,
  ThreatEvidence,
  ThreatFlowInput,
  ThreatStatus,
} from "./threats/stride";
export { LINDDUN_SOURCE, LINDDUN_TRIAGE_STATUS, linddunCategoryKey, linddunPass, loadLinddunRules } from "./threats/linddun";
export type {
  LinddunComponentInput,
  LinddunElement,
  LinddunFlowInput,
  LinddunGraphInput,
  LinddunPassResult,
  LinddunRules,
  LinddunThreat,
  PropertyEvidence,
} from "./threats/linddun";
export {
  INSIDE_EVIDENCE_KINDS,
  BOUNDARY_KINDS,
  inferBoundaries,
  loadBoundaryRules,
  boundaryCrossings,
} from "./boundaries/boundaries";
export type {
  BoundaryComponent,
  InsideEdge,
  InsideEvidence,
  InsideEvidenceKind,
  Boundary,
  BoundaryCrossing,
  BoundaryGraph,
  BoundaryKind,
  BoundaryRules,
} from "./boundaries/boundaries";
export { auditDfd3Kinds, dfd3BoundaryFacts, dfd3ComponentFacts, dfd3FlowFacts, dfd3KindCandidates, dfd3KindOfComponent } from "./dfd3/dfd3";
export type {
  Dfd3Audit,
  Dfd3BoundaryFacts,
  Dfd3Component,
  Dfd3ComponentFacts,
  Dfd3ComponentKind,
  Dfd3Flow,
  Dfd3FlowFacts,
  Dfd3Kind,
} from "./dfd3/dfd3";

export { attachRuleCatalog } from "./core/pipeline/rule-catalog";
export {
  addRuleIds,
  buildRuleCatalog,
  collectRuleIds,
  describeRule,
  mergeRuleIds,
  ruleIdField,
} from "./rules/provenance";
export { traceRules } from "./rules/trace";
// Rule-pack readers for consumers such as the CLI, so they never parse pack YAML themselves (DATAP-1009).
export { getRuleEngine } from "./rules";
export type { RuleEngine } from "./rules";
export { loadPiiSignalRules } from "./pii-signals/pii-signal-rules";
export type { PiiSignalRule } from "./pii-signals/pii-signal-rules";
export { loadNonPiiSignalRules } from "./pii-signals/non-pii-signal-rules";
export type { NonPiiSignalRule } from "./pii-signals/non-pii-signal-rules";
