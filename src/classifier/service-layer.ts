import type { DetectedComponent } from "../core/types/component";
import type { FileInfo, SourceLocation } from "../core/types/file";
import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import { callerRolesForPath } from "../data-flow/data-access-endpoints";
import { normalizeProjectPath } from "../data-flow/import-graph";
import { signalsOf } from "../data-flow/rule-signals";
import { sectionIdForFile } from "../data-flow/source-resolution";
import { getNextComponentId } from "./application-injection";
import { getSectionIdFromProperties, getSectionLabelFromProperties, pickDefaultSectionId, pickSectionRoleForSectionId } from "./sectioning";

/**
 * The service layer of an application.
 *
 * A controller receives a request and a service class does the work, so a call to the database in a service
 * class starts at a service. When no detector finds a service, such a flow would start at the API, which is
 * wrong. A section with an API and service classes, and no application component, gets one
 * component for all of its service classes. It is one box for each section, not one for each class: an
 * application can have hundreds of those.
 */
export const SERVICE_LAYER_NAME = "Services";
const SERVICE_LAYER_PATTERN = "service_layer";
const SERVICE_LAYER_CONFIDENCE = 0.8;

/** The first service class of the file, if the file is a part of the service layer. */
function serviceClassIn(file: FileInfo): SourceLocation | undefined {
  const paths = signalsOf("source-paths");
  const path = normalizeProjectPath(file.path);
  if (typeof file.content !== "string" || !paths.has(path, "service_layer_file")) return undefined;
  if (paths.has(path, "test_file") || paths.has(path, "example_or_test_path")) return undefined;
  // A service that signs people in belongs to the auth service, and a route in a services folder to the API.
  if (callerRolesForPath(path)[0] !== "service") return undefined;
  const declared = signalsOf("flow-structure").linesWith(file.content.split("\n"), "service_declaration", file.language);
  if (declared.size === 0) return undefined;
  const line = Math.min(...declared.keys()) + 1;
  return { filePath: file.path, startLine: line, endLine: line };
}

export function addServiceLayerIfMissing(
  components: DetectedComponent[],
  files: readonly FileInfo[],
  sections: ServiceSection[],
): DetectedComponent[] {
  const kindsBySection = new Map<string, Set<string>>();
  for (const component of components) {
    if (component.type !== "asset" || !component.subType) continue;
    const id = getSectionIdFromProperties(component.properties);
    kindsBySection.set(id, (kindsBySection.get(id) ?? new Set()).add(component.subType));
  }
  // An application component stands for the code of the section, so the flows of its services start there.
  const lacksService = (id: string): boolean => {
    const kinds = kindsBySection.get(id);
    return kinds !== undefined && kinds.has("api") && !kinds.has("service") && !kinds.has("application");
  };
  if (![...kindsBySection.keys()].some(lacksService)) return components;

  const rootId = sections.find((section) => section.role === "root")?.id ?? pickDefaultSectionId(components);
  const classesBySection = new Map<string, SourceLocation[]>();
  for (const file of files) {
    const id = sectionIdForFile(sections, file.path) ?? rootId;
    if (!lacksService(id)) continue;
    const location = serviceClassIn(file);
    if (location) classesBySection.set(id, [...(classesBySection.get(id) ?? []), location]);
  }

  const result = [...components];
  for (const id of [...classesBySection.keys()].sort()) {
    const sourceLocations = classesBySection.get(id)!.sort((a, b) => (a.filePath < b.filePath ? -1 : a.filePath > b.filePath ? 1 : 0));
    const sibling = components.find((component) => getSectionIdFromProperties(component.properties) === id);
    const label = getSectionLabelFromProperties(sibling?.properties);
    result.push({
      id: getNextComponentId(result),
      name: SERVICE_LAYER_NAME,
      type: "asset",
      subType: "service",
      confidence: SERVICE_LAYER_CONFIDENCE,
      detectedFrom: sourceLocations.map((sourceLocation) => ({ pattern: SERVICE_LAYER_PATTERN, sourceLocation })),
      sourceLocations,
      properties: {
        section_id: id,
        ...(label ? { section_label: label } : {}),
        section_role: pickSectionRoleForSectionId(components, id),
      },
    });
  }
  return result;
}
