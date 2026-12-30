import type { DetectedComponent } from "../core/types/component";
import { getRuleEngine } from "../rules";
import { normalizeProjectPath } from "./import-graph";

/**
 * The two ends of a data-access flow (DATAP-1040, data flows round C).
 *
 * A flow that reads or writes a store starts at the component whose code makes the call and
 * ends at the store that the call reaches. The caller is an API, service or auth service. The
 * store is a database, cache or storage component. The two are never the same component, so a
 * data-access flow that has the store at both ends cannot come out of here.
 */

export interface DataAccessCallSite {
  filePath: string;
  /** 1-based line of the call. */
  line: number;
  /** 1-based first and last line of the function or class that holds the call. */
  scopeStartLine: number;
  scopeEndLine: number;
  /**
   * `section_id` of the service section that holds the file. A call reaches the caller and the
   * store of its own section first: a monorepo with several modules has a caller and a store in
   * each, and a flow between two sections is dropped later.
   */
  sectionId?: string;
  /** The store kind that the call reaches, when the call says (a cache call): no other store is reached. */
  store?: string;
}

export interface DataAccessEndpoints {
  source: DetectedComponent;
  target: DetectedComponent;
}

const CALLER_SUBTYPES = ["api", "service", "auth_service", "application"];
const STORE_SUBTYPES = ["database", "cache", "storage"];
/** The roles to try when the path of the file names none, in order. */
const DEFAULT_CALLER_ROLES = ["service", "application", "api", "auth_service"];

function directoryOf(filePath: string): string[] {
  const parts = normalizeProjectPath(filePath).split("/");
  parts.pop();
  return parts;
}

/** Number of leading directories that two files share. */
function sharedDirectoryDepth(left: string, right: string): number {
  const a = directoryOf(left);
  const b = directoryOf(right);
  let depth = 0;
  while (depth < a.length && depth < b.length && a[depth] === b[depth]) depth += 1;
  return depth;
}

/** The roles that the path of the file names, in the order of the rules, without duplicates. */
export function callerRolesForPath(filePath: string): string[] {
  const pack = getRuleEngine().pack("data-access-caller", "subtype_preference");
  const path = normalizeProjectPath(filePath);
  const roles: string[] = [];
  for (const rule of pack.rules) {
    if (!pack.firstStringIn([rule], path)) continue;
    if (!roles.includes(rule.outcome.prefer)) roles.push(rule.outcome.prefer);
  }
  return roles;
}

interface ComponentIndex {
  /** Locations of each component by normalized file path. */
  byFile: Map<string, Map<string, Array<{ startLine: number; endLine: number }>>>;
  /** Components by asset sub type, in input order. */
  bySubType: Map<string, DetectedComponent[]>;
  /** Cache of the best shared directory depth per component and file. */
  depth: Map<string, number>;
}

const indexes = new WeakMap<DetectedComponent[], ComponentIndex>();

function indexOf(components: DetectedComponent[]): ComponentIndex {
  let index = indexes.get(components);
  if (index) return index;
  index = { byFile: new Map(), bySubType: new Map(), depth: new Map() };
  for (const component of components) {
    if (component.type !== "asset" || !component.subType) continue;
    const list = index.bySubType.get(component.subType);
    if (list) list.push(component);
    else index.bySubType.set(component.subType, [component]);
    const files = new Map<string, Array<{ startLine: number; endLine: number }>>();
    for (const location of component.sourceLocations ?? []) {
      const path = normalizeProjectPath(location.filePath);
      const entry = files.get(path);
      if (entry) entry.push(location);
      else files.set(path, [location]);
    }
    index.byFile.set(component.id, files);
  }
  indexes.set(components, index);
  return index;
}

function locationsInFile(component: DetectedComponent, filePath: string, index: ComponentIndex): Array<{ startLine: number; endLine: number }> {
  return index.byFile.get(component.id)?.get(normalizeProjectPath(filePath)) ?? [];
}

function lineDistance(location: { startLine: number; endLine: number }, line: number): number {
  if (line < location.startLine) return location.startLine - line;
  if (line > location.endLine) return line - location.endLine;
  return 0;
}

function nearestDistanceInFile(component: DetectedComponent, site: DataAccessCallSite, index: ComponentIndex): number | undefined {
  let best: number | undefined;
  for (const location of locationsInFile(component, site.filePath, index)) {
    const distance = lineDistance(location, site.line);
    if (best === undefined || distance < best) best = distance;
  }
  return best;
}

function bestSharedDepth(component: DetectedComponent, filePath: string, index: ComponentIndex): number {
  const key = `${component.id}\t${filePath}`;
  const cached = index.depth.get(key);
  if (cached !== undefined) return cached;
  let best = -1;
  for (const path of index.byFile.get(component.id)?.keys() ?? []) {
    best = Math.max(best, sharedDirectoryDepth(path, filePath));
  }
  index.depth.set(key, best);
  return best;
}

