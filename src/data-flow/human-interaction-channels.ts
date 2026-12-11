import type { DetectedComponent } from "../core/types/component";
import { addRuleIds, ruleIdField } from "../rules/provenance";
import type {
  DetectedDataFlow,
  FlowTransport,
  HumanInteractionChannel,
  HumanInteractionChannelEvidence,
} from "../core/types/data-flow";
import type { FileInfo } from "../core/types/file";
import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import { getRuleEngine } from "../rules";
import { findApplicationHubForFlows } from "./application-hub";
import { signalsOf } from "./rule-signals";

export const AI_AGENT_ACTOR_SUBTYPE = "automated_service";
export const AI_AGENT_ACTOR_KIND_PROPERTY = "actorKind";
export const AI_AGENT_ACTOR_KIND = "ai_agent";
export const AI_AGENT_ACTOR_NAME = "AI agent";
export const MCP_SERVER_COMPONENT_NAME = "MCP server";
const MCP_SERVER_PROTOCOL_PROPERTY = "exposed_protocol";
const INJECTED_DEFAULT_SOURCE_CONTEXT = "injected_default";
const INJECTED_CHANNEL_ACTOR_SOURCE_CONTEXT = "injected_for_interaction_channel";

type DetectedChannel = Exclude<HumanInteractionChannel, "unknown" | "email">;

export interface SectionInteractionSurface {
  sectionId: string;
  sectionDirectory: string;
  isLibraryPackage: boolean;
  packageManifestCount: number;
  libraryPackageManifestCount: number;
  evidenceByChannel: Map<DetectedChannel, HumanInteractionChannelEvidence[]>;
  /** Rules whose match gave the evidence of a channel (DATAP-1009). Channels read from settings have none. */
  ruleIdsByChannel: Map<DetectedChannel, Set<string>>;
  mcpServerTransport?: FlowTransport;
}

/** The interaction-channel rule pack with its settings in the form the scan uses. */
function channelRules() {
  const pack = getRuleEngine().pack("interaction-channel", "interaction_channel");
  const settings = pack.settings;
  return {
    pack,
    codeLanguages: new Set<string>(settings.code_languages),
    packageDependencies: Object.entries(settings.package_dependencies) as Array<[DetectedChannel, string[]]>,
  };
}

// What a path or a file says (patterns/source-paths.rules.yaml, patterns/data-flow-lines.rules.yaml).
const isExampleOrTestPath = (filePath: string): boolean => signalsOf("source-paths").has(filePath, "example_or_test_path");
const isRailsViewTemplate = (filePath: string): boolean => signalsOf("source-paths").has(filePath, "rails_view_template");
const isPythonPackagingFile = (filePath: string): boolean => signalsOf("source-paths").has(filePath, "python_packaging_file");

let cachedChannelRules: ReturnType<typeof channelRules> | undefined;
function rules(): ReturnType<typeof channelRules> {
  return (cachedChannelRules ??= channelRules());
}

const CHANNEL_PRIORITY_FOR_HUMAN_ACTOR_EDGES: DetectedChannel[] = [
  "web_gui",
  "mobile_app",
  "desktop_app",
  "api_direct",
  "cli",
];

const CHANNELS_THAT_A_LIBRARY_DEPENDENCY_DOES_NOT_PROVE = new Set<DetectedChannel>([
  "web_gui",
  "mobile_app",
  "desktop_app",
  "api_direct",
]);

const CHANNELS_THAT_A_COMMAND_LINE_PACKAGE_DEPENDENCY_DOES_NOT_PROVE = new Set<DetectedChannel>([
  "web_gui",
  "mobile_app",
  "desktop_app",
]);

