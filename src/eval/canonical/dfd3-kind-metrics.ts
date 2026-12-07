/**
 * DFD3 kind as a property of the components and data-flows layers (DATAP-1001).
 *
 * Not a new layer: a gold case on the components layer may assert one of process, data_store or
 * external_entity, and a gold case on the data-flows layer may assert data_flow. The kind is
 * scored like the occurrence attributes: accuracy over the matched positive pairs whose gold
 * asserts it. It never changes a headline denominator, and an unasserted kind never counts
 * against a finding.
 */
import type { AttributeMetricScore } from "./occurrence-attribute-metrics";

export const DFD3_ELEMENT_KINDS = ["process", "data_store", "external_entity", "data_flow"] as const;
export type Dfd3ElementKind = (typeof DFD3_ELEMENT_KINDS)[number];

/** The kinds a gold case may assert, by the layer it is on. */
export const DFD3_KINDS_BY_LAYER = {
  components: ["process", "data_store", "external_entity"],
  "data-flows": ["data_flow"],
} as const satisfies Record<string, readonly Dfd3ElementKind[]>;

export interface MatchedDfd3KindPair {
  gold?: Dfd3ElementKind;
  finding?: Dfd3ElementKind;
}

/**
 * Accuracy over matched pairs whose gold asserts a DFD3 kind. `declared` says whether the
 * scanner emits a kind on any finding of the layer; when it does not, the score is not computable
 * and is never read as wrong.
 */
export function computeDfd3KindMetric(pairs: MatchedDfd3KindPair[], declared: boolean): AttributeMetricScore {
  const asserting = pairs.filter((pair) => pair.gold !== undefined);
  if (asserting.length === 0) return { state: "not_asserted_by_gold", value: null, numerator: 0, denominator: 0 };
  if (!declared) {
    return { state: "scanner_capability_not_declared", value: null, numerator: 0, denominator: asserting.length };
  }
  const numerator = asserting.filter((pair) => pair.finding !== undefined && pair.finding === pair.gold).length;
  return { state: "computable", value: numerator / asserting.length, numerator, denominator: asserting.length };
}
