import { API_GROUP_PROPERTY, isApiGroupComponent, wordsOfName } from "./api-group";
import { instanceOfComponent } from "./instance-group";
import { FRAMEWORK_EXTENSION_STRATEGY } from "../patterns/detectors/auth-extension-classes";
import type {
  DetectedComponent,
  DetectedFromRef,
} from "../core/types/component";
import { ruleIdField } from "../rules/provenance";
import { mergedDeclaredOnly, withoutDeclaredOnly } from "./declared-only";
import type { SourceLocation } from "../core/types/file";
import {
  isConcreteServiceSectionId,
  sectionHasHttpRouteOrHandler,
} from "../core/sectioning/section-runtime";
import { signalsOf } from "../data-flow/rule-signals";
import { hasTerraformAddress } from "../core/terraform/component-predicates";
import { loadClassifierConfig, type NameNormalizationConfig } from "./config";
import { normalizeComponentName, toDisplayName } from "./naming";
import { mergePropertyEvidenceMaps } from "./property-evidence";
import { getSectionIdFromProperties } from "./sectioning";
import { wordList } from "../rules/word-list";

function aggregateComponentConfidence(
  components: DetectedComponent[],
  strategy: "max" | "average",
): number {
  if (components.length === 0) return 0;

  if (strategy === "average") {
    const sum = components.reduce((acc, c) => acc + c.confidence, 0);
    return Math.min(1, Math.max(0, sum / components.length));
  }

  const max = components.reduce(
    (acc, c) => (c.confidence > acc ? c.confidence : acc),
    0,
  );
  return Math.min(1, Math.max(0, max));
}

export function mergeProperties(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): void {
  for (const [key, value] of Object.entries(source)) {
    if (key === "propertyEvidence") {
      const merged = mergePropertyEvidenceMaps(target.propertyEvidence, value);
      if (merged) target.propertyEvidence = merged;
      else delete target.propertyEvidence;
      continue;
    }
    if (!(key in target)) {
      target[key] = value;
      continue;
    }

    const existing = target[key];
    if (existing === value) {
      continue;
    }

    const existingArray = Array.isArray(existing) ? existing : [existing];
    const incomingArray = Array.isArray(value) ? value : [value];

    const merged: unknown[] = [...existingArray];
    for (const v of incomingArray) {
      if (!merged.includes(v)) {
        merged.push(v);
      }
    }

    target[key] = merged;
  }
}