const PYTHON_ENTRY_POINT_TARGET = /["']?\s*([A-Za-z_][\w.]*)\s*:\s*[A-Za-z_][\w.]*\s*["']?/g;

/**
 * Module paths (`pkg/cli`) that pyproject.toml `[project.scripts]` or
 * `[tool.poetry.scripts]`, setup.cfg `console_scripts` or setup.py `console_scripts` name.
 */
export function pythonConsoleScriptModules(files: FileInfo[]): Set<string> {
  const modules = new Set<string>();
  for (const file of files) {
    if (typeof file.content !== "string" || !isPythonPackagingFile(file.path)) continue;
    const blocks: string[] = [];
    if (file.path.endsWith("pyproject.toml")) {
      for (const block of file.content.split(/^(?=\[)/m)) {
        if (/^\[[^\]]*\bscripts\]/.test(block)) blocks.push(block.replace(/^\[[^\]]*\]/, ""));
      }
    } else {
      const start = file.content.indexOf("console_scripts");
      if (start === -1) continue;
      const rest = file.content.slice(start + "console_scripts".length);
      const end = file.path.endsWith("setup.cfg") ? rest.search(/^\S/m) : rest.indexOf("]");
      blocks.push(end === -1 ? rest : rest.slice(0, end));
    }
    for (const block of blocks) {
      for (const line of block.split("\n")) {
        const assignment = line.indexOf("=");
        if (assignment === -1) continue;
        PYTHON_ENTRY_POINT_TARGET.lastIndex = 0;
        const target = PYTHON_ENTRY_POINT_TARGET.exec(line.slice(assignment + 1));
        if (target) modules.add(target[1]!.replace(/\./g, "/"));
      }
    }
  }
  return modules;
}

function isPythonCommandLineEntryPoint(filePath: string, consoleScriptModules: Set<string>): boolean {
  if (filePath.endsWith("/__main__.py") || filePath === "__main__.py") return true;
  const modulePath = filePath.replace(/\.py$/, "").replace(/\/__init__$/, "");
  for (const module of consoleScriptModules) {
    if (modulePath === module || modulePath.endsWith(`/${module}`)) return true;
  }
  return false;
}

function isGoCommandLineEntryPoint(file: FileInfo): boolean {
  return (
    signalsOf("source-paths").has(file.path, "go_command_directory") || signalsOf("data-flow-lines").has(file.content, "go_main_package")
  );
}

function lineNumberOfFirstMatch(content: string, pattern: RegExp): number {
  const match = pattern.exec(content);
  if (!match) return 1;
  return content.slice(0, match.index).split("\n").length;
}

function lineNumberOfJsonKey(content: string, key: string): number {
  return lineNumberOfFirstMatch(content, new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"\\s*:`));
}

function sectionDirectoryContainsPath(sectionDirectory: string, filePath: string): boolean {
  return sectionDirectory === "" || filePath === sectionDirectory || filePath.startsWith(`${sectionDirectory}/`);
}

function findOwningSection(
  filePath: string,
  sectionsByLongestDirectoryFirst: ServiceSection[],
): ServiceSection | undefined {
  return sectionsByLongestDirectoryFirst.find((section) =>
    sectionDirectoryContainsPath(section.sectionDir, filePath),
  );
}

function addEvidence(
  surface: SectionInteractionSurface,
  channel: DetectedChannel,
  evidence: HumanInteractionChannelEvidence,
  ruleId?: string,
): void {
  if (ruleId) {
    const ids = surface.ruleIdsByChannel.get(channel) ?? new Set<string>();
    ids.add(ruleId);
    surface.ruleIdsByChannel.set(channel, ids);
  }
  const existingEvidence = surface.evidenceByChannel.get(channel) ?? [];
  if (existingEvidence.length >= 3) return;
  existingEvidence.push(evidence);
  surface.evidenceByChannel.set(channel, existingEvidence);
}

interface PackageManifestReading {
  isLibraryPackage: boolean;
  evidence: Array<[DetectedChannel, HumanInteractionChannelEvidence]>;
}

function readPackageManifest(file: FileInfo): PackageManifestReading | undefined {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(file.content) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!manifest || typeof manifest !== "object") return undefined;

  const scripts = (manifest.scripts ?? {}) as Record<string, unknown>;
  const declaresBinary = manifest.bin !== undefined;
  const hasRunnableScript = ["start", "serve", "preview"].some((scriptName) => scriptName in scripts);
  const exportsModule = ["main", "exports", "module"].some((fieldName) => fieldName in manifest);
  const isLibraryPackage = exportsModule && !declaresBinary && !hasRunnableScript;

  // Only runtime dependencies say what the package ships. devDependencies are build,
  // test and script tooling.
  const dependencyNames = new Set(Object.keys((manifest.dependencies ?? {}) as Record<string, unknown>));

  const evidence: Array<[DetectedChannel, HumanInteractionChannelEvidence]> = [];
  if (declaresBinary) {
    evidence.push([
      "cli",
      { signal: "package.json bin", filePath: file.path, line: lineNumberOfJsonKey(file.content, "bin") },
    ]);
  }
  for (const [channel, packageNames] of rules().packageDependencies) {
    if (isLibraryPackage && CHANNELS_THAT_A_LIBRARY_DEPENDENCY_DOES_NOT_PROVE.has(channel)) continue;
    if (declaresBinary && CHANNELS_THAT_A_COMMAND_LINE_PACKAGE_DEPENDENCY_DOES_NOT_PROVE.has(channel)) continue;
    // A CLI library without a `bin` entry is used by scripts, not shipped as a command.
    if (channel === "cli" && !declaresBinary) continue;
    const dependencyName = packageNames.find((packageName) => dependencyNames.has(packageName));
    if (!dependencyName) continue;
    evidence.push([
      channel,
      {
        signal: `dependency ${dependencyName}`,
        filePath: file.path,
        line: lineNumberOfJsonKey(file.content, dependencyName),
      },
    ]);
  }
  return { isLibraryPackage, evidence };
}

