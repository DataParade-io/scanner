/**
 * Trust boundaries (DATAP-913). Infers `trust_boundary` nodes and one `inside` edge per
 * element from code evidence alone, then calculates which flows cross a boundary.
 * The rules are patterns/trust-boundaries.rules.yaml. Crossings are never stored: a flow
 * crosses when its two ends are in different innermost boundaries, so every consumer
 * calls {@link trustBoundaryCrossings}.
 */
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import YAML from "yaml";
import { z } from "zod";

import { getSectionIdFromProperties, getSectionLabelFromProperties } from "../classifier/sectioning";
import type { DetectedComponent } from "../core/types/component";
import { FRONTEND_FRAMEWORK_HINTS_SET, SERVER_FRAMEWORK_HINTS } from "../patterns/frontend-frameworks";
import { strideComponentKind } from "../threats/stride";

export const TRUST_BOUNDARY_KINDS = [
  "system",
  "browser",
  "service",
  "worker",
  "data_store",
  "third_party",
  "external_actor",
  "other",
] as const;
export type TrustBoundaryKind = (typeof TRUST_BOUNDARY_KINDS)[number];

export const INSIDE_EVIDENCE_KINDS = ["file_path", "section", "package", "deployment", "component"] as const;
export type InsideEvidenceKind = (typeof INSIDE_EVIDENCE_KINDS)[number];

/** A `trust_boundary` node. */
export interface TrustBoundary {
  id: string;
  name: string;
  kind: TrustBoundaryKind;
}

export interface InsideEvidence {
  kind: InsideEvidenceKind;
  ref: string;
}

/** An `inside` edge: `source` (a component id or a boundary id) is inside the boundary `target`. */
export interface InsideEdge {
  source: string;
  target: string;
  confidence: number;
  evidence: InsideEvidence[];
}

export interface TrustBoundaryGraph {
  rulesVersion: number;
  boundaries: TrustBoundary[];
  inside: InsideEdge[];
}

/** A flow whose ends are in different innermost boundaries. */
export interface TrustBoundaryCrossing {
  flowId: string;
  /** Innermost boundary of the source end. */
  fromBoundaryId: string;
  /** Innermost boundary of the target end. */
  toBoundaryId: string;
  /** Every boundary the flow leaves, innermost first, then every boundary it enters, outermost first. */
  crossed: string[];
}

const stringList = z.array(z.string());

const rulesSchema = z.object({
  version: z.number().int().positive(),
  confidence: z.object({
    third_party: z.number(),
    actor: z.number(),
    data_store: z.number(),
    worker_handler: z.number(),
    worker_deployment: z.number(),
    worker_path: z.number(),
    browser: z.number(),
    frontend_server_route: z.number(),
    server_language: z.number(),
    section: z.number(),
  }),
  worker: z.object({
    frameworks: stringList,
    patterns: stringList,
    sub_types: stringList,
    terraform_address: z.string(),
    section_path_segments: stringList,
    file_path_segments: stringList,
  }),
  server_language_extensions: stringList,
  client_file_extensions: stringList,
  frontend_server_sub_types: stringList,
  server_sub_types: stringList,
});

export type TrustBoundaryRules = z.infer<typeof rulesSchema>;

let cached: TrustBoundaryRules | undefined;

function rulesPath(): string {
  const parts = __dirname.split(path.sep);
  const distIndex = parts.lastIndexOf("dist");
  const root = distIndex !== -1 ? parts.slice(0, distIndex).join(path.sep) : path.resolve(__dirname, "..", "..");
  return path.join(root, "patterns", "trust-boundaries.rules.yaml");
}

export function loadTrustBoundaryRules(): TrustBoundaryRules {
  if (cached) return cached;
  cached = rulesSchema.parse(YAML.parse(fs.readFileSync(rulesPath(), "utf8")));
  return cached;
}

/** The part of a component that the rules read. */
export type BoundaryComponent = Pick<
  DetectedComponent,
  "id" | "name" | "type" | "subType" | "detectedFrom" | "sourceLocations" | "properties"
