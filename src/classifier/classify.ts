export {
  classifyRawFindings,
  type ClassifyRawFindingsOptions,
} from "./component-factory";
export {
  dedupeComponents,
  mergeDatabaseAssetsByType,
  alignGenericSqlClientsWithSectionEngine,
  compactAuthServiceComponents,
  foldUnroutedInfrastructureIntoRoutedSection,
  mergeGlobalIdentityProviderThirdParties,
} from "./postprocessing";
export {
  injectApplicationAssetsPerSectionIfMissing,
  ensureApplicationHubsForOccupiedSections,
  injectApplicationAssetIfMissing,
  injectActorIfMissing,
  synthesizeSectionApiNodes,
} from "./application-injection";