export function dedupeSourceLocations(
  locations: SourceLocation[],
): SourceLocation[] {
  const seen = new Set<string>();
  const result: SourceLocation[] = [];

  for (const loc of locations) {
    const key = `${loc.filePath}:${loc.startLine}:${loc.endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(loc);
  }

  return result;
}

export function compareSourceLocations(
  a: SourceLocation,
  b: SourceLocation,
): number {
  const fileCmp = a.filePath.localeCompare(b.filePath);
  if (fileCmp !== 0) return fileCmp;
  if (a.startLine !== b.startLine) return a.startLine - b.startLine;
  if (a.endLine !== b.endLine) return a.endLine - b.endLine;
  return 0;
}

export function compareDetectedFromRefs(
  a: DetectedFromRef,
  b: DetectedFromRef,
): number {
  const patternCmp = String(a.pattern).localeCompare(String(b.pattern));
  if (patternCmp !== 0) return patternCmp;

  const al = a.sourceLocation;
  const bl = b.sourceLocation;
  if (!al && !bl) return 0;
  if (!al) return 1;
  if (!bl) return -1;
  return compareSourceLocations(al, bl);
}

function compareComponentsForDeterministicBase(
  a: DetectedComponent,
  b: DetectedComponent,
): number {
  if (a.confidence !== b.confidence) return b.confidence - a.confidence;
  const nameCmp = a.name.localeCompare(b.name);
  if (nameCmp !== 0) return nameCmp;
  const typeCmp = a.type.localeCompare(b.type);
  if (typeCmp !== 0) return typeCmp;
  return a.id.localeCompare(b.id);
}

function buildComponentDedupeKey(
  component: DetectedComponent,
  nameNormalization: NameNormalizationConfig,
): string {
  const sectionId = getSectionIdFromProperties(component.properties);

  if (component.type === "asset") {
    const tfAddr = component.properties?.terraform_address;
    if (
      typeof tfAddr === "string" &&
      tfAddr.trim() &&
      !tfAddr.trim().startsWith("provider.")
    ) {
      return `asset:tf:${sectionId}:${tfAddr.trim().toLowerCase()}`;
    }
  }

  if (component.type === "asset" && component.subType === "database") {
    // Two named connections of one engine are two stores (components round 3); mergeDatabaseAssetsByType joins a lone one back.
    const instance = instanceOfComponent(component);
    return `asset:database:${sectionId}:${getDatabaseCanonicalKey(component)}${instance ? `:instance:${instance.key.toLowerCase()}` : ""}`;
  }

  // One controller or router is its own API: it does not merge with a service of the same name
  // (`Access API` and the `Access` service), nor with an API group of another key (components round 2).
  if (isApiGroupComponent(component)) {
    return `asset:api-group:${sectionId}:${String(component.properties[API_GROUP_PROPERTY]).trim().toLowerCase()}`;
  }

  if (component.type === "asset" && component.subType === "auth_service") {
    // The credentials of two models are two auth services even when the same strategy reads both (components round 2).
    const instance = instanceOfComponent(component);
    if (instance) {
      return `asset:auth_service:${sectionId}:instance:${instance.key.toLowerCase()}`;
    }
    // Distinct auth services in one section stay separate (they carry distinct
    // names); the same library detected across many files collapses to one node.
    const normalized = normalizeComponentName(
      component.name,
      nameNormalization,
    );
    const keyName = normalized || component.name.trim().toLowerCase();
    if (keyName) {
      return `asset:auth_service:${sectionId}:${keyName}`;
    }
    const primaryFile = component.sourceLocations[0]?.filePath;
    if (primaryFile) {
      return `asset:auth_service:${sectionId}:${primaryFile
        .replace(/\\/g, "/")
        .toLowerCase()}`;
    }
  }

  if (component.type === "third_party") {
    const serviceName = component.properties.serviceName;
    if (typeof serviceName === "string" && serviceName.trim()) {
      const key = serviceName.trim().toLowerCase();
      // Endpoints of one service routed to another subtype stay separate (DATAP-818).
      const routed = component.properties.thirdPartySubType;
      const subtypeKey = typeof routed === "string" && routed.trim() ? `:${component.subType ?? routed}` : "";
      return `third_party:${sectionId}:${key}${subtypeKey}`;
    }

    const normalized = normalizeComponentName(
      component.name,
      nameNormalization,
    );
    const keyName =
      normalized || component.name.trim().toLowerCase() || "<unknown>";
    return `third_party:${sectionId}:${keyName}`;
  }

  const normalized = normalizeComponentName(component.name, nameNormalization);
  const keyName =
    normalized || component.name.trim().toLowerCase() || "<unknown>";
  return `${component.type}:${sectionId}:${keyName}`;
}

/** Map client/database identifiers to a canonical key for merging same logical DB per project. */
export function getDatabaseCanonicalKey(component: DetectedComponent): string {
  const dbType = component.properties.databaseType;
  if (typeof dbType === "string" && dbType.trim()) {
    return dbType.trim().toLowerCase();
  }
  const client = component.properties.client;
  if (typeof client === "string" && client.trim()) {
    const c = client.trim().toLowerCase();
    if (c === "supabase" || c === "pg" || c === "postgres") return "postgres";
    if (c === "redis") return "redis";
    if (c === "mongo" || c === "mongoose") return "mongo";
    if (c === "mysql" || c === "mysql2") return "mysql";
    return c;
  }
  const fallbackName = (component.name || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
  return fallbackName || component.id;
}

export function dedupeComponents(
  components: DetectedComponent[],
): DetectedComponent[] {
  if (!components || components.length === 0) {
    return [];
  }

  const config = loadClassifierConfig();
  const groups = new Map<string, DetectedComponent[]>();

  for (const component of components) {
    const key = buildComponentDedupeKey(component, config.nameNormalization);
    const list = groups.get(key);
    if (list) {
      list.push(component);
    } else {
      groups.set(key, [component]);
    }
  }

  const deduped: DetectedComponent[] = [];

  for (const [, group] of groups) {
    const groupSorted = [...group].sort(compareComponentsForDeterministicBase);
    const base = groupSorted[0];

    let subType = base.subType;
    if (!subType) {
      subType = groupSorted.find((c) => c.subType)?.subType;
    }

    const confidence = aggregateComponentConfidence(
      groupSorted,
      config.resolution.confidenceAggregation,
    );

    const allLocations: SourceLocation[] = [];
    for (const c of groupSorted) {
      allLocations.push(...c.sourceLocations);
    }
    const sourceLocations = dedupeSourceLocations(allLocations).sort(
      compareSourceLocations,
    );

    const detectedFromMap = new Map<string, DetectedFromRef>();
    for (const c of groupSorted) {
      for (const ref of c.detectedFrom) {
        const loc = ref.sourceLocation;
        const locKey =
          loc != null
            ? `${ref.pattern}:${loc.filePath}:${loc.startLine}:${loc.endLine}`
            : `${ref.pattern}:<no-location>`;
        if (!detectedFromMap.has(locKey)) {
          detectedFromMap.set(locKey, ref);
        }
      }
    }
    const detectedFrom = Array.from(detectedFromMap.values()).sort(
      compareDetectedFromRefs,
    );

    const mergedProperties: Record<string, unknown> = {};
    for (const c of groupSorted) {
      mergeProperties(mergedProperties, c.properties);
    }

    deduped.push({
      ...withoutDeclaredOnly(base),
      subType,
      confidence,
      detectedFrom,
      sourceLocations,
      properties: mergedProperties,
      ...ruleIdField(...groupSorted),
      ...mergedDeclaredOnly(groupSorted),
    });
  }

  deduped.sort((a, b) => {
    const nameCompare = a.name.localeCompare(b.name);
    if (nameCompare !== 0) return nameCompare;
    return a.type.localeCompare(b.type);
  });

  return deduped;
}

/**
 * Identity providers are external SaaS: the same vendor (e.g. Auth0) detected from
 * backend guards and frontend routes should be one third_party node so data-flow
 * detection targets a single id. Per-section dedupe keys intentionally keep other
 * third_party vendors separate.
 */
function getGlobalIdentityProviderMergeKey(
  component: DetectedComponent,
): string | undefined {
  if (component.type !== "third_party") return undefined;
  const svcRaw = component.properties?.serviceName;
  const svc = typeof svcRaw === "string" ? svcRaw.trim().toLowerCase() : "";
  const nm = (component.name || "").trim().toLowerCase();
  const hay = `${svc} ${nm}`;

  if (hay.includes("auth0")) return "idp:auth0";
  if (hay.includes("okta")) return "idp:okta";
  if (hay.includes("clerk")) return "idp:clerk";
  if (hay.includes("keycloak")) return "idp:keycloak";
  if (hay.includes("cognito")) return "idp:cognito";
  if (hay.includes("stytch")) return "idp:stytch";
  if (hay.includes("azure") && (hay.includes("ad") || hay.includes("b2c"))) {
    return "idp:azure_ad";
  }

  return undefined;
}

/** Prefer merge base with repo paths under `backend/` so one IdP node stays section-scoped to API/auth code, not only the SPA. */
function backendEvidencePathScore(component: DetectedComponent): number {
  const pathMatchesBackend = (filePath: string): boolean =>
    signalsOf("path-conventions").has(filePath, "backend_directory");

  let n = 0;
  for (const loc of component.sourceLocations) {
    if (pathMatchesBackend(loc.filePath)) n += 1;
  }
  for (const ref of component.detectedFrom) {
    const fp = ref.sourceLocation?.filePath;
    if (typeof fp === "string" && pathMatchesBackend(fp)) n += 1;
  }
  return n;
}

function compareIdentityProviderMergeBase(
  a: DetectedComponent,
  b: DetectedComponent,
): number {
  const scoreDelta = backendEvidencePathScore(b) - backendEvidencePathScore(a);
  if (scoreDelta !== 0) return scoreDelta;
  return compareComponentsForDeterministicBase(a, b);
}

export function mergeGlobalIdentityProviderThirdParties(
  components: DetectedComponent[],
): DetectedComponent[] {
  if (!components?.length) return [];

  const config = loadClassifierConfig();
  const groups = new Map<string, DetectedComponent[]>();

  for (const c of components) {
    const key = getGlobalIdentityProviderMergeKey(c);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }

  const removeIds = new Set<string>();
  const mergedByCanonicalId = new Map<string, DetectedComponent>();

  for (const [, group] of groups) {
    if (group.length < 2) continue;

    const groupSorted = [...group].sort(compareIdentityProviderMergeBase);
    const base = groupSorted[0]!;

    let subType = base.subType;
    if (!subType) {
      subType = groupSorted.find((c) => c.subType)?.subType;
    }

    const confidence = aggregateComponentConfidence(
      groupSorted,
      config.resolution.confidenceAggregation,
    );

    const allLocations: SourceLocation[] = [];
    for (const c of groupSorted) {
      allLocations.push(...c.sourceLocations);
    }
    const sourceLocations = dedupeSourceLocations(allLocations).sort(
      compareSourceLocations,
    );

    const detectedFromMap = new Map<string, DetectedFromRef>();
    for (const c of groupSorted) {
      for (const ref of c.detectedFrom) {
        const loc = ref.sourceLocation;
        const locKey =
          loc != null
            ? `${ref.pattern}:${loc.filePath}:${loc.startLine}:${loc.endLine}`
            : `${ref.pattern}:<no-location>`;
        if (!detectedFromMap.has(locKey)) {
          detectedFromMap.set(locKey, ref);
        }
      }
    }
    const detectedFrom = Array.from(detectedFromMap.values()).sort(
      compareDetectedFromRefs,
    );

    const mergedProperties: Record<string, unknown> = {};
    for (const c of groupSorted) {
      mergeProperties(mergedProperties, c.properties);
    }

    // Keep a single section scope for tooling that expects string section_id.
    mergedProperties.section_id = base.properties.section_id;
    mergedProperties.section_label = base.properties.section_label;
    mergedProperties.section_role = base.properties.section_role;

    const merged: DetectedComponent = {
      ...withoutDeclaredOnly(base),
      subType,
      confidence,
      detectedFrom,
      sourceLocations,
      properties: mergedProperties,
      ...ruleIdField(...groupSorted),
      ...mergedDeclaredOnly(groupSorted),
    };

    mergedByCanonicalId.set(base.id, merged);
    for (let i = 1; i < groupSorted.length; i++) {
      removeIds.add(groupSorted[i]!.id);
    }
  }

  const out: DetectedComponent[] = [];
  for (const c of components) {
    if (removeIds.has(c.id)) continue;
    out.push(mergedByCanonicalId.get(c.id) ?? c);
  }

  out.sort((a, b) => {
    const nameCompare = a.name.localeCompare(b.name);
    if (nameCompare !== 0) return nameCompare;
    return a.type.localeCompare(b.type);
  });

  return out;
}

const SPECIFIC_SQL_ENGINES = wordList("classifier-names", "specific_sql_engine");

function isGenericSqlDatabaseType(databaseType: unknown): boolean {
  return databaseType === "sql" || databaseType == null || databaseType === "";
}

/**
 * An ORM or SQL client that does not name its engine (MyBatis, a DbContext with no
 * provider call, JdbcTemplate) is `sql`. When the same section names exactly one SQL
 * engine elsewhere (a datasource URL, a driver dependency, an EF provider call), that
 * generic node is the same database (DATAP-782).
 */
export function alignGenericSqlClientsWithSectionEngine(
  components: DetectedComponent[],
): DetectedComponent[] {
  if (!components?.length) return [];

  const databaseComponentsBySection = new Map<string, DetectedComponent[]>();
  for (const component of components) {
    if (component.type !== "asset" || component.subType !== "database")
      continue;
    const sectionId = getSectionIdFromProperties(component.properties);
    const list = databaseComponentsBySection.get(sectionId);
    if (list) list.push(component);
    else databaseComponentsBySection.set(sectionId, [component]);
  }

  const engineByGenericComponentId = new Map<string, string>();
  for (const sectionDatabaseComponents of databaseComponentsBySection.values()) {
    const namedEngines = new Set<string>();
    for (const component of sectionDatabaseComponents) {
      const databaseType = component.properties?.databaseType;
      if (typeof databaseType === "string" && SPECIFIC_SQL_ENGINES.has(databaseType)) {
        namedEngines.add(databaseType);
      }
    }
    if (namedEngines.size !== 1) continue;
    const onlyEngine = [...namedEngines][0];
    for (const component of sectionDatabaseComponents) {
      if (isGenericSqlDatabaseType(component.properties?.databaseType)) {
        engineByGenericComponentId.set(component.id, onlyEngine);
      }
    }
  }
  if (engineByGenericComponentId.size === 0) return components;

  return components.map((component) => {
    const engine = engineByGenericComponentId.get(component.id);
    if (!engine) return component;
    return {
      ...component,
      properties: { ...component.properties, databaseType: engine },
    };
  });
}

export function mergeDatabaseAssetsByType(
  components: DetectedComponent[],
): DetectedComponent[] {
  if (!components?.length) return [];

  const config = loadClassifierConfig();
  const databaseComponents: DetectedComponent[] = [];
  const other: DetectedComponent[] = [];

  for (const c of components) {
    if (c.type === "asset" && c.subType === "database") {
      databaseComponents.push(c);
    } else {
      other.push(c);
    }
  }

  if (databaseComponents.length <= 1) {
    return components;
  }

  const byKey = new Map<string, DetectedComponent[]>();
  for (const c of databaseComponents) {
    const sectionId = getSectionIdFromProperties(c.properties);
    const key = `${sectionId}::${getDatabaseCanonicalKey(c)}`;
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }

  const merged: DetectedComponent[] = [];
  const byKeyEntries = Array.from(byKey.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  );

  // A section with two or more named connections of one engine keeps one store per connection; the findings that
  // name no connection stay apart from them. With one connection or none, the engine is one store.
  const groups: DetectedComponent[][] = [];
  for (const [, group] of byKeyEntries) {
    const instanceKeys = new Set(group.map((c) => instanceOfComponent(c)?.key.toLowerCase()).filter((k): k is string => k !== undefined));
    if (instanceKeys.size < 2) {
      groups.push(group);
      continue;
    }
    const byInstance = new Map<string, DetectedComponent[]>();
    for (const c of group) {
      const key = instanceOfComponent(c)?.key.toLowerCase() ?? "";
      byInstance.set(key, [...(byInstance.get(key) ?? []), c]);
    }
    for (const key of [...byInstance.keys()].sort()) groups.push(byInstance.get(key)!);
  }

  for (const group of groups) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }
    const groupSorted = [...group].sort(compareComponentsForDeterministicBase);
    const base = groupSorted[0];

    let subType = base.subType;
    if (!subType) {
      subType = groupSorted.find((c) => c.subType)?.subType;
    }
    const confidence = aggregateComponentConfidence(
      groupSorted,
      config.resolution.confidenceAggregation,
    );
    const allLocations: SourceLocation[] = [];
    for (const c of groupSorted) allLocations.push(...c.sourceLocations);
    const sourceLocations = dedupeSourceLocations(allLocations).sort(
      compareSourceLocations,
    );
    const detectedFromMap = new Map<string, DetectedFromRef>();
    for (const c of groupSorted) {
      for (const ref of c.detectedFrom) {
        const loc = ref.sourceLocation;
        const locKey =
          loc != null
            ? `${ref.pattern}:${loc.filePath}:${loc.startLine}:${loc.endLine}`
            : `${ref.pattern}:<no-location>`;
        if (!detectedFromMap.has(locKey)) detectedFromMap.set(locKey, ref);
      }
    }
    const detectedFrom = Array.from(detectedFromMap.values()).sort(
      compareDetectedFromRefs,
    );
    const mergedProperties: Record<string, unknown> = {};
    for (const c of groupSorted)
      mergeProperties(mergedProperties, c.properties);

    const preferredName =
      base.properties.databaseType ?? base.properties.client ?? base.name;
    const displayName =
      typeof preferredName === "string" ? preferredName.trim() : base.name;
    const name =
      displayName.length > 0
        ? toDisplayName(displayName.toLowerCase(), displayName)
        : base.name;

    merged.push({
      ...withoutDeclaredOnly(base),
      name,
      subType,
      confidence,
      detectedFrom,
      sourceLocations,
      properties: mergedProperties,
      ...ruleIdField(...groupSorted),
      ...mergedDeclaredOnly(groupSorted),
    });
  }

  merged.sort((a, b) => a.name.localeCompare(b.name));
  return [...other, ...merged].sort((a, b) => {
    const nameCompare = a.name.localeCompare(b.name);
    if (nameCompare !== 0) return nameCompare;
    return a.type.localeCompare(b.type);
  });
}

export function compactAuthServiceComponents(
  components: DetectedComponent[],
): DetectedComponent[] {
  if (!components?.length) return [];

  const canonicalized = components.map((component) => {
    if (component.type !== "asset" || component.subType !== "auth_service") {
      return component;
    }

    const framework = component.properties.framework;
    const strategy = component.properties.strategy;
    // A class that implements a framework's authentication extension point is named by the class (components round 3).
    const strategies = Array.isArray(strategy) ? strategy : [strategy];
    const extensionInstance = strategies.includes(FRAMEWORK_EXTENSION_STRATEGY) ? instanceOfComponent(component) : undefined;
    if (extensionInstance) {
      return { ...component, name: wordsOfName(extensionInstance.name).join(" ") };
    }
    if (framework !== "rails" || typeof strategy !== "string") {
      return component;
    }

    // The credentials of one model are one auth service, named by the model (components round 2).
    const instance = instanceOfComponent(component);
    if (instance) {
      return { ...component, name: `${wordsOfName(instance.name).join(" ")} Auth` };
    }

    const canonicalStrategy =
      strategy === "session_cookie" ? "session" : strategy.trim().toLowerCase();
    if (!canonicalStrategy) return component;

    return {
      ...component,
      name: toDisplayName(canonicalStrategy, canonicalStrategy),
    };
  });

  return dedupeComponents(canonicalized);
}

function isCSharpSourcePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  return normalized.endsWith(".cs") || normalized.endsWith(".csproj");
}

/**
 * C# class libraries often hold the database and auth registration while the
 * only HTTP routes live in another project. Other languages keep their own
 * nodes: folding them would merge Terraform, PHP, and Python databases.
 */
function isFoldableCSharpInfrastructure(component: DetectedComponent): boolean {
  if (hasTerraformAddress(component)) return false;
  const paths = (component.sourceLocations ?? []).map((loc) => loc.filePath);
  if (paths.length === 0) return false;
  return paths.every(isCSharpSourcePath);
}

/**
 * When exactly one section has HTTP routes, C# auth services and databases
 * that were detected only in a section with no routes are moved onto that
 * routed section. Two services that each expose routes keep their own nodes.
 */
export function foldUnroutedInfrastructureIntoRoutedSection(
  components: DetectedComponent[],
): DetectedComponent[] {
  if (!components?.length) return [];

  const routedSectionIds = new Set<string>();
  for (const component of components) {
    const sectionId = getSectionIdFromProperties(component.properties);
    if (!isConcreteServiceSectionId(sectionId)) continue;
    if (sectionHasHttpRouteOrHandler(components, sectionId)) {
      routedSectionIds.add(sectionId);
    }
  }
  if (routedSectionIds.size !== 1) return components;

  const targetSectionId = [...routedSectionIds][0];
  const targetSample = components.find(
    (component) =>
      getSectionIdFromProperties(component.properties) === targetSectionId,
  );

  return components.map((component) => {
    if (!isFoldableCSharpInfrastructure(component)) return component;
    if (component.type !== "asset") return component;
    if (
      component.subType !== "database" &&
      component.subType !== "auth_service"
    ) {
      return component;
    }
    const sectionId = getSectionIdFromProperties(component.properties);
    if (!isConcreteServiceSectionId(sectionId)) return component;
    if (sectionId === targetSectionId) return component;
    if (routedSectionIds.has(sectionId)) return component;

    return {
      ...component,
      properties: {
        ...component.properties,
        section_id: targetSectionId,
        ...(typeof targetSample?.properties?.section_label === "string"
          ? { section_label: targetSample.properties.section_label }
          : {}),
        ...(typeof targetSample?.properties?.section_role === "string"
          ? { section_role: targetSample.properties.section_role }
          : {}),
      },
    };
  });
}
