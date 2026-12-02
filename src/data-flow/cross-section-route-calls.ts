import type { DetectedComponent } from "../core/types/component";
import type { DetectedDataFlow } from "../core/types/data-flow";
import type { FileInfo, SourceLocation } from "../core/types/file";
import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import { findApplicationHubForFlows } from "./application-hub";

/**
 * Calls from one workspace section to another section's HTTP API (DATAP-968).
 *
 * A monorepo's frontend and CLI reach the backend through a base URL read from the
 * environment, so the host names no destination. The path does: when a client builds
 * `${apiBaseUrl}/api/scans/cli/upload` and another section declares that route, the
 * call is an internal edge between the two sections, with the call sites as evidence.
 * Nothing is drawn without a declared route on the other side.
 */

export const CROSS_SECTION_ROUTE_MATCH_REASON = "cross-section-route-match";

type RoutePathSegment = { literal: string } | { parameter: true };

interface DeclaredHttpRoute {
  sectionId: string;
  method?: string;
  pathSegments: RoutePathSegment[];
}

interface ClientCallWithLiteralPath {
  sectionId: string;
  method?: string;
  pathSegments: RoutePathSegment[];
  location: SourceLocation;
}

const SOURCE_LANGUAGES_WITH_HTTP_CLIENTS = new Set(["typescript", "javascript"]);
const TEST_OR_FIXTURE_PATH = /(?:^|\/)(?:__tests__|__mocks__|tests?|fixtures?|e2e)\/|\.(?:spec|test|stories)\.[cm]?[jt]sx?$/i;
const NEST_GLOBAL_PREFIX = /\bsetGlobalPrefix\(\s*['"`]([^'"`]*)['"`]/;
const NEST_CONTROLLER_DECORATOR =
  /@Controller\(\s*(?:['"`]([^'"`]*)['"`]|\{[^}]*?\bpath\s*:\s*['"`]([^'"`]*)['"`][^}]*\}|\{[^}]*\})?\s*\)/g;
const NEST_METHOD_DECORATOR = /@(Get|Post|Put|Patch|Delete|All|Head|Options)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g;
const EXPRESS_STYLE_ROUTE = /\b(?:app|router|server|api)\.(get|post|put|patch|delete|all)\(\s*['"`](\/[^'"`]*)['"`]/g;
const TEMPLATE_LITERAL_STARTING_WITH_EXPRESSION = /`\$\{([^}`]+)\}((?:\$\{[^}`]*\}|[^`$]|\$(?!\{))*)`/g;
const BASE_URL_EXPRESSION_NAME = /url|api|base|host|origin|endpoint|server/i;
const FILE_LEVEL_STRING_CONSTANT = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*string\s*)?=\s*['"`]([^'"`$]*)['"`]/g;
const HTTP_METHOD_NEAR_CALL = /\bmethod\s*:\s*['"`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)['"`]/i;
const CHARACTERS_AFTER_CALL_SEARCHED_FOR_METHOD = 400;
const MINIMUM_MATCHING_LITERAL_SEGMENTS = 2;
const ROUTES_NAMED_IN_DESCRIPTION = 5;

export function sectionIdForFilePath(filePath: string, sections: readonly ServiceSection[]): string | undefined {
  let bestSection: ServiceSection | undefined;
  for (const section of sections) {
    if (!section.sectionDir) continue;
    if (filePath !== section.sectionDir && !filePath.startsWith(`${section.sectionDir}/`)) continue;
    if (!bestSection || section.sectionDir.length > bestSection.sectionDir.length) bestSection = section;
  }
  return (bestSection ?? sections.find((section) => section.id === "root"))?.id;
}

function routePathSegmentsFromDeclaredPath(...pathParts: Array<string | undefined>): RoutePathSegment[] {
  return pathParts
    .flatMap((pathPart) => (pathPart ?? "").split("/"))
    .filter((segment) => segment.length > 0)
    .map((segment) => (segment.startsWith(":") || segment === "*" ? { parameter: true as const } : { literal: segment }));
}

function lineNumberAtOffset(content: string, offset: number): number {
  let lineNumber = 1;
  for (let index = 0; index < offset; index += 1) if (content.charCodeAt(index) === 10) lineNumber += 1;
  return lineNumber;
}

function collectNestRoutesInFile(content: string, sectionId: string, globalPrefix: string | undefined): DeclaredHttpRoute[] {
  const controllerDecorators = [...content.matchAll(NEST_CONTROLLER_DECORATOR)];
  if (controllerDecorators.length === 0) return [];
  const routes: DeclaredHttpRoute[] = [];
  for (const methodDecorator of content.matchAll(NEST_METHOD_DECORATOR)) {
    const owningController = controllerDecorators.filter((controller) => (controller.index ?? 0) < (methodDecorator.index ?? 0)).pop();
    if (!owningController) continue;
    const controllerPath = owningController[1] ?? owningController[2];
    routes.push({
      sectionId,
      method: methodDecorator[1].toUpperCase() === "ALL" ? undefined : methodDecorator[1].toUpperCase(),
      pathSegments: routePathSegmentsFromDeclaredPath(globalPrefix, controllerPath, methodDecorator[2]),
    });
  }
  return routes;
}

function collectExpressStyleRoutesInFile(content: string, sectionId: string): DeclaredHttpRoute[] {
  return [...content.matchAll(EXPRESS_STYLE_ROUTE)].map((routeDeclaration) => ({
    sectionId,
    method: routeDeclaration[1].toUpperCase() === "ALL" ? undefined : routeDeclaration[1].toUpperCase(),
    pathSegments: routePathSegmentsFromDeclaredPath(routeDeclaration[2]),
  }));
}

function collectFileLevelStringConstants(content: string): Map<string, string> {
  const constants = new Map<string, string>();
  for (const declaration of content.matchAll(FILE_LEVEL_STRING_CONSTANT)) constants.set(declaration[1], declaration[2]);
  return constants;
}

function substituteKnownPathConstants(templateRest: string, fileLevelStringConstants: Map<string, string>): string {
  return templateRest.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (expression, identifier: string) => {
    const constantValue = fileLevelStringConstants.get(identifier);
    return constantValue !== undefined && constantValue.startsWith("/") ? constantValue : expression;
  });
}

function routePathSegmentsFromClientTemplate(templatePath: string): RoutePathSegment[] | undefined {
  const pathWithoutQuery = templatePath.split("?")[0] ?? "";
  if (!pathWithoutQuery.startsWith("/")) return undefined;
  const rawSegments = pathWithoutQuery.split("/").filter((segment) => segment.length > 0);
  const segments: RoutePathSegment[] = [];
  for (const [segmentIndex, rawSegment] of rawSegments.entries()) {
    if (!rawSegment.includes("${")) {
      segments.push({ literal: rawSegment });
      continue;
    }
    const literalBeforeExpression = rawSegment.slice(0, rawSegment.indexOf("${"));
    const isLastSegment = segmentIndex === rawSegments.length - 1;
    if (isLastSegment && literalBeforeExpression.length > 0) segments.push({ literal: literalBeforeExpression });
    else segments.push({ parameter: true });
  }
  return segments;
}

function collectClientCallsInFile(file: FileInfo, sectionId: string): ClientCallWithLiteralPath[] {
  const content = file.content ?? "";
  if (!content.includes("`${")) return [];
  const fileLevelStringConstants = collectFileLevelStringConstants(content);
  const lines = content.split(/\r?\n/);
  const calls: ClientCallWithLiteralPath[] = [];
  for (const templateLiteral of content.matchAll(TEMPLATE_LITERAL_STARTING_WITH_EXPRESSION)) {
    const baseExpression = templateLiteral[1];
    if (!BASE_URL_EXPRESSION_NAME.test(baseExpression)) continue;
    const pathSegments = routePathSegmentsFromClientTemplate(substituteKnownPathConstants(templateLiteral[2], fileLevelStringConstants));
    if (!pathSegments || pathSegments.length === 0) continue;
    const offset = templateLiteral.index ?? 0;
    const textAfterTemplateUntilStatementEnds = content
      .slice(offset + templateLiteral[0].length, offset + templateLiteral[0].length + CHARACTERS_AFTER_CALL_SEARCHED_FOR_METHOD)
      .split(/[;`]/)[0];
    const startLine = lineNumberAtOffset(content, offset);
    calls.push({
      sectionId,
      method: HTTP_METHOD_NEAR_CALL.exec(textAfterTemplateUntilStatementEnds)?.[1]?.toUpperCase(),
      pathSegments,
      location: { filePath: file.path, startLine, endLine: startLine, code: lines[startLine - 1] },
    });
  }
  return calls;
}

function clientCallMatchesRoute(call: ClientCallWithLiteralPath, route: DeclaredHttpRoute): boolean {
  if (call.pathSegments.length !== route.pathSegments.length) return false;
  if (call.method && route.method && call.method !== route.method) return false;
  let matchingLiteralSegments = 0;
  for (const [segmentIndex, callSegment] of call.pathSegments.entries()) {
    const routeSegment = route.pathSegments[segmentIndex];
    if ("parameter" in callSegment || "parameter" in routeSegment) continue;
    if (callSegment.literal !== routeSegment.literal) return false;
    matchingLiteralSegments += 1;
  }
  return matchingLiteralSegments >= MINIMUM_MATCHING_LITERAL_SEGMENTS;
}

function formatRoutePath(route: DeclaredHttpRoute): string {
  return `/${route.pathSegments.map((segment) => ("parameter" in segment ? ":param" : segment.literal)).join("/")}`;
}

function describeCalledRoutes(routePaths: readonly string[], serverName: string): string {
  if (routePaths.length === 1) return `Calls ${routePaths[0]} on ${serverName}`;
  const namedRoutes = routePaths.slice(0, ROUTES_NAMED_IN_DESCRIPTION).join(", ");
  const unnamedRouteCount = routePaths.length - ROUTES_NAMED_IN_DESCRIPTION;
  return `Calls ${routePaths.length} routes on ${serverName}: ${namedRoutes}${unnamedRouteCount > 0 ? ` and ${unnamedRouteCount} more` : ""}`;
}

export function detectCrossSectionRouteCalls(
  files: readonly FileInfo[],
  components: DetectedComponent[],
  sections: readonly ServiceSection[],
): DetectedDataFlow[] {
  if (sections.length < 2) return [];
  const sourceFilesBySection = new Map<string, FileInfo[]>();
  for (const file of files) {
    if (!file.content || !SOURCE_LANGUAGES_WITH_HTTP_CLIENTS.has(file.language) || TEST_OR_FIXTURE_PATH.test(file.path)) continue;
    const sectionId = sectionIdForFilePath(file.path, sections);
    if (!sectionId) continue;
    sourceFilesBySection.set(sectionId, [...(sourceFilesBySection.get(sectionId) ?? []), file]);
  }

  const declaredRoutes: DeclaredHttpRoute[] = [];
  const clientCalls: ClientCallWithLiteralPath[] = [];
  for (const [sectionId, sectionFiles] of sourceFilesBySection) {
    const globalPrefix = sectionFiles.map((file) => NEST_GLOBAL_PREFIX.exec(file.content ?? "")?.[1]).find((prefix) => prefix !== undefined);
    for (const file of sectionFiles) {
      const content = file.content ?? "";
      declaredRoutes.push(...collectNestRoutesInFile(content, sectionId, globalPrefix), ...collectExpressStyleRoutesInFile(content, sectionId));
      clientCalls.push(...collectClientCallsInFile(file, sectionId));
    }
  }
  if (declaredRoutes.length === 0 || clientCalls.length === 0) return [];

  const callSitesBySectionPair = new Map<string, { callerSectionId: string; serverSectionId: string; locations: SourceLocation[]; routePaths: Set<string>; methods: Set<string> }>();
  for (const call of clientCalls) {
    const matchedRoute = declaredRoutes.find((route) => route.sectionId !== call.sectionId && clientCallMatchesRoute(call, route));
    if (!matchedRoute) continue;
    const sectionPairKey = `${call.sectionId}\u0000${matchedRoute.sectionId}`;
    const sectionPair = callSitesBySectionPair.get(sectionPairKey) ?? {
      callerSectionId: call.sectionId,
      serverSectionId: matchedRoute.sectionId,
      locations: [],
      routePaths: new Set<string>(),
      methods: new Set<string>(),
    };
    sectionPair.locations.push(call.location);
    sectionPair.routePaths.add(formatRoutePath(matchedRoute));
    const method = call.method ?? matchedRoute.method;
    if (method) sectionPair.methods.add(method);
    callSitesBySectionPair.set(sectionPairKey, sectionPair);
  }

  const flows: DetectedDataFlow[] = [];
  for (const sectionPair of callSitesBySectionPair.values()) {
    const callerHub = findApplicationHubForFlows(components, sectionPair.callerSectionId);
    const serverHub = findApplicationHubForFlows(components, sectionPair.serverSectionId);
    if (!callerHub || !serverHub || callerHub.id === serverHub.id) continue;
    const routePaths = [...sectionPair.routePaths].sort();
    flows.push({
      id: `flow_cross_section_${sectionPair.callerSectionId}_${sectionPair.serverSectionId}`,
      sourceComponentId: callerHub.id,
      targetComponentId: serverHub.id,
      type: "api_call",
      confidence: 0.85,
      sourceLocation: sectionPair.locations[0],
      sourceLocations: sectionPair.locations,
      method: sectionPair.methods.size === 1 ? [...sectionPair.methods][0] : undefined,
      endpoint: routePaths.length === 1 ? routePaths[0] : undefined,
      description: describeCalledRoutes(routePaths, serverHub.name),
      targetScope: "cross_section_internal",
      targetScopeConfidence: "high",
      targetScopeReason: CROSS_SECTION_ROUTE_MATCH_REASON,
    });
  }
  return flows;
}
