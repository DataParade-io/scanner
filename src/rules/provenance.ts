/**
 * Rule provenance helpers (DATAP-1009). One place that unions rule ids, looks a rule up and
 * builds the `rules` list of a scan result. Callers pass rule ids or engine matches; they do
 * not sort or deduplicate themselves.
 */
import type { RuleProvenance, ScanRuleRef } from "../core/types/provenance";
import { getRuleEngine, ruleIdOfRegex } from "./engine";

type IdSource = string | readonly string[] | RuleProvenance | { ruleId?: string } | { rule: { id: string } } | undefined | null;

function idsOf(source: IdSource): readonly string[] {
  if (source === undefined || source === null) return [];
  if (typeof source === "string") return [source];
  if (Array.isArray(source)) return source as readonly string[];
  const obj = source as { producedByRules?: string[]; ruleId?: string; rule?: { id: string } };
  if (obj.producedByRules) return obj.producedByRules;
  if (typeof obj.ruleId === "string") return [obj.ruleId];
  if (obj.rule && typeof obj.rule.id === "string") return [obj.rule.id];
  return [];
}

/**
 * The sorted union of rule ids. A source is an id, a list of ids, a fact with
 * `producedByRules`, or an engine match (`ruleId` or `rule.id`). Returns undefined when
 * there is none, so a caller can leave the field off.
 */
export function mergeRuleIds(...sources: IdSource[]): string[] | undefined {
  const set = new Set<string>();
  for (const source of sources) for (const id of idsOf(source)) set.add(id);
  return set.size === 0 ? undefined : [...set].sort();
}

/** Sets `producedByRules` on the target to the union of the sources and its own ids, or leaves it off. */
export function addRuleIds<T extends RuleProvenance>(target: T, ...sources: IdSource[]): T {
  const merged = mergeRuleIds(target, ...sources);
  if (merged) target.producedByRules = merged;
  else delete target.producedByRules;
  return target;
}

/** A copy of the fields to spread into a new fact: `{ ...ruleIdField(match) }`. */
export function ruleIdField(...sources: IdSource[]): RuleProvenance {
  const merged = mergeRuleIds(...sources);
  return merged ? { producedByRules: merged } : {};
}

/**
 * `{ producedByRules }` for the rules that own these compiled regexes, or `{}` when none does.
 * A detector spreads it into the finding it creates from a match of the regex:
 * `{ pattern, name, ...regexRuleField(regex) }`. Pass every regex that took part in the match.
 */
export function regexRuleField(...regexes: Array<RegExp | undefined>): RuleProvenance {
  return ruleIdField(regexes.map((regex) => ruleIdOfRegex(regex)).filter((id): id is string => id !== undefined));
}

/** The rule as `ScanResult.rules` lists it, or undefined for an id that is not an engine rule. */
export function describeRule(id: string): ScanRuleRef | undefined {
  const found = getRuleEngine().ruleWithPack(id);
  if (!found) return undefined;
  return { id, reason: found.rule.reason, pack: found.pack.id, packVersion: `v${found.pack.version}` };
}

/** Rule ids in every `producedByRules` array under `root`, at any depth. */
export function collectRuleIds(root: unknown, into: Set<string> = new Set()): Set<string> {
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === "producedByRules" && Array.isArray(child)) {
        for (const id of child) if (typeof id === "string") into.add(id);
      } else visit(child);
    }
  };
  visit(root);
  return into;
}

/**
 * The rules list for a set of ids: each rule once, sorted by id. An id that is not an engine
 * rule is returned in `unresolved` and left out.
 */
export function buildRuleCatalog(ids: Iterable<string>): { rules: ScanRuleRef[]; unresolved: string[] } {
  const rules: ScanRuleRef[] = [];
  const unresolved: string[] = [];
  for (const id of [...new Set(ids)].sort()) {
    const ref = describeRule(id);
    if (ref) rules.push(ref);
    else unresolved.push(id);
  }
  return { rules, unresolved };
}
