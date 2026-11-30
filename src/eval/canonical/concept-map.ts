import { loadPiiSignalRules } from "../../pii-signals/pii-signal-rules";
import {
  loadPersonalDataTaxonomy,
  personalDataAncestry,
} from "../../pii-signals/personal-data-taxonomy";

/**
 * Detector rule id -> taxonomy concept, for evaluation (DATAP-947). A rule's id is the
 * personal-data type it detects (`pd:EmailAddress`), so the concept leaf is the rule id and
 * the ancestry is its chain in patterns/personal-data-taxonomy.yaml, top-level DPV category
 * first. Lookups ignore case, because evaluation keys are compared lower-cased; results keep
 * the taxonomy's spelling.
 */

export interface PersonalDataConceptMapEntry {
  ruleId: string;
  conceptLeaf: string;
  conceptAncestry: readonly string[];
}

export interface PersonalDataConceptMap {
  /** The taxonomy's version. */
  version: string;
  entries: readonly PersonalDataConceptMapEntry[];
}

let cachedMap: PersonalDataConceptMap | undefined;
let cachedByRuleId: Map<string, PersonalDataConceptMapEntry> | undefined;

export function clearPersonalDataConceptMapCacheForTest(): void {
  cachedMap = undefined;
  cachedByRuleId = undefined;
}

/** Case-insensitive lookup key for a concept CURIE. */
export function normalizeConceptToken(token: string): string {
  return token.trim().toLowerCase();
}

export function loadPersonalDataConceptMap(): PersonalDataConceptMap {
  if (cachedMap) return cachedMap;
  const entries = loadPiiSignalRules().map((rule) => ({
    ruleId: rule.id,
    conceptLeaf: rule.id,
    conceptAncestry: personalDataAncestry(rule.id),
  }));
  cachedMap = { version: loadPersonalDataTaxonomy().version, entries };
  cachedByRuleId = new Map(entries.map((entry) => [normalizeConceptToken(entry.ruleId), entry]));
  return cachedMap;
}

/** Lookup a concept-map entry without throwing when the rule id is unknown. */
export function tryRuleIdToConceptEntry(ruleId: string): PersonalDataConceptMapEntry | undefined {
  loadPersonalDataConceptMap();
  return cachedByRuleId?.get(normalizeConceptToken(ruleId));
}

function requireEntry(ruleId: string): PersonalDataConceptMapEntry {
  const entry = tryRuleIdToConceptEntry(ruleId);
  if (!entry) {
    throw new Error(`No detector rule detects '${ruleId}' (patterns/pii-signals.rules.yaml)`);
  }
  return entry;
}

/** Canonical concept leaf for a detector rule id: the rule's taxonomy concept. */
export function ruleIdToConceptLeaf(ruleId: string): string {
  return requireEntry(ruleId).conceptLeaf;
}

/** Taxonomy ancestry for a detector rule id; the last element is the concept leaf. */
export function ruleIdToAncestry(ruleId: string): readonly string[] {
  return requireEntry(ruleId).conceptAncestry;
}

/**
 * Ancestry of any taxonomy concept, matched without case (`pd:emailaddress` works), or
 * undefined when the token is not a concept. Gold labels name concepts at any depth.
 */
export function tryConceptAncestry(token: string): readonly string[] | undefined {
  const wanted = normalizeConceptToken(token);
  for (const id of loadPersonalDataTaxonomy().concepts.keys()) {
    if (normalizeConceptToken(id) === wanted) return personalDataAncestry(id);
  }
  return undefined;
}

/**
 * Taxonomy concepts no detector rule detects (`pd:Name`, `pd:OfficialID`, `pd:Street`). Gold
 * may label an item with one; the scanner never reports one as a data item.
 */
export function categoryOnlyConcepts(): readonly string[] {
  const detected = new Set(loadPiiSignalRules().map((rule) => rule.id));
  return [...loadPersonalDataTaxonomy().concepts.keys()].filter((id) => !detected.has(id));
}

/**
 * The detector rule for a source field-name suffix (`email`, `phone_number`): a rule whose
 * name words, joined by `_`, spell the suffix. Undefined when no rule's words do.
 */
export function ruleIdForFieldSuffix(suffix: string): string | undefined {
  const wanted = suffix.trim().toLowerCase();
  return loadPiiSignalRules().find((rule) => rule.nameWords.join("_") === wanted)?.id;
}
