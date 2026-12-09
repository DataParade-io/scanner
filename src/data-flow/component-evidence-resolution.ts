import type { DetectedComponent } from "../core/types/component";
import type { DataFlowType } from "../core/types/data-flow";
import type { SourceLocation } from "../core/types/file";
import { normalizeProjectPath } from "./import-graph";
import { getRuleEngine } from "../rules";
import { signalsOf } from "./rule-signals";
import { hasStrongTransformationOnSpan, hasStructureSignal } from "./transformation-patterns";

const sourcePaths = () => signalsOf("source-paths");

export interface EvidenceSpan {
  filePath: string;
  startLine: number;
  endLine: number;
}

export interface ResolveComponentOptions {
  flowType?: DataFlowType;
  span?: string;
  contextSpan?: string;
}

function normalizeEvidencePath(filePath: string): string {
  return normalizeProjectPath(filePath);
}

function spansOverlap(
  left: Pick<EvidenceSpan, "startLine" | "endLine">,
  right: Pick<SourceLocation, "startLine" | "endLine">,
): boolean {
  return left.startLine <= right.endLine && right.startLine <= left.endLine;
}

function componentSpanSize(location: SourceLocation): number {
  return location.endLine - location.startLine + 1;
}

function resolveStrictOverlap(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
): DetectedComponent | undefined {
  const normalizedPath = normalizeEvidencePath(evidence.filePath);
  const candidates = new Map<
    string,
    { component: DetectedComponent; spanSize: number }
  >();

  for (const component of components) {
    if (!component.sourceLocations || component.sourceLocations.length === 0) {
      continue;
    }

    let smallestSpanForComponent: number | undefined;

    for (const location of component.sourceLocations) {
      if (normalizeEvidencePath(location.filePath) !== normalizedPath) {
        continue;
      }
      if (!spansOverlap(evidence, location)) {
        continue;
      }
      const spanSize = componentSpanSize(location);
      if (
        smallestSpanForComponent === undefined ||
        spanSize < smallestSpanForComponent
      ) {
        smallestSpanForComponent = spanSize;
      }
    }

    if (smallestSpanForComponent !== undefined) {
      candidates.set(component.id, {
        component,
        spanSize: smallestSpanForComponent,
      });
    }
  }

  const ranked = [...candidates.values()].sort((left, right) => {
    if (left.spanSize !== right.spanSize) {
      return left.spanSize - right.spanSize;
    }
    return left.component.id.localeCompare(right.component.id);
  });

  const best = ranked[0];
  if (!best) {
    return undefined;
  }
  if (ranked.length >= 2 && ranked[1]!.spanSize === best.spanSize) {
    return undefined;
  }

  return best.component;
}

function componentsInSameFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
): DetectedComponent[] {
  const normalizedPath = normalizeEvidencePath(evidence.filePath);
  const matches: DetectedComponent[] = [];
  const seen = new Set<string>();

  for (const component of components) {
    if (!component.sourceLocations?.length || seen.has(component.id)) {
      continue;
    }
    const inFile = component.sourceLocations.some(
      (location) => normalizeEvidencePath(location.filePath) === normalizedPath,
    );
    if (inFile) {
      seen.add(component.id);
      matches.push(component);
    }
  }

  return matches;
}

function lineDistanceToLocation(
  evidence: EvidenceSpan,
  location: SourceLocation,
): number {
  if (evidence.startLine < location.startLine) {
    return location.startLine - evidence.startLine;
  }
  if (evidence.startLine > location.endLine) {
    return evidence.startLine - location.endLine;
  }
  return 0;
}

function resolveNearestSpanInFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  preferredSubTypes: string[] = [],
): DetectedComponent | undefined {
  const normalizedPath = normalizeEvidencePath(evidence.filePath);
  const ranked: Array<{ component: DetectedComponent; distance: number }> = [];

  for (const component of components) {
    if (!component.sourceLocations?.length) {
      continue;
    }

    let bestDistance: number | undefined;
    for (const location of component.sourceLocations) {
      if (normalizeEvidencePath(location.filePath) !== normalizedPath) {
        continue;
      }
      const distance = lineDistanceToLocation(evidence, location);
      if (bestDistance === undefined || distance < bestDistance) {
        bestDistance = distance;
      }
    }

    if (bestDistance !== undefined) {
      ranked.push({ component, distance: bestDistance });
    }
  }

  ranked.sort((left, right) => {
    if (left.distance !== right.distance) {
      return left.distance - right.distance;
    }
    return left.component.id.localeCompare(right.component.id);
  });

  const best = ranked[0];
  if (!best) {
    return undefined;
  }

  const tied = ranked.filter((entry) => entry.distance === best.distance);
  if (tied.length === 1) {
    return best.component;
  }

  for (const subType of preferredSubTypes) {
    const preferred = tied.filter((entry) => entry.component.subType === subType);
    if (preferred.length === 1) {
      return preferred[0]!.component;
    }
    if (subType === "customer") {
      const customerActors = tied.filter(
        (entry) => entry.component.type === "actor" && entry.component.subType === "customer",
      );
      if (customerActors.length === 1) {
        return customerActors[0]!.component;
      }
    }
  }

  return undefined;
}

/**
 * Sub types that probably own the evidence, in order of preference. The component-resolution
 * rules name them from the code and the path; the flow type adds its own between the two stages.
 */
function inferPreferredSubTypes(
  flowType: DataFlowType | undefined,
  span: string,
  contextSpan: string,
  filePath?: string,
): string[] {
  const text = `${span}\n${contextSpan}`;
  const pack = getRuleEngine().pack("component-resolution", "subtype_preference");
  const preferred: string[] = [];
  const add = (stage: (outcome: { after_flow_type: boolean }) => boolean): void => {
    for (const rule of pack.rules) {
      if (!stage(rule.outcome)) continue;
      const subject = rule.outcome.on === "path" ? (filePath ? normalizeEvidencePath(filePath) : undefined) : text;
      if (subject === undefined || !pack.firstStringIn([rule], subject)) continue;
      if (rule.outcome.first) preferred.unshift(rule.outcome.prefer);
      else preferred.push(rule.outcome.prefer);
    }
  };
  add((outcome) => !outcome.after_flow_type);
  if (flowType === "database_query") {
    preferred.push("database");
  }
  if (flowType === "api_call") {
    preferred.push("api");
  }
  add((outcome) => outcome.after_flow_type);

  return [...new Set(preferred)];
}

function resolveDirectoryWithPreference(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  preferredSubTypes: string[],
  span: string,
  contextSpan: string,
): DetectedComponent | undefined {
  if (!hasStrongTransformationOnSpan(span, contextSpan)) {
    return undefined;
  }

  const directory = directoryOf(evidence.filePath);
  if (!directory) {
    return undefined;
  }

  const inDirectory = components.filter((component) =>
    component.sourceLocations?.some(
      (location) => directoryOf(location.filePath) === directory,
    ),
  );
  if (inDirectory.length === 0) {
    return undefined;
  }

  for (const subType of preferredSubTypes) {
    const matches = inDirectory.filter((component) => component.subType === subType);
    if (matches.length === 1) {
      return matches[0];
    }
  }

  return undefined;
}

function directoryOf(filePath: string): string {
  const normalized = normalizeEvidencePath(filePath);
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(0, slash) : "";
}

function resolveRailsModelFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  preferredSubTypes: string[] = [],
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "rails_model_file")) {
    return undefined;
  }

  const strict = resolveStrictOverlap(components, evidence);
  if (strict) {
    return strict;
  }

  const nearest = resolveNearestSpanInFile(components, evidence, preferredSubTypes);
  if (nearest) {
    return nearest;
  }

  const subtypePreference = ["customer", "database", "actor", ...preferredSubTypes];
  for (const subType of [...new Set(subtypePreference)]) {
    const sameFile = componentsInSameFile(components, evidence).filter(
      (component) => component.subType === subType,
    );
    if (sameFile.length === 1) {
      return sameFile[0];
    }
  }

  return undefined;
}

function resolveRailsInitializerFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  span: string,
  contextSpan: string,
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "rails_initializer_file")) {
    return undefined;
  }

  if (!hasStructureSignal(`${span}\n${contextSpan}`, "rails_initializer_evidence")) {
    return undefined;
  }

  const strict = resolveStrictOverlap(components, evidence);
  if (strict) {
    return strict;
  }

  const nearest = resolveNearestSpanInFile(components, evidence, ["auth_service"]);
  if (nearest) {
    return nearest;
  }

  const authInFile = componentsInSameFile(components, evidence).filter(
    (component) => component.subType === "auth_service",
  );
  if (authInFile.length === 1) {
    return authInFile[0];
  }

  return undefined;
}

