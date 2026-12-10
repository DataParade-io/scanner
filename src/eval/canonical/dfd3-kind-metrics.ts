/**
 * DFD3 kind as a property of the components and data-flows layers (DATAP-1001).
 *
 * Not a new layer: a gold case on the components layer may assert one of process, data_store or
 * external_entity, and a gold case on the data-flows layer may assert data_flow or none (a
 * structural flow). The kind is scored like the occurrence attributes: accuracy over the matched
 * positive pairs whose gold asserts it. Components use the layer's strict pairs. Data flows pair on
 * endpoints and evidence only ({@link pairDfd3KindByEndpoints}). It never changes a headline
 * denominator, and an unasserted kind never counts against a finding.
 */
import { flowEndpointsMatch } from "./graph/endpoints";
import type { AssertedFlowEndpoints } from "./graph/types";
import { evidenceLocationsOverlap } from "./identity";
import type { AttributeMetricScore } from "./occurrence-attribute-metrics";
import type { EvidenceLocation } from "./types";

/**
 * `none` is a flow that DFD3 has no shape for: a structural relationship (an in-process call, an
 * exposed route, a declared dependency) is not communication between elements.
 */
export const DFD3_ELEMENT_KINDS = ["process", "data_store", "external_entity", "data_flow", "none"] as const;
export type Dfd3ElementKind = (typeof DFD3_ELEMENT_KINDS)[number];

/** The kinds a gold case may assert, by the layer it is on. */
export const DFD3_KINDS_BY_LAYER = {
  components: ["process", "data_store", "external_entity"],
  "data-flows": ["data_flow", "none"],
} as const satisfies Record<string, readonly Dfd3ElementKind[]>;

export interface MatchedDfd3KindPair {
  gold?: Dfd3ElementKind;
  finding?: Dfd3ElementKind;
}

/** The DFD3 kind score. `confusion[gold][finding]` counts pairs; a finding with no kind counts as `undeclared`. */
export interface Dfd3KindScore extends AttributeMetricScore {
  confusion?: Record<string, Record<string, number>>;
  /** Gold cases that assert a kind and found no scanner flow to pair with (data-flows layer only). */
  unpaired?: number;
}

export interface Dfd3GoldFlow {
  flowEndpoints?: AssertedFlowEndpoints;
  evidenceLocations: readonly EvidenceLocation[];
  dfd3Kind?: Dfd3ElementKind;
}

export interface Dfd3FindingFlow {
  flowEndpoints?: AssertedFlowEndpoints;
  evidenceLocations: readonly EvidenceLocation[];
  dfd3Kind?: Dfd3ElementKind;
}

/**
 * Pairs for the DFD3 kind of data flows. The kind belongs to the flow's place in the diagram, not
 * to what it carries, so a gold flow pairs with a scanner flow on the endpoints (source and target
 * keys, subtype and vendor, as `flowEndpointsMatch` reads them) and on the evidence lines. Data
 * categories, flow type and concept are not read. This pairing is only for the kind property; the
 * strict assignment of the layer is not changed. One scanner flow pairs with at most one gold case,
 * in the order of the gold cases.
 */
export function pairDfd3KindByEndpoints(
  golds: readonly Dfd3GoldFlow[],
  findings: readonly Dfd3FindingFlow[],
): { pairs: MatchedDfd3KindPair[]; unpaired: number } {
  const used = new Set<number>();
  const pairs: MatchedDfd3KindPair[] = [];
  let unpaired = 0;
  for (const gold of golds) {
    if (gold.dfd3Kind === undefined) continue;
    const index = findings.findIndex(
      (finding, i) =>
        !used.has(i) &&
        gold.flowEndpoints !== undefined &&
        finding.flowEndpoints !== undefined &&
        flowEndpointsMatch(gold.flowEndpoints, finding.flowEndpoints) &&
        evidenceLocationsOverlap([...gold.evidenceLocations], [...finding.evidenceLocations]),
    );
    if (index < 0) {
      unpaired += 1;
      continue;
    }
    used.add(index);
    pairs.push({ gold: gold.dfd3Kind, finding: findings[index]!.dfd3Kind });
  }
  return { pairs, unpaired };
}

/**
 * Accuracy over matched pairs whose gold asserts a DFD3 kind. `declared` says whether the
 * scanner emits a kind on any finding of the layer; when it does not, the score is not computable
 * and is never read as wrong.
 */
export function computeDfd3KindMetric(pairs: MatchedDfd3KindPair[], declared: boolean, unpaired = 0): Dfd3KindScore {
  const asserting = pairs.filter((pair) => pair.gold !== undefined);
  if (asserting.length === 0) {
    return { state: "not_asserted_by_gold", value: null, numerator: 0, denominator: 0, ...(unpaired > 0 ? { unpaired } : {}) };
  }
  const confusion: Record<string, Record<string, number>> = {};
  for (const pair of asserting) {
    const row = (confusion[pair.gold!] ??= {});
    const column = pair.finding ?? "undeclared";
    row[column] = (row[column] ?? 0) + 1;
  }
  const extras = { confusion, ...(unpaired > 0 ? { unpaired } : {}) };
  if (!declared) {
    return { state: "scanner_capability_not_declared", value: null, numerator: 0, denominator: asserting.length, ...extras };
  }
  const numerator = asserting.filter((pair) => pair.finding !== undefined && pair.finding === pair.gold).length;
  return { state: "computable", value: numerator / asserting.length, numerator, denominator: asserting.length, ...extras };
}
