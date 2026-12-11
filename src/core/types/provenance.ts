/**
 * Rule provenance (DATAP-1009). A fact that a rule of patterns/*.rules.yaml produced names
 * that rule. A fact that merges several findings holds the sorted union of their rule ids.
 * A fact no rule produced (a parser, a manifest) has no field.
 */
export interface RuleProvenance {
  /** Ids of the rules that produced this fact, sorted and without duplicates. */
  producedByRules?: string[];
}

/** One rule, listed once in `ScanResult.rules`. Every id in any `producedByRules` resolves to one. */
export interface ScanRuleRef {
  id: string;
  reason: string;
  pack: string;
  /** Version of the rule pack, for example `v1`. */
  packVersion: string;
}
