import type { DetectedComponent } from "../core/types/component";
import { ruleIdField } from "../rules/provenance";
import { mergedDeclaredOnly, withoutDeclaredOnly } from "./declared-only";
import type { DetectedDataFlow } from "../core/types/data-flow";
import { getSectionIdFromProperties } from "./sectioning";

/**
 * One third-party node per vendor across the whole repository (DATAP-966).
 *
 * Each workspace section used to get its own copy of a vendor it calls, so a monorepo
 * showed four Sentry boxes. Copies of the same vendor in different sections become one
 * node: its evidence is the union of the copies' evidence, the flows that reached any copy
 * reach it, and it sits in the shared section because no single section owns it.
 * Vendors that only one section uses keep that section.
 */

export const SHARED_VENDOR_SECTION_ID = "global";
export const SHARED_VENDOR_SECTION_LABEL = "Shared third parties";
export const SECTIONS_USING_SHARED_VENDOR_PROPERTY = "used_by_section_ids";

export interface MergedSharedVendors {
  components: DetectedComponent[];
  dataFlows: DetectedDataFlow[];
  /** Id of every merged-away copy → id of the node it was merged into. */
  mergedComponentIdToSurvivingComponentId: Map<string, string>;
}

export function isRepositoryWideVendorCandidate(component: DetectedComponent): boolean {
  if (component.type !== "third_party") return false;
  const properties = component.properties ?? {};
  const hasTerraformAddress = typeof properties.terraform_address === "string" && properties.terraform_address.trim() !== "";
  const isManagedByProvider = typeof properties.managed_by_provider === "string" && properties.managed_by_provider.trim() !== "";
  return !hasTerraformAddress && !isManagedByProvider;
}