function sectionOf(component: DetectedComponent): string {
  const id = component.properties?.section_id;
  return typeof id === "string" ? id.trim() : "";
}

function inSection(component: DetectedComponent, site: DataAccessCallSite): boolean {
  return !!site.sectionId && sectionOf(component) === site.sectionId;
}

function byId(left: DetectedComponent, right: DetectedComponent): number {
  return left.id.localeCompare(right.id);
}

/**
 * A caller component that sits inside the function or class that makes the call. This is the
 * strongest evidence, so it comes before the role that the path names.
 */
function enclosedCaller(components: DetectedComponent[], site: DataAccessCallSite): DetectedComponent | undefined {
  const index = indexOf(components);
  let best: { component: DetectedComponent; distance: number } | undefined;
  for (const subType of CALLER_SUBTYPES) {
   for (const component of index.bySubType.get(subType) ?? []) {
    for (const location of locationsInFile(component, site.filePath, index)) {
      const inside = location.startLine >= site.scopeStartLine && location.startLine <= site.scopeEndLine;
      const covers = location.startLine <= site.line && location.endLine >= site.line;
      if (!inside && !covers) continue;
      const distance = lineDistance(location, site.line);
      if (!best || distance < best.distance || (distance === best.distance && byId(component, best.component) < 0)) {
        best = { component, distance };
      }
    }
   }
  }
  return best?.component;
}

/** The component of one sub type that is closest to the file: in the file, then by shared directories. */
function closestOfSubType(
  components: DetectedComponent[],
  site: DataAccessCallSite,
  subType: string,
  sameSectionOnly = false,
): DetectedComponent | undefined {
  const index = indexOf(components);
  const candidates = (index.bySubType.get(subType) ?? []).filter((component) => !sameSectionOnly || inSection(component, site));
  if (candidates.length === 0) return undefined;
  const ranked = candidates
    .map((component) => ({
      component,
      inFile: nearestDistanceInFile(component, site, index),
      depth: bestSharedDepth(component, site.filePath, index),
    }))
    .sort((left, right) => {
      if ((left.inFile !== undefined) !== (right.inFile !== undefined)) return left.inFile !== undefined ? -1 : 1;
      if (left.inFile !== undefined && right.inFile !== undefined && left.inFile !== right.inFile) return left.inFile - right.inFile;
      if (left.depth !== right.depth) return right.depth - left.depth;
      return byId(left.component, right.component);
    });
  return ranked[0]!.component;
}

/** The component whose code makes the call. */
export function resolveDataAccessCaller(components: DetectedComponent[], site: DataAccessCallSite): DetectedComponent | undefined {
  const enclosed = enclosedCaller(components, site);
  if (enclosed) return enclosed;
  const pathRoles = callerRolesForPath(site.filePath);
  // Without a service, service code starts at the application, also when its folder is named server or api.
  const first = pathRoles[0] === "service" ? ["service", "application"] : [];
  const roles = [...new Set([...first, ...pathRoles, ...DEFAULT_CALLER_ROLES])];
  // The module that holds the file comes first; another module's caller is the last resort.
  if (site.sectionId) {
    for (const role of roles) {
      const found = closestOfSubType(components, site, role, true);
      if (found) return found;
    }
  }
  for (const role of roles) {
    const found = closestOfSubType(components, site, role);
    if (found) return found;
  }
  return undefined;
}

/**
 * The API that receives a request at the call site: the one inside the handler, then the closest one of the
 * section, then of the project. Code without an API near it does not receive requests: a library or a service
 * object can also have a hash with the name `params`.
 */
export function resolveRequestReceiver(components: DetectedComponent[], site: DataAccessCallSite): DetectedComponent | undefined {
  const enclosed = enclosedCaller(components, site);
  if (enclosed?.subType === "api") return enclosed;
  return (site.sectionId ? closestOfSubType(components, site, "api", true) : undefined) ?? closestOfSubType(components, site, "api");
}

/** The store that the call reaches: a database first, then a cache or storage. */
export function resolveDataAccessStore(components: DetectedComponent[], site: DataAccessCallSite): DetectedComponent | undefined {
  const order = site.store ? [site.store] : STORE_SUBTYPES;
  if (site.sectionId) {
    for (const subType of order) {
      const found = closestOfSubType(components, site, subType, true);
      if (found) return found;
    }
  }
  for (const subType of order) {
    const found = closestOfSubType(components, site, subType);
    if (found) return found;
  }
  return undefined;
}

export function resolveDataAccessEndpoints(
  components: DetectedComponent[],
  site: DataAccessCallSite,
): DataAccessEndpoints | undefined {
  const source = resolveDataAccessCaller(components, site);
  const target = resolveDataAccessStore(components, site);
  if (!source || !target || source.id === target.id) return undefined;
  return { source, target };
}
