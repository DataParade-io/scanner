import path from "node:path";

import type { DetectedComponent } from "../core/types/component";
import type { DetectedDataFlow } from "../core/types/data-flow";
import type { RawFinding } from "../core/types/detection";
import type { FileInfo } from "../core/types/file";
import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import {
  FRONTEND_RUNTIME_FILE_EXTENSIONS,
  FRONTEND_RUNTIME_PATH_MARKERS,
  NON_RUNTIME_METADATA_EXTENSIONS,
  NON_RUNTIME_METADATA_FILE_NAMES,
} from "../patterns/flow-source-patterns";
import { buildFlow, flowTypeForExternalApi } from "./flow-builder";
import {
  findSectionApiNode,
  findSourceComponent,
  getSectionIdFromComponent,
  getSectionIdFromFinding,
  sectionIdForFile,
} from "./source-resolution";
import {
  buildImportAdjacency,
  buildKnownPathsSet,
  normalizeProjectPath,
} from "./import-graph";
import { findSourceComponentForExternalApiCall } from "./source-attribution";
import {
  findMergedHttpApiSurfaceComponent,
  findTargetActorComponent,
  findTargetAssetForRoute,
  findTargetDatabaseComponent,
  findTargetThirdPartyComponent,
} from "./target-matching";
import { detectInternalFetchCalls } from "./internal-fetch";
import { detectIntraComponentLineage, isCommentLine, isTestFile } from "./intra-component-lineage";
import { resolveDataAccessCaller } from "./data-access-endpoints";
import { THIRD_PARTY_CALL_REASON } from "./dedupe";
import { detectVendorClientCalls, isImportFinding, isPartOfAnotherRequest, isRequestFinding } from "./vendor-client-calls";
import { detectRequestInputFlows } from "./request-input-flows";
import { signalsOf } from "./rule-signals";
import { appendTerraformDataFlows } from "./terraform-flows";
import { resolveAuthMiddlewareTarget } from "./auth-middleware-target";
import { findApplicationHubForFlows } from "./application-hub";
import {
  isOrganizationOwnedExternalApiFinding,
  normalizeOrganizationDomains,
} from "../classifier/external-url-third-party";

export interface DetectDataFlowsOptions {
  organizationDomains?: readonly string[];
}

function linkServiceStackClientCall(
  finding: RawFinding,
  requestType: string,
  findings: RawFinding[],
  components: DetectedComponent[],
  sourceComponent: DetectedComponent,
  index: number,
): DetectedDataFlow | undefined {
  const route = findings.find(
    (candidate) =>
      candidate.pattern === "express_route" &&
      candidate.properties?.framework === "servicestack" &&
      candidate.properties?.requestType === requestType,
  );
  if (!route) return undefined;

  const routeFile = (route.location?.filePath ?? "").replace(/\\/g, "/");
  const routeLine = route.location?.startLine;
  const target =
    components.find((component) => {
      if (component.type !== "asset" || component.subType !== "api")
        return false;
      return component.sourceLocations.some((loc) => {
        const locFile = loc.filePath.replace(/\\/g, "/");
        return locFile === routeFile && loc.startLine === routeLine;
      });
    }) ??
    components.find((component) => {
      if (component.type !== "asset" || component.subType !== "api")
        return false;
      if (component.properties?.sourceContext === "dependency_manifest")
        return false;
      return (
        typeof route.properties?.section_id === "string" &&
        component.properties?.section_id === route.properties.section_id
      );
    });
  if (!target || target.id === sourceComponent.id) return undefined;

  const methods = route.properties?.httpMethods;
  const method = Array.isArray(methods)
    ? methods.find((value) => typeof value === "string")
    : undefined;
  const routePath =
    typeof route.properties?.path === "string"
      ? route.properties.path
      : undefined;
  const flow = buildFlow(
    sourceComponent.id,
    target.id,
    "api_call",
    {
      ...finding,
      properties: {
        ...finding.properties,
        ...(typeof method === "string" ? { httpMethod: method } : {}),
        ...(routePath ? { url: routePath } : {}),
      },
    },
    index,
    sourceComponent,
    target,
  );
  flow.targetScopeReason = "servicestack-client-call";
  return flow;
}

function isManifestOrNonRuntimeMetadataFile(normalizedPath: string): boolean {
  const fileName = path.posix.basename(normalizedPath).toLowerCase();
  if (NON_RUNTIME_METADATA_FILE_NAMES.has(fileName)) return true;
  return NON_RUNTIME_METADATA_EXTENSIONS.some((ext) => fileName.endsWith(ext));
}