export function detectSectionInteractionSurfaces(
  files: FileInfo[],
  sections: ServiceSection[],
): Map<string, SectionInteractionSurface> {
  const surfacesBySectionId = new Map<string, SectionInteractionSurface>();
  const sectionsByLongestDirectoryFirst = [...sections].sort(
    (left, right) => right.sectionDir.length - left.sectionDir.length,
  );
  for (const section of sections) {
    surfacesBySectionId.set(section.id, {
      sectionId: section.id,
      sectionDirectory: section.sectionDir,
      isLibraryPackage: false,
      packageManifestCount: 0,
      libraryPackageManifestCount: 0,
      evidenceByChannel: new Map(),
      ruleIdsByChannel: new Map(),
    });
  }

  const consoleScriptModules = pythonConsoleScriptModules(files);
  const sortedFiles = [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  for (const file of sortedFiles) {
    const owningSection = findOwningSection(file.path, sectionsByLongestDirectoryFirst);
    if (!owningSection) continue;
    const surface = surfacesBySectionId.get(owningSection.id);
    if (!surface || typeof file.content !== "string") continue;

    const pathInsideSection = owningSection.sectionDir
      ? file.path.slice(owningSection.sectionDir.length + 1)
      : file.path;
    if (isExampleOrTestPath(pathInsideSection)) continue;

    if (file.name === "package.json") {
      const reading = readPackageManifest(file);
      if (reading) {
        surface.packageManifestCount += 1;
        if (reading.isLibraryPackage) surface.libraryPackageManifestCount += 1;
        surface.isLibraryPackage = surface.libraryPackageManifestCount === surface.packageManifestCount;
        for (const [channel, evidence] of reading.evidence) addEvidence(surface, channel, evidence);
      }
      continue;
    }

    if (isRailsViewTemplate(file.path)) {
      addEvidence(surface, "web_gui", { signal: "Rails view template", filePath: file.path, line: 1 });
      continue;
    }

    if (!rules().codeLanguages.has(file.language)) continue;

    const codeMatches = rules().pack.matchContent({ path: file.path, content: file.content });
    for (const match of codeMatches) {
      if (match.outcome.transport) continue;
      if (match.outcome.entry_point === "python" && !isPythonCommandLineEntryPoint(file.path, consoleScriptModules)) continue;
      if (match.outcome.entry_point === "go" && !isGoCommandLineEntryPoint(file)) continue;
      addEvidence(surface, match.outcome.channel as DetectedChannel, {
        signal: match.outcome.signal,
        filePath: file.path,
        line: match.evidence.startLine,
      }, match.ruleId);
    }

    if (surface.evidenceByChannel.has("mcp") && surface.mcpServerTransport === undefined) {
      surface.mcpServerTransport = codeMatches.find((match) => match.outcome.transport)?.outcome.transport;
    }
  }

  return surfacesBySectionId;
}

function mergeSurfacesUnderSectionDirectory(
  surfacesBySectionId: Map<string, SectionInteractionSurface>,
  sectionId: string,
): SectionInteractionSurface | undefined {
  const nestedSurfaces = [...surfacesBySectionId.values()].filter(
    (surface) =>
      surface.sectionDirectory.startsWith(`${sectionId}/`) &&
      !isExampleOrTestPath(`${surface.sectionDirectory.slice(sectionId.length + 1)}/`),
  );
  if (nestedSurfaces.length === 0) return undefined;
  const merged: SectionInteractionSurface = {
    sectionId,
    sectionDirectory: sectionId,
    isLibraryPackage: nestedSurfaces.every((surface) => surface.isLibraryPackage),
    packageManifestCount: 0,
    libraryPackageManifestCount: 0,
    evidenceByChannel: new Map(),
    ruleIdsByChannel: new Map(),
  };
  for (const nestedSurface of nestedSurfaces) {
    merged.packageManifestCount += nestedSurface.packageManifestCount;
    merged.libraryPackageManifestCount += nestedSurface.libraryPackageManifestCount;
    for (const [channel, evidenceList] of nestedSurface.evidenceByChannel) {
      for (const evidence of evidenceList) addEvidence(merged, channel, evidence);
    }
    for (const [channel, ids] of nestedSurface.ruleIdsByChannel) {
      for (const id of ids) {
        const own = merged.ruleIdsByChannel.get(channel) ?? new Set<string>();
        own.add(id);
        merged.ruleIdsByChannel.set(channel, own);
      }
    }
    merged.mcpServerTransport ??= nestedSurface.mcpServerTransport;
  }
  return merged;
}

function surfaceForSectionId(
  surfacesBySectionId: Map<string, SectionInteractionSurface>,
  sectionId: string,
): SectionInteractionSurface | undefined {
  if (!sectionId) return undefined;
  const exactSurface = surfacesBySectionId.get(sectionId);
  if (exactSurface && exactSurface.evidenceByChannel.size > 0) return exactSurface;
  return mergeSurfacesUnderSectionDirectory(surfacesBySectionId, sectionId) ?? exactSurface;
}

function sectionIdOfComponent(component: DetectedComponent | undefined): string {
  const sectionId = component?.properties?.section_id;
  return typeof sectionId === "string" ? sectionId.trim() : "";
}

export function isAiAgentActor(component: DetectedComponent | undefined): boolean {
  return component?.type === "actor" && component.properties?.[AI_AGENT_ACTOR_KIND_PROPERTY] === AI_AGENT_ACTOR_KIND;
}

function isHumanActor(component: DetectedComponent | undefined): boolean {
  return (
    component?.type === "actor" &&
    !isAiAgentActor(component) &&
    component.subType !== "automated_service" &&
    component.subType !== "service_account"
  );
}

function chooseChannelForHumanActorEdge(
  surface: SectionInteractionSurface | undefined,
): DetectedChannel | undefined {
  if (!surface) return undefined;
  return CHANNEL_PRIORITY_FOR_HUMAN_ACTOR_EDGES.find((channel) => surface.evidenceByChannel.has(channel));
}

function surfaceHasAnyChannel(surface: SectionInteractionSurface): boolean {
  return surface.evidenceByChannel.size > 0;
}

function firstEvidenceAsSourceLocation(evidence: HumanInteractionChannelEvidence[]) {
  const first = evidence[0];
  return first ? { filePath: first.filePath, startLine: first.line, endLine: first.line } : undefined;
}

export interface HumanInteractionChannelInput {
  components: DetectedComponent[];
  flows: DetectedDataFlow[];
  files: FileInfo[];
  sections: ServiceSection[];
}

export interface HumanInteractionChannelResult {
  components: DetectedComponent[];
  flows: DetectedDataFlow[];
}

function isSyntheticActorEdgeIntoLibraryPackage(
  flow: DetectedDataFlow,
  componentsById: Map<string, DetectedComponent>,
  surfacesBySectionId: Map<string, SectionInteractionSurface>,
): boolean {
  const sourceComponent = componentsById.get(flow.sourceComponentId);
  if (!isHumanActor(sourceComponent)) return false;
  if (sourceComponent?.properties?.sourceContext !== INJECTED_DEFAULT_SOURCE_CONTEXT) return false;
  if (flow.sourceLocation || (flow.sourceLocations?.length ?? 0) > 0) return false;
  const surface = surfaceForSectionId(
    surfacesBySectionId,
    sectionIdOfComponent(componentsById.get(flow.targetComponentId)),
  );
  return surface !== undefined && surface.isLibraryPackage && !surfaceHasAnyChannel(surface);
}

function componentIdsTouchedByFlows(flows: DetectedDataFlow[]): Set<string> {
  return new Set(flows.flatMap((flow) => [flow.sourceComponentId, flow.targetComponentId]));
}

function nextNumericSuffix(existingIds: string[], prefix: string): number {
  let highest = 0;
  for (const id of existingIds) {
    if (!id.startsWith(prefix)) continue;
    const parsed = Number.parseInt(id.slice(prefix.length), 10);
    if (!Number.isNaN(parsed)) highest = Math.max(highest, parsed);
  }
  return highest + 1;
}

export function applyHumanInteractionChannels(
  input: HumanInteractionChannelInput,
): HumanInteractionChannelResult {
  const surfacesBySectionId = detectSectionInteractionSurfaces(input.files, input.sections);
  let components = [...input.components];
  const componentsById = new Map(components.map((component) => [component.id, component]));

  let flows = input.flows.filter(
    (flow) => !isSyntheticActorEdgeIntoLibraryPackage(flow, componentsById, surfacesBySectionId),
  );
  const componentIdsWithFlowsBeforeDropping = componentIdsTouchedByFlows(input.flows);
  const componentIdsWithFlowsAfterDropping = componentIdsTouchedByFlows(flows);
  components = components.filter(
    (component) =>
      !(
        isHumanActor(component) &&
        component.properties?.sourceContext === INJECTED_DEFAULT_SOURCE_CONTEXT &&
        componentIdsWithFlowsBeforeDropping.has(component.id) &&
        !componentIdsWithFlowsAfterDropping.has(component.id)
      ),
  );

  for (const flow of flows) {
    if (!isHumanActor(componentsById.get(flow.sourceComponentId))) continue;
    const targetComponent = componentsById.get(flow.targetComponentId);
    if (targetComponent?.type !== "asset") continue;
    const surface = surfaceForSectionId(surfacesBySectionId, sectionIdOfComponent(targetComponent));
    const channel = chooseChannelForHumanActorEdge(surface);
    if (!channel || !surface) continue;
    flow.channel = channel;
    flow.channelEvidence = surface.evidenceByChannel.get(channel);
    addRuleIds(flow, [...(surface.ruleIdsByChannel.get(channel) ?? [])]);
  }

  let nextFlowSuffix = nextNumericSuffix(flows.map((flow) => flow.id), "flow_channel_");
  let nextComponentSuffix = nextNumericSuffix(components.map((component) => component.id), "cmp_channel_");
  const additionalFlows: DetectedDataFlow[] = [];
  const additionalComponents: DetectedComponent[] = [];

  const primaryHumanActor = (): DetectedComponent => {
    const existing =
      components.find((component) => isHumanActor(component) && component.subType === "customer") ??
      components.find((component) => isHumanActor(component)) ??
      additionalComponents.find((component) => isHumanActor(component));
    if (existing) return existing;
    const created: DetectedComponent = {
      id: `cmp_channel_${nextComponentSuffix++}`,
      name: "User",
      type: "actor",
      subType: "customer",
      confidence: 0.5,
      detectedFrom: [],
      sourceLocations: [],
      properties: { sourceContext: INJECTED_CHANNEL_ACTOR_SOURCE_CONTEXT, section_id: "root", section_role: "root" },
    };
    additionalComponents.push(created);
    return created;
  };

  const findComponentIncludingAdditional = (componentId: string): DetectedComponent | undefined =>
    componentsById.get(componentId) ?? additionalComponents.find((component) => component.id === componentId);

  const sortedSurfaces = [...surfacesBySectionId.values()].sort((left, right) =>
    left.sectionId < right.sectionId ? -1 : left.sectionId > right.sectionId ? 1 : 0,
  );

  const sectionAlreadyHasHumanCommandLineEdge = (sectionId: string): boolean =>
    [...flows, ...additionalFlows].some(
      (flow) =>
        flow.channel === "cli" &&
        isHumanActor(findComponentIncludingAdditional(flow.sourceComponentId)) &&
        sectionIdOfComponent(findComponentIncludingAdditional(flow.targetComponentId)) === sectionId,
    );

  for (const surface of sortedSurfaces) {
    const cliEvidence = surface.evidenceByChannel.get("cli");
    if (!cliEvidence) continue;
    const hub = findApplicationHubForFlows(components, surface.sectionId);
    if (!hub || sectionIdOfComponent(hub) !== surface.sectionId) continue;
    if (sectionAlreadyHasHumanCommandLineEdge(surface.sectionId)) continue;
    additionalFlows.push({
      id: `flow_channel_${nextFlowSuffix++}`,
      sourceComponentId: primaryHumanActor().id,
      targetComponentId: hub.id,
      type: "api_call",
      confidence: 0.7,
      sourceLocation: firstEvidenceAsSourceLocation(cliEvidence),
      relationship: "interacts",
      channel: "cli",
      channelEvidence: cliEvidence,
      ...ruleIdField([...(surface.ruleIdsByChannel.get("cli") ?? [])]),
    });
  }

  for (const surface of sortedSurfaces) {
    const mcpEvidence = surface.evidenceByChannel.get("mcp");
    if (!mcpEvidence) continue;
    const hub = findApplicationHubForFlows(components, surface.sectionId);
    if (!hub) continue;
    const aiAgent: DetectedComponent = {
      id: `cmp_channel_${nextComponentSuffix++}`,
      name: AI_AGENT_ACTOR_NAME,
      type: "actor",
      subType: AI_AGENT_ACTOR_SUBTYPE,
      description: "An AI agent that calls this MCP server on a person's behalf",
      confidence: 0.7,
      detectedFrom: [],
      sourceLocations: mcpEvidence.map((evidence) => ({
        filePath: evidence.filePath,
        startLine: evidence.line,
        endLine: evidence.line,
      })),
      properties: {
        [AI_AGENT_ACTOR_KIND_PROPERTY]: AI_AGENT_ACTOR_KIND,
        sourceContext: INJECTED_CHANNEL_ACTOR_SOURCE_CONTEXT,
        section_id: sectionIdOfComponent(hub),
        section_role: hub.properties?.section_role ?? "service",
      },
      ...ruleIdField([...(surfacesBySectionId.get(surface.sectionId)?.ruleIdsByChannel.get("mcp") ?? [])]),
    };
    additionalComponents.push(aiAgent);
    const person = primaryHumanActor();
    additionalFlows.push({
      id: `flow_channel_${nextFlowSuffix++}`,
      sourceComponentId: person.id,
      targetComponentId: aiAgent.id,
      type: "api_call",
      confidence: 0.6,
      relationship: "interacts",
    });
    const mcpServer: DetectedComponent = {
      id: `cmp_channel_${nextComponentSuffix++}`,
      name: MCP_SERVER_COMPONENT_NAME,
      type: "asset",
      subType: "api",
      description: `The MCP server that ${hub.name} exposes to AI agents`,
      confidence: 0.8,
      detectedFrom: [],
      sourceLocations: mcpEvidence.map((evidence) => ({
        filePath: evidence.filePath,
        startLine: evidence.line,
        endLine: evidence.line,
      })),
      properties: {
        [MCP_SERVER_PROTOCOL_PROPERTY]: "mcp",
        ...(surface.mcpServerTransport ? { transport: surface.mcpServerTransport } : {}),
        sourceContext: INJECTED_CHANNEL_ACTOR_SOURCE_CONTEXT,
        section_id: sectionIdOfComponent(hub),
        section_role: hub.properties?.section_role ?? "service",
      },
      ...ruleIdField([...(surface.ruleIdsByChannel.get("mcp") ?? [])]),
    };
    additionalComponents.push(mcpServer);
    additionalFlows.push({
      id: `flow_channel_${nextFlowSuffix++}`,
      sourceComponentId: aiAgent.id,
      targetComponentId: mcpServer.id,
      type: "api_call",
      confidence: 0.7,
      sourceLocation: firstEvidenceAsSourceLocation(mcpEvidence),
      relationship: "interacts",
      channel: "mcp",
      channelEvidence: mcpEvidence,
      protocol: "mcp",
      ...ruleIdField([...(surface.ruleIdsByChannel.get("mcp") ?? [])]),
      ...(surface.mcpServerTransport ? { transport: surface.mcpServerTransport } : {}),
    });
    additionalFlows.push({
      id: `flow_channel_${nextFlowSuffix++}`,
      sourceComponentId: mcpServer.id,
      targetComponentId: hub.id,
      type: "api_call",
      confidence: 0.7,
      sourceLocation: firstEvidenceAsSourceLocation(mcpEvidence),
      relationship: "uses_in_process",
      description: `MCP tool calls run inside ${hub.name}`,
      ...ruleIdField([...(surface.ruleIdsByChannel.get("mcp") ?? [])]),
    });
  }

  flows = [...flows, ...additionalFlows];
  components = [...components, ...additionalComponents];
  return { components, flows };
}