>;

function boundaryId(key: string): string {
  return `tb_${createHash("sha256").update(key).digest("hex").slice(0, 12)}`;
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return [];
}

function hasFrontendFramework(component: BoundaryComponent): boolean {
  return strings(component.properties?.framework).some((fw) => FRONTEND_FRAMEWORK_HINTS_SET.has(fw.toLowerCase()));
}

function hasServerFramework(component: BoundaryComponent): boolean {
  return strings(component.properties?.framework).some((fw) => SERVER_FRAMEWORK_HINTS.has(fw.toLowerCase()));
}

function isManifestComponent(component: BoundaryComponent): boolean {
  return strings(component.properties?.sourceContext).includes("dependency_manifest");
}

function extensionOf(file: string): string {
  const base = file.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot === -1 ? "" : base.slice(dot).toLowerCase();
}

/** Every source file of the component is in a language that only runs on a server (Ruby, Python, Java, Go, PHP). */
function isServerLanguageOnly(component: BoundaryComponent, rules: TrustBoundaryRules): boolean {
  const files = (component.sourceLocations ?? []).map((l) => l.filePath.replace(/\\/g, "/"));
  return files.length > 0 && files.every((f) => rules.server_language_extensions.includes(extensionOf(f)));
}

function firstFilePath(component: BoundaryComponent): string | undefined {
  const paths = (component.sourceLocations ?? []).map((l) => l.filePath.replace(/\\/g, "/")).sort();
  return paths[0];
}

interface WorkerSignal {
  confidence: keyof TrustBoundaryRules["confidence"];
  evidence: InsideEvidence;
}

function workerSignal(component: BoundaryComponent, sectionId: string, rules: TrustBoundaryRules, allowFilePath: boolean): WorkerSignal | undefined {
  const w = rules.worker;
  const framework = strings(component.properties?.framework).find((fw) => w.frameworks.includes(fw.toLowerCase()));
  if (framework) return { confidence: "worker_deployment", evidence: { kind: "deployment", ref: `framework:${framework}` } };
  const address = component.properties?.terraform_address;
  if (typeof address === "string" && new RegExp(w.terraform_address).test(address)) {
    return { confidence: "worker_deployment", evidence: { kind: "deployment", ref: `terraform:${address}` } };
  }
  const handler = (component.detectedFrom ?? []).find((ref) => w.patterns.includes(ref.pattern));
  if (handler) {
    const file = handler.sourceLocation?.filePath ?? firstFilePath(component);
    return { confidence: "worker_handler", evidence: { kind: "file_path", ref: (file ?? handler.pattern).replace(/\\/g, "/") } };
  }
  if (component.subType && w.sub_types.includes(component.subType)) {
    return { confidence: "worker_handler", evidence: { kind: "component", ref: `${component.type}/${component.subType}` } };
  }
  const segment = sectionId.split("/").find((s) => w.section_path_segments.includes(s.toLowerCase()));
  if (segment) return { confidence: "worker_path", evidence: { kind: "section", ref: sectionId } };
  // A directory of background jobs next to the file (app/jobs, app/workers), not a client file.
  const file = firstFilePath(component);
  if (allowFilePath && file && !rules.client_file_extensions.includes(extensionOf(file))) {
    const dirs = file.split("/").slice(0, -1).map((d) => d.toLowerCase());
    if (dirs.some((d) => w.file_path_segments.includes(d))) return { confidence: "worker_path", evidence: { kind: "file_path", ref: file } };
  }
  return undefined;
}

/**
 * Infer the trust boundaries of a scan and the `inside` edge of every component.
 * Deterministic: ids hash a stable key, and the output is sorted.
 */
