import { buildRuleCatalog, collectRuleIds } from "../../rules/provenance";
import type { OrchestratorScanResult } from "./orchestrator-result";

/** Removes ids from every `producedByRules` under `root`; an emptied array removes the field. */
function pruneRuleIds(root: unknown, drop: ReadonlySet<string>): void {
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const record = value as Record<string, unknown>;
    for (const [key, child] of Object.entries(record)) {
      if (key === "producedByRules" && Array.isArray(child)) {
        const kept = child.filter((id) => !drop.has(id as string));
        if (kept.length === 0) delete record[key];
        else record[key] = kept;
      } else visit(child);
    }
  };
  visit(root);
}

/**
 * Sets `scanResult.rules` to the rules named in any `producedByRules` of the scan: components,
 * flows, data actions, occurrences and data items. Each rule is listed once, sorted by id.
 * An id that is not a loaded rule is removed from the facts, so every id resolves (DATAP-1009).
 * Safe to call more than once; it reads the facts as they are.
 */
export function attachRuleCatalog(result: OrchestratorScanResult): OrchestratorScanResult {
  const ids = new Set<string>();
  collectRuleIds(result.scanResult, ids);
  collectRuleIds(result.occurrences, ids);
  collectRuleIds(result.dataItems, ids);
  collectRuleIds(result.storedFields, ids);
  const { rules, unresolved } = buildRuleCatalog(ids);
  if (unresolved.length > 0) {
    const drop = new Set(unresolved);
    pruneRuleIds(result.scanResult, drop);
    pruneRuleIds(result.occurrences, drop);
    pruneRuleIds(result.dataItems, drop);
    pruneRuleIds(result.storedFields, drop);
  }
  result.scanResult.rules = rules;
  return result;
}