function isClearlyFrontendRuntimeFile(normalizedPath: string): boolean {
  const p = normalizedPath.toLowerCase();
  if (p.includes("/app/api/")) return false;
  if (FRONTEND_RUNTIME_PATH_MARKERS.some((marker) => p.includes(marker)))
    return true;
  return FRONTEND_RUNTIME_FILE_EXTENSIONS.some((ext) => p.endsWith(ext));
}

function isLikelyRouteHandlerFile(normalizedPath: string): boolean {
  const p = normalizedPath.toLowerCase();
  return signalsOf("detector-signals").has(p, "route_handler_path_marker", "route_handler_file_suffix");
}

/**
 * Leaves one flow for each request. A line that calls a helper gives way to the request in the helper,
 * which then also carries the data that the line passes. An import, or another part of a request, gives
 * way to any request to the same target. Mutates the flows.
 */
function dropFlowsBesideRequests(
  flows: DetectedDataFlow[],
  importFlows: ReadonlySet<DetectedDataFlow>,
  partFlows: ReadonlySet<DetectedDataFlow>,
  helperCallFlows: ReadonlyMap<DetectedDataFlow, readonly string[]>,
): void {
  if (importFlows.size + partFlows.size + helperCallFlows.size === 0) return;
  const requests = flows.filter((flow) => flow.targetScopeReason === THIRD_PARTY_CALL_REASON && !partFlows.has(flow) && !helperCallFlows.has(flow));
  const requestsByPlace = new Map<string, DetectedDataFlow[]>();
  for (const flow of requests) {
    const place = `${normalizeProjectPath(flow.sourceLocation?.filePath ?? "")}:${flow.sourceLocation?.startLine}`;
    requestsByPlace.set(place, [...(requestsByPlace.get(place) ?? []), flow]);
  }

  const dropped = new Set<DetectedDataFlow>();
  for (const [flow, places] of helperCallFlows) {
    const file = normalizeProjectPath(flow.sourceLocation?.filePath ?? "");
    for (const place of places) {
      const atPlace = requestsByPlace.get(place) ?? [];
      const sameTarget = atPlace.filter((request) => request.targetComponentId === flow.targetComponentId);
      // In one file the request is resolved from its callers, so it stands for them even when the path that a
      // caller adds names another service of the same host. A helper of another file does not know its callers.
      const standsFor = sameTarget.length > 0 ? sameTarget : place.startsWith(`${file}:`) ? atPlace : [];
      for (const request of standsFor) {
        dropped.add(flow);
        if (flow.sourceLocation) {
          const { filePath, startLine, endLine } = flow.sourceLocation;
          request.callerLocations = [...(request.callerLocations ?? []), { filePath, startLine, endLine }];
        }
      }
    }
  }

  const calls = [...requests, ...[...helperCallFlows.keys()].filter((flow) => !dropped.has(flow) && !partFlows.has(flow))];
  const called = new Set(calls.map((flow) => `${flow.sourceComponentId}\t${flow.targetComponentId}`));
  const calledTargets = new Set(calls.map((flow) => flow.targetComponentId));
  for (const flow of importFlows) if (called.has(`${flow.sourceComponentId}\t${flow.targetComponentId}`)) dropped.add(flow);
  for (const flow of partFlows) if (calledTargets.has(flow.targetComponentId)) dropped.add(flow);
  const kept = flows.filter((flow) => !dropped.has(flow));
  flows.splice(0, flows.length, ...kept);
}

/**
 * Build raw data flows from findings/components/files.
 *
 * This module is intentionally orchestration-focused: heavy matching/parsing logic
 * lives in focused helpers (`source-*`, `target-matching`, `import-graph`,
 * `internal-fetch`, `flow-builder`).
 *
 * Note: structural post-processing (dedupe/rewire/ensure actor flow) is handled
 * outside this function.
 */