export function inferTrustBoundaries(
  components: BoundaryComponent[],
  options: { systemName?: string; rules?: TrustBoundaryRules } = {},
): TrustBoundaryGraph {
  const rules = options.rules ?? loadTrustBoundaryRules();
  const boundaries = new Map<string, TrustBoundary>();
  const inside: InsideEdge[] = [];

  const systemId = boundaryId("system");
  boundaries.set(systemId, { id: systemId, name: options.systemName ?? "System", kind: "system" });

  const addBoundary = (key: string, name: string, kind: TrustBoundaryKind, parent: string | undefined, confidence: number, evidence: InsideEvidence[]): string => {
    const id = boundaryId(key);
    if (!boundaries.has(id)) {
      boundaries.set(id, { id, name, kind });
      if (parent) inside.push({ source: id, target: parent, confidence, evidence });
    }
    return id;
  };

  const frontendHints = new Set<string>();
  const serverFrameworkSections = new Set<string>();
  const serverSections = new Set<string>();
  const sectionLabels = new Map<string, string>();
  for (const c of components) {
    const sectionId = getSectionIdFromProperties(c.properties);
    const label = getSectionLabelFromProperties(c.properties);
    if (label && !sectionLabels.has(sectionId)) sectionLabels.set(sectionId, label);
    if (hasFrontendFramework(c)) frontendHints.add(sectionId);
    if (hasServerFramework(c)) serverFrameworkSections.add(sectionId);
    if (c.type === "asset" && c.subType && rules.server_sub_types.includes(c.subType) && !isManifestComponent(c)) {
      serverSections.add(sectionId);
    }
  }
  // A server framework (Express, Nest) in the section wins: the route-handler heuristic also
  // reports `next_or_react_route` for plain Express routes (Directus), and that is a server.
  const frontendSections = new Set([...frontendHints].filter((id) => !serverFrameworkSections.has(id)));
  const labelOf = (sectionId: string): string => sectionLabels.get(sectionId) ?? sectionId;

  const sorted = [...components].sort((a, b) => a.id.localeCompare(b.id));
  for (const c of sorted) {
    const sectionId = getSectionIdFromProperties(c.properties);
    const packageName = typeof c.properties?.package_name === "string" ? c.properties.package_name : undefined;
    const sectionEvidence: InsideEvidence[] = [{ kind: "section", ref: sectionId }];
    if (packageName) sectionEvidence.push({ kind: "package", ref: packageName });
    const file = firstFilePath(c);
    const fileEvidence: InsideEvidence[] = file ? [{ kind: "file_path", ref: file }] : [];

    let target: string;
    let confidence: number;
    let evidence: InsideEvidence[];

    if (c.type === "third_party") {
      // Each vendor is its own boundary outside the system.
      target = addBoundary(`third_party:${c.id}`, c.name, "third_party", undefined, 0, []);
      confidence = rules.confidence.third_party;
      evidence = [{ kind: "component", ref: `third_party/${c.subType ?? "unknown"}` }, ...(packageName ? [{ kind: "package" as const, ref: packageName }] : []), ...fileEvidence];
    } else if (c.type === "actor") {
      target = addBoundary("external_actor", "Users and other actors", "external_actor", undefined, 0, []);
      confidence = rules.confidence.actor;
      evidence = [{ kind: "component", ref: `actor/${c.subType ?? "unknown"}` }, ...sectionEvidence];
    } else if (strideComponentKind({ type: c.type, subType: c.subType }) === "data_store") {
      target = addBoundary(`data_store:${c.id}`, c.name, "data_store", systemId, rules.confidence.data_store, [
        { kind: "component", ref: `${c.type}/${c.subType ?? "unknown"}` },
      ]);
      confidence = rules.confidence.data_store;
      evidence = [{ kind: "component", ref: `${c.type}/${c.subType ?? "unknown"}` }, ...sectionEvidence, ...fileEvidence];
    } else {
      const serverOnly = isServerLanguageOnly(c, rules);
      const worker = workerSignal(c, sectionId, rules, !frontendSections.has(sectionId) || serverOnly);
      if (worker) {
        target = addBoundary(`worker:${sectionId}`, `${labelOf(sectionId)} (workers)`, "worker", systemId, rules.confidence[worker.confidence], [worker.evidence, ...sectionEvidence]);
        confidence = rules.confidence[worker.confidence];
        evidence = [worker.evidence, ...sectionEvidence];
      } else if (frontendSections.has(sectionId) && serverOnly) {
        // Ruby, Python, Java or Go code cannot run in a browser, even when a Vue app shares the section.
        target = addBoundary(`service:${sectionId}`, `${labelOf(sectionId)} (server)`, "service", systemId, rules.confidence.server_language, sectionEvidence);
        confidence = rules.confidence.server_language;
        evidence = [{ kind: "file_path", ref: file ?? sectionId }, ...sectionEvidence];
      } else if (frontendSections.has(sectionId) && !(c.subType && rules.frontend_server_sub_types.includes(c.subType) && !isManifestComponent(c))) {
        target = addBoundary(`browser:${sectionId}`, `${labelOf(sectionId)} (browser)`, "browser", systemId, rules.confidence.browser, [
          { kind: "package", ref: `framework:${strings(c.properties?.framework).join(",") || "frontend"}` },
          ...sectionEvidence,
        ]);
        confidence = rules.confidence.browser;
        evidence = [...sectionEvidence, ...fileEvidence];
      } else if (frontendSections.has(sectionId)) {
        target = addBoundary(`service:${sectionId}`, `${labelOf(sectionId)} (server)`, "service", systemId, rules.confidence.frontend_server_route, sectionEvidence);
        confidence = rules.confidence.frontend_server_route;
        evidence = [{ kind: "component", ref: `${c.type}/${c.subType}` }, ...sectionEvidence, ...fileEvidence];
      } else {
        const kind: TrustBoundaryKind = serverSections.has(sectionId) ? "service" : "other";
        target = addBoundary(`${kind}:${sectionId}`, labelOf(sectionId), kind, systemId, rules.confidence.section, sectionEvidence);
        confidence = rules.confidence.section;
        evidence = [...sectionEvidence, ...fileEvidence];
      }
    }
    inside.push({ source: c.id, target, confidence, evidence });
  }

  inside.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
  return {
    rulesVersion: rules.version,
    boundaries: [...boundaries.values()].sort((a, b) => a.id.localeCompare(b.id)),
    inside,
  };
}