function pathModuleHint(filePath: string): string | undefined {
  return sourcePaths().value(normalizeEvidencePath(filePath), "module_hint")?.toLowerCase();
}

function resolveModuleHintComponent(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  preferredSubTypes: string[],
): DetectedComponent | undefined {
  const hint = pathModuleHint(evidence.filePath);
  if (!hint) {
    return undefined;
  }

  const candidates = components.filter((component) => {
    const nameKey = component.name.toLowerCase();
    const idKey = component.id.toLowerCase();
    const matchesHint =
      nameKey.includes(hint) ||
      idKey.includes(hint) ||
      component.sourceLocations?.some((location) =>
        normalizeEvidencePath(location.filePath).toLowerCase().includes(hint),
      );
    if (!matchesHint) {
      return false;
    }
    if (preferredSubTypes.length === 0) {
      return true;
    }
    return preferredSubTypes.includes(component.subType ?? "");
  });

  if (candidates.length === 1) {
    return candidates[0];
  }

  return undefined;
}

function resolvePhpControllerFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "php_controller_file")) {
    return undefined;
  }

  const apiComponents = componentsInSameFile(components, evidence).filter(
    (component) => component.subType === "api",
  );
  if (apiComponents.length === 1) {
    return apiComponents[0];
  }

  return resolveNearestSpanInFile(components, evidence, ["api"]);
}

function resolveTypeScriptAuthEvidenceFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "ts_auth_evidence_file")) {
    return undefined;
  }

  const authInFile = componentsInSameFile(components, evidence).filter(
    (component) => component.subType === "auth_service",
  );
  if (authInFile.length === 1) {
    return authInFile[0];
  }

  const nearest = resolveNearestSpanInFile(components, evidence, ["auth_service"]);
  if (nearest) {
    return nearest;
  }

  const authComponents = components.filter(
    (component) => component.subType === "auth_service",
  );
  if (authComponents.length === 1) {
    return authComponents[0];
  }

  return undefined;
}

function resolveTypeScriptServiceFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "ts_service_file")) {
    return undefined;
  }

  const servicesInFile = componentsInSameFile(components, evidence).filter(
    (component) =>
      component.subType === "service" || component.subType === "auth_service",
  );
  if (servicesInFile.length === 1) {
    return servicesInFile[0];
  }

  const nearest = resolveNearestSpanInFile(servicesInFile, evidence, [
    "service",
    "auth_service",
  ]);
  if (nearest) {
    return nearest;
  }

  const serviceComponents = components.filter(
    (component) => component.subType === "service",
  );
  if (serviceComponents.length === 1) {
    return serviceComponents[0];
  }

  return undefined;
}

function resolveThirdPartyWebhookRoute(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  span: string,
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "route_config_file")) {
    return undefined;
  }

  const webhookVendor = signalsOf("flow-structure").value(span, "webhook_vendor");
  if (!webhookVendor) {
    return undefined;
  }

  const vendor = webhookVendor.toLowerCase();
  const strict = resolveStrictOverlap(components, evidence);
  if (strict && strict.type === "third_party") {
    return strict;
  }

  const sameFileCandidates = componentsInSameFile(components, evidence).filter((component) => {
    if (component.type !== "third_party") {
      return false;
    }
    const serviceName = String(component.properties?.serviceName ?? "").toLowerCase();
    const vendorProp = String(component.properties?.vendor ?? "").toLowerCase();
    const name = component.name.toLowerCase();
    return serviceName === vendor || vendorProp === vendor || name.includes(vendor);
  });

  if (sameFileCandidates.length === 1) {
    return sameFileCandidates[0];
  }
  if (sameFileCandidates.length > 1) {
    const nearest = resolveNearestSpanInFile(sameFileCandidates, evidence, [
      "email_provider",
      "saas_service",
    ]);
    if (nearest) {
      return nearest;
    }
  }

  const globalCandidates = components.filter((component) => {
    if (component.type !== "third_party") {
      return false;
    }
    const serviceName = String(component.properties?.serviceName ?? "").toLowerCase();
    const vendorProp = String(component.properties?.vendor ?? "").toLowerCase();
    const name = component.name.toLowerCase();
    return serviceName === vendor || vendorProp === vendor || name.includes(vendor);
  });
  if (globalCandidates.length === 1) {
    return globalCandidates[0];
  }
  const nearestGlobal = resolveNearestSpanInFile(globalCandidates, evidence, [
    "email_provider",
    "saas_service",
  ]);
  if (nearestGlobal) {
    return nearestGlobal;
  }

  return undefined;
}