export function detectDataFlows(
  files: FileInfo[],
  components: DetectedComponent[],
  findings: RawFinding[],
  sections?: ServiceSection[],
  options?: DetectDataFlowsOptions,
): DetectedDataFlow[] {
  const organizationDomains = normalizeOrganizationDomains(
    options?.organizationDomains,
  );
  const defaultSource = findSourceComponent(components);
  if (!defaultSource) return [];

  const sourceBySectionId = new Map<string, DetectedComponent | undefined>();

  const getSourceForFinding = (finding: RawFinding): DetectedComponent => {
    const findingSectionId = getSectionIdFromFinding(finding);
    const key = findingSectionId ?? "__global__";

    if (sourceBySectionId.has(key)) {
      return sourceBySectionId.get(key) ?? defaultSource;
    }

    const resolved = findSourceComponent(components, findingSectionId);
    sourceBySectionId.set(key, resolved);
    return resolved ?? defaultSource;
  };

  const hasFiles = files.length > 0;
  const knownPaths = hasFiles ? buildKnownPathsSet(files) : new Set<string>();
  const importGraph = hasFiles
    ? buildImportAdjacency(files, knownPaths)
    : new Map<string, Set<string>>();

  const flows: DetectedDataFlow[] = [];
  let flowIndex = 0;

  // The calls on the client of a vendor's SDK, next to the findings that cite its import.
  const clientCalls = new Set(detectVendorClientCalls(files, findings, { isTestFile, isCommentLine }));
  const fileByPath = new Map(files.map((file) => [normalizeProjectPath(file.path), file]));
  const importFlows = new Set<DetectedDataFlow>();
  // Lines that are a part of a request at another line.
  const partFlows = new Set<DetectedDataFlow>();
  // Lines that call a helper, with the places where the helper makes the request.
  const helperCallFlows = new Map<DetectedDataFlow, string[]>();

  for (const finding of [...findings, ...clientCalls]) {
    const sourceComponent = getSourceForFinding(finding);
    const findingSectionId = getSectionIdFromFinding(finding);
    const sectionApiSource =
      findSectionApiNode(components, findingSectionId) ?? sourceComponent;

    if (finding.pattern === "database_connection") {
      const target = findTargetDatabaseComponent(finding, components);
      // A file that imports a job queue can be the worker that the queue calls. The lines that put work
      // on the queue are flows of their own (`queue_call`), so the import alone is not one.
      const isQueueImport = target?.subType === "message_queue" && isImportFinding(finding, fileByPath.get(normalizeProjectPath(finding.location?.filePath ?? "")));
      if (target && !isQueueImport) {
        const flow = buildFlow(
          sourceComponent.id,
          target.id,
          "database_query",
          finding,
          ++flowIndex,
          sourceComponent,
          target,
        );
        flows.push(flow);
      }
      continue;
    }

    if (finding.properties?.link === "servicestack_request") {
      const requestType = finding.properties.requestType;
      if (typeof requestType === "string" && requestType.trim()) {
        const linked = linkServiceStackClientCall(
          finding,
          requestType,
          findings,
          components,
          sourceComponent,
          ++flowIndex,
        );
        if (linked) flows.push(linked);
      }
      continue;
    }

    if (finding.pattern === "external_api_call") {
      if (isOrganizationOwnedExternalApiFinding(finding, organizationDomains)) {
        continue;
      }
      const target = findTargetThirdPartyComponent(finding, components);
      if (target) {
        const normalizedFindingPath = normalizeProjectPath(
          finding.location?.filePath ?? "",
        );
        if (
          normalizedFindingPath &&
          isManifestOrNonRuntimeMetadataFile(normalizedFindingPath)
        ) {
          continue;
        }

        let flowSource = findSourceComponentForExternalApiCall(
          finding,
          components,
          sourceComponent,
          files,
          importGraph,
          knownPaths,
        );
        if (sectionApiSource && sectionApiSource.id !== sourceComponent.id) {
          if (isClearlyFrontendRuntimeFile(normalizedFindingPath)) {
            flowSource = sourceComponent;
          } else if (
            isLikelyRouteHandlerFile(normalizedFindingPath) ||
            flowSource.id === sourceComponent.id
          ) {
            // Prefer API source for backend/route evidence or ambiguous
            // non-frontend sources.
            flowSource = sectionApiSource;
          }
        }

        const isCall = clientCalls.has(finding) || (isRequestFinding(finding) && finding.location !== undefined);
        if (isCall && !isClearlyFrontendRuntimeFile(normalizedFindingPath)) {
          // The caller of a request is the component whose code makes it, as for a data-access call.
          const line = finding.location!.startLine;
          const caller = resolveDataAccessCaller(components, {
            filePath: normalizedFindingPath,
            line,
            scopeStartLine: line,
            scopeEndLine: line,
            sectionId: sectionIdForFile(sections, normalizedFindingPath),
          });
          if (caller && getSectionIdFromComponent(caller) === getSectionIdFromComponent(flowSource)) flowSource = caller;
        }

        const flowType = flowTypeForExternalApi(finding);
        const flow = buildFlow(
          flowSource.id,
          target.id,
          flowType,
          finding,
          ++flowIndex,
          flowSource,
          target,
        );
        if (isCall) flow.targetScopeReason = THIRD_PARTY_CALL_REASON;
        const requestAt = finding.properties?.requestAt;
        if (Array.isArray(requestAt)) helperCallFlows.set(flow, requestAt.map(String));
        if (finding.properties?.partOfRequest === true || isPartOfAnotherRequest(finding, findings)) partFlows.add(flow);
        else if (!isCall && (finding.declaredDependency || isImportFinding(finding, fileByPath.get(normalizedFindingPath)))) importFlows.add(flow);
        flows.push(flow);
      }
      continue;
    }

    if (finding.pattern === "auth_middleware") {
      const target = resolveAuthMiddlewareTarget(finding, components);
      const authSource =
        findApplicationHubForFlows(components, findingSectionId) ??
        sectionApiSource ??
        sourceComponent;
      if (target && authSource && target.id !== authSource.id) {
        flows.push(
          buildFlow(
            authSource.id,
            target.id,
            "api_call",
            finding,
            ++flowIndex,
            authSource,
            target,
          ),
        );
      }
      continue;
    }

    if (finding.pattern === "express_route") {
      let target = findTargetAssetForRoute(
        finding,
        components,
        sectionApiSource,
      );
      if (!target) {
        target = findMergedHttpApiSurfaceComponent(
          components,
          sectionApiSource,
        );
      }
      if (target) {
        const flow = buildFlow(
          sectionApiSource.id,
          target.id,
          "api_call",
          finding,
          ++flowIndex,
          sectionApiSource,
          target,
        );
        flows.push(flow);
      }
      continue;
    }

    if (
      finding.pattern === "web_actor" ||
      finding.pattern === "service_actor"
    ) {
      const target = findTargetActorComponent(finding, components);
      if (target) {
        const flow = buildFlow(
          target.id,
          sourceComponent.id,
          "api_call",
          finding,
          ++flowIndex,
          target,
          sourceComponent,
        );
        flows.push(flow);
      }
    }
  }

  dropFlowsBesideRequests(flows, importFlows, partFlows, helperCallFlows);

  const internal = detectInternalFetchCalls(
    files,
    components,
    defaultSource,
    flowIndex,
    sections,
  );
  flows.push(...internal.flows);
  flowIndex = internal.nextIndex;

  const terraformAppend = appendTerraformDataFlows(components, flowIndex);
  flows.push(...terraformAppend.flows);
  flowIndex = terraformAppend.nextIndex;

  const intra = detectIntraComponentLineage(files, components, flowIndex, sections);
  flows.push(...intra.flows);
  flowIndex = intra.nextIndex;

  // Personal data that a person sends in a request.
  const requestInput = detectRequestInputFlows(files, components, flowIndex, { sections, isTestFile, isCommentLine });
  flows.push(...requestInput.flows);
  flowIndex = requestInput.nextIndex;

  // Provider → Terraform resource edges (and managed-service topology) are
  // applied in applyDeterministicInferenceFallbacks (same pass as TS SDK).

  // Ensure section API nodes are visibly connected from the section main app.
  const existingFlowKeys = new Set(
    flows.map(
      (f) => `${f.sourceComponentId}::${f.targetComponentId}::${f.type}`,
    ),
  );
  for (const component of components) {
    if (
      component.type !== "asset" ||
      component.subType !== "api" ||
      (component.properties?.isSectionApiNode !== true &&
        component.properties?.isSectionApiNode !== "true")
    ) {
      continue;
    }

    const sectionId = getSectionIdFromComponent(component);
    const mainApp = components.find(
      (c) =>
        c.type === "asset" &&
        getSectionIdFromComponent(c) === sectionId &&
        (c.properties?.isMainApplication === true ||
          c.properties?.isMainApplication === "true"),
    );
    if (!mainApp) continue;
    if (mainApp.id === component.id) continue;

    const key = `${mainApp.id}::${component.id}::api_call`;
    if (existingFlowKeys.has(key)) continue;
    existingFlowKeys.add(key);

    flowIndex += 1;
    flows.push({
      id: `flow_${flowIndex}`,
      sourceComponentId: mainApp.id,
      targetComponentId: component.id,
      type: "api_call",
      confidence: 1,
      targetScope: "local",
      targetScopeConfidence: "high",
      targetScopeReason: "main-to-section-api",
      relationship: "exposes",
    });
  }

  return flows;
}