export function normalizedVendorName(component: DetectedComponent): string {
  return component.name.trim().toLowerCase().replace(/\s+/g, " ");
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function firstSourceFilePath(component: DetectedComponent): string {
  const paths = (component.sourceLocations ?? []).map((location) => location.filePath.replace(/\\/g, "/"));
  paths.sort(compareStrings);
  return paths[0] ?? "";
}

function isEmptyPropertyValue(value: unknown): boolean {
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

function unionByJson<Item>(items: Item[]): Item[] {
  const seen = new Set<string>();
  const unique: Item[] = [];
  for (const item of items) {
    const fingerprint = JSON.stringify(item);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    unique.push(item);
  }
  return unique;
}

function mergePropertyEvidence(evidenceObjects: unknown[]): Record<string, unknown[]> | undefined {
  const mergedEvidence: Record<string, unknown[]> = {};
  for (const evidenceObject of evidenceObjects) {
    if (!evidenceObject || typeof evidenceObject !== "object" || Array.isArray(evidenceObject)) continue;
    for (const [propertyName, citations] of Object.entries(evidenceObject as Record<string, unknown>)) {
      if (!Array.isArray(citations)) continue;
      mergedEvidence[propertyName] = unionByJson([...(mergedEvidence[propertyName] ?? []), ...citations]);
    }
  }
  return Object.keys(mergedEvidence).length > 0 ? mergedEvidence : undefined;
}

function mergeVendorProperties(copiesInSurvivorFirstOrder: DetectedComponent[], sectionIds: string[]): Record<string, unknown> {
  const mergedProperties: Record<string, unknown> = {};
  for (const copy of copiesInSurvivorFirstOrder) {
    for (const [propertyName, value] of Object.entries(copy.properties ?? {})) {
      if (propertyName === "propertyEvidence") continue;
      const existingValue = mergedProperties[propertyName];
      if (Array.isArray(existingValue) && Array.isArray(value)) {
        mergedProperties[propertyName] = unionByJson([...existingValue, ...value]);
      } else if (isEmptyPropertyValue(existingValue) && !isEmptyPropertyValue(value)) {
        mergedProperties[propertyName] = value;
      } else if (!(propertyName in mergedProperties)) {
        mergedProperties[propertyName] = value;
      }
    }
  }
  const mergedEvidence = mergePropertyEvidence(copiesInSurvivorFirstOrder.map((copy) => copy.properties?.propertyEvidence));
  if (mergedEvidence) mergedProperties.propertyEvidence = mergedEvidence;
  mergedProperties.section_id = SHARED_VENDOR_SECTION_ID;
  mergedProperties.section_label = SHARED_VENDOR_SECTION_LABEL;
  mergedProperties[SECTIONS_USING_SHARED_VENDOR_PROPERTY] = sectionIds;
  return mergedProperties;
}

function mergeCopiesIntoOneVendor(copiesInSurvivorFirstOrder: DetectedComponent[], sectionIds: string[]): DetectedComponent {
  const survivor = withoutDeclaredOnly(copiesInSurvivorFirstOrder[0]);
  return {
    ...survivor,
    confidence: Math.max(...copiesInSurvivorFirstOrder.map((copy) => copy.confidence)),
    detectedFrom: unionByJson(copiesInSurvivorFirstOrder.flatMap((copy) => copy.detectedFrom ?? [])),
    sourceLocations: unionByJson(copiesInSurvivorFirstOrder.flatMap((copy) => copy.sourceLocations ?? [])),
    properties: mergeVendorProperties(copiesInSurvivorFirstOrder, sectionIds),
    ...ruleIdField(...copiesInSurvivorFirstOrder),
    // Declared only stays true only while every copy is declared only: one called copy makes the vendor called.
    ...mergedDeclaredOnly(copiesInSurvivorFirstOrder),
    ...(copiesInSurvivorFirstOrder.some((copy) => copy.dataFlowIds !== undefined)
      ? { dataFlowIds: [...new Set(copiesInSurvivorFirstOrder.flatMap((copy) => copy.dataFlowIds ?? []))] }
      : {}),
  };
}

function remapEvidenceComponentIds(evidence: unknown, mergedIdToSurvivorId: Map<string, string>): unknown {
  if (Array.isArray(evidence)) return evidence.map((item) => remapEvidenceComponentIds(item, mergedIdToSurvivorId));
  if (!evidence || typeof evidence !== "object") return evidence;
  const remapped: Record<string, unknown> = {};
  for (const [fieldName, value] of Object.entries(evidence as Record<string, unknown>)) {
    remapped[fieldName] =
      typeof value === "string" && mergedIdToSurvivorId.has(value)
        ? mergedIdToSurvivorId.get(value)
        : remapEvidenceComponentIds(value, mergedIdToSurvivorId);
  }
  return remapped;
}

function remapComponentReferences(component: DetectedComponent, mergedIdToSurvivorId: Map<string, string>): DetectedComponent {
  const properties = component.properties ?? {};
  const managedByProvider = properties.managed_by_provider;
  const needsProviderRemap = typeof managedByProvider === "string" && mergedIdToSurvivorId.has(managedByProvider);
  const needsDataActionRemap = Array.isArray(properties.dataActions);
  if (!needsProviderRemap && !needsDataActionRemap) return component;
  const nextProperties: Record<string, unknown> = { ...properties };
  if (needsProviderRemap) nextProperties.managed_by_provider = mergedIdToSurvivorId.get(managedByProvider as string);
  if (needsDataActionRemap) {
    nextProperties.dataActions = (properties.dataActions as unknown[]).map((assignment) => {
      if (!assignment || typeof assignment !== "object") return assignment;
      const assignmentRecord = assignment as Record<string, unknown>;
      return { ...assignmentRecord, evidence: remapEvidenceComponentIds(assignmentRecord.evidence, mergedIdToSurvivorId) };
    });
  }
  return { ...component, properties: nextProperties };
}

export function mergeSharedVendorsAcrossSections(
  components: DetectedComponent[],
  dataFlows: DetectedDataFlow[],
): MergedSharedVendors {
  const copiesByVendorName = new Map<string, DetectedComponent[]>();
  for (const component of components) {
    if (!isRepositoryWideVendorCandidate(component)) continue;
    const vendorName = normalizedVendorName(component);
    copiesByVendorName.set(vendorName, [...(copiesByVendorName.get(vendorName) ?? []), component]);
  }

  const mergedComponentIdToSurvivingComponentId = new Map<string, string>();
  const mergedVendorBySurvivorId = new Map<string, DetectedComponent>();
  for (const copies of copiesByVendorName.values()) {
    const sectionIds = [...new Set(copies.map((copy) => getSectionIdFromProperties(copy.properties)))].sort(compareStrings);
    if (copies.length < 2 || sectionIds.length < 2) continue;
    const copiesInSurvivorFirstOrder = [...copies].sort(
      (left, right) =>
        compareStrings(getSectionIdFromProperties(left.properties), getSectionIdFromProperties(right.properties)) ||
        compareStrings(firstSourceFilePath(left), firstSourceFilePath(right)) ||
        compareStrings(left.id, right.id),
    );
    const survivor = copiesInSurvivorFirstOrder[0];
    for (const copy of copiesInSurvivorFirstOrder.slice(1)) {
      mergedComponentIdToSurvivingComponentId.set(copy.id, survivor.id);
    }
    mergedVendorBySurvivorId.set(survivor.id, mergeCopiesIntoOneVendor(copiesInSurvivorFirstOrder, sectionIds));
  }

  if (mergedComponentIdToSurvivingComponentId.size === 0) {
    return { components, dataFlows, mergedComponentIdToSurvivingComponentId };
  }

  const mergedComponents = components
    .filter((component) => !mergedComponentIdToSurvivingComponentId.has(component.id))
    .map((component) => mergedVendorBySurvivorId.get(component.id) ?? component)
    .map((component) => remapComponentReferences(component, mergedComponentIdToSurvivingComponentId));

  const survivorIdOf = (componentId: string): string =>
    mergedComponentIdToSurvivingComponentId.get(componentId) ?? componentId;
  const flowWouldJoinTwoCopiesOfOneVendor = (flow: DetectedDataFlow): boolean =>
    flow.sourceComponentId !== flow.targetComponentId &&
    survivorIdOf(flow.sourceComponentId) === survivorIdOf(flow.targetComponentId);
  const mergedDataFlows = dataFlows
    .filter((flow) => !flowWouldJoinTwoCopiesOfOneVendor(flow))
    .map((flow) => ({
      ...flow,
      sourceComponentId: survivorIdOf(flow.sourceComponentId),
      targetComponentId: survivorIdOf(flow.targetComponentId),
    }));

  return { components: mergedComponents, dataFlows: mergedDataFlows, mergedComponentIdToSurvivingComponentId };
}