function resolveConfigRouteFile(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  span: string,
  preferredSubTypes: string[] = ["api"],
): DetectedComponent | undefined {
  if (!sourcePaths().has(normalizeEvidencePath(evidence.filePath), "route_config_file")) {
    return undefined;
  }

  const webhookRoute = resolveThirdPartyWebhookRoute(components, evidence, span);
  if (webhookRoute) {
    return webhookRoute;
  }

  if (hasStructureSignal(span, "webhook_vendor")) {
    const overlapping = componentsInSameFile(components, evidence).filter((component) =>
      component.sourceLocations?.some((location) => spansOverlap(evidence, location)),
    );
    const nearestWebhook = resolveNearestSpanInFile(overlapping, evidence, [
      "email_provider",
      "api",
      "third_party",
    ]);
    if (nearestWebhook) {
      return nearestWebhook;
    }
  }

  const strict = resolveStrictOverlap(components, evidence);
  if (strict) {
    return strict;
  }

  const overlapping = componentsInSameFile(components, evidence).filter(
    (component) =>
      component.sourceLocations?.some((location) => spansOverlap(evidence, location)),
  );
  if (overlapping.length === 1) {
    return overlapping[0];
  }

  const nearest = resolveNearestSpanInFile(components, evidence, preferredSubTypes);
  if (nearest) {
    return nearest;
  }

  const apiComponents = componentsInSameFile(components, evidence).filter(
    (component) => component.subType === "api",
  );
  if (apiComponents.length === 1) {
    return apiComponents[0];
  }

  return resolveModuleHintComponent(components, evidence, preferredSubTypes);
}

function resolveSameFileWithPreference(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  preferredSubTypes: string[],
): DetectedComponent | undefined {
  const sameFile = componentsInSameFile(components, evidence);
  if (sameFile.length === 1) {
    return sameFile[0];
  }
  if (sameFile.length === 0) {
    return undefined;
  }

  for (const subType of preferredSubTypes) {
    const matches = sameFile.filter((component) => component.subType === subType);
    if (matches.length === 1) {
      return matches[0];
    }
  }

  return undefined;
}

/**
 * Resolve the single best component owner for an evidence span.
 * Returns undefined when no component overlaps or multiple equally tight matches exist.
 */
export function resolveComponentForEvidence(
  components: DetectedComponent[],
  evidence: EvidenceSpan,
  options: ResolveComponentOptions = {},
): DetectedComponent | undefined {
  const span = options.span ?? "";
  const contextSpan = options.contextSpan ?? "";
  const preferredSubTypes = inferPreferredSubTypes(
    options.flowType,
    span,
    contextSpan,
    evidence.filePath,
  );

  const phpController = resolvePhpControllerFile(components, evidence);
  if (phpController) {
    return phpController;
  }

  const tsAuthFile = resolveTypeScriptAuthEvidenceFile(components, evidence);
  if (tsAuthFile) {
    return tsAuthFile;
  }

  const tsServiceFile = resolveTypeScriptServiceFile(components, evidence);
  if (tsServiceFile) {
    return tsServiceFile;
  }

  const configRoute = resolveConfigRouteFile(
    components,
    evidence,
    span,
    preferredSubTypes,
  );
  if (configRoute) {
    return configRoute;
  }

  const railsInitializer = resolveRailsInitializerFile(
    components,
    evidence,
    span,
    contextSpan,
  );
  if (railsInitializer) {
    return railsInitializer;
  }

  const railsModel = resolveRailsModelFile(components, evidence, preferredSubTypes);
  if (railsModel) {
    return railsModel;
  }

  const strict = resolveStrictOverlap(components, evidence);
  if (strict) {
    return strict;
  }

  const sameFile = resolveSameFileWithPreference(
    components,
    evidence,
    preferredSubTypes,
  );
  if (sameFile) {
    return sameFile;
  }

  return resolveDirectoryWithPreference(
    components,
    evidence,
    preferredSubTypes,
    span,
    contextSpan,
  );
}