/** The boundaries around an element, innermost first. Stops on a cycle. */
function boundaryChain(elementId: string, parentOf: Map<string, string>): string[] {
  const chain: string[] = [];
  const seen = new Set<string>([elementId]);
  let current = parentOf.get(elementId);
  while (current !== undefined && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    current = parentOf.get(current);
  }
  return chain;
}

/**
 * Which flows cross a trust boundary. A flow crosses when its two ends are in different
 * innermost boundaries. A flow with an end that has no `inside` edge is left out: nothing is
 * known about that end.
 */
export function trustBoundaryCrossings(
  flows: Array<{ id: string; sourceComponentId: string; targetComponentId: string }>,
  graph: Pick<TrustBoundaryGraph, "inside">,
): TrustBoundaryCrossing[] {
  const parentOf = new Map<string, string>();
  for (const edge of graph.inside) if (!parentOf.has(edge.source)) parentOf.set(edge.source, edge.target);
  const out: TrustBoundaryCrossing[] = [];
  for (const flow of flows) {
    const from = boundaryChain(flow.sourceComponentId, parentOf);
    const to = boundaryChain(flow.targetComponentId, parentOf);
    if (from.length === 0 || to.length === 0 || from[0] === to[0]) continue;
    const fromSet = new Set(from);
    const toSet = new Set(to);
    out.push({
      flowId: flow.id,
      fromBoundaryId: from[0]!,
      toBoundaryId: to[0]!,
      crossed: [...from.filter((b) => !toSet.has(b)), ...to.filter((b) => !fromSet.has(b)).reverse()],
    });
  }
  return out.sort((a, b) => a.flowId.localeCompare(b.flowId));
}
