/**
 * LINDDUN per element (DATAP-575): which LINDDUN privacy threat categories apply to a component
 * or flow, from the properties already on the diagram (the DPV data categories of the flows, the
 * component types, the boundaries). The table is patterns/linddun.rules.yaml. It follows the STRIDE
 * pass (stride.ts, DATAP-914) for the element kinds, the loader checks and rule provenance, and the
 * ontology 0.9.0 LinddunThreat record (ThreatRecord pattern) for the output. A record says a category
 * applies, never that a threat is present: every threat status is "unknown" and every triage status
 * "proposed". A category code cannot show is a threat too, with the interview question on it, and
 * is never in an element's linddunCategories.
 */
import { boundaryCrossings, type BoundaryGraph } from "../boundaries/boundaries";
import type { FlowRelationship } from "../core/types/data-flow";
import type { RuleProvenance } from "../core/types/provenance";
import { isPersonalDataConcept, personalDataAncestry, PERSONAL_DATA_ROOT } from "../pii-signals/personal-data-taxonomy";
import { getRuleEngine, type LoadedPack } from "../rules";
import type { KindSettings } from "../rules/kinds";
import { mergeRuleIds } from "../rules/provenance";
import { isStructuralFlowForStride, loadStrideRules, strideComponentKind, type StrideElementKind, type ThreatStatus } from "./stride";

/** The ontology release the LinddunThreat records follow: DataParade-io/ontology v0.9.0, tag commit below. */
export const ONTOLOGY_PIN = { version: "v0.9.0", commit: "d7bbe33f8f4f6812eea35f66ddf89830ea39487a" } as const;

/**
 * The FactSource (ontology 0.9.0) of every record this pass writes: deduced by a rule from properties
 * on the diagram, not read from code. The properties it read are the record's property evidence.
 */
export const LINDDUN_SOURCE = "derived" as const;
/** The only triage status a rule sets (ontology ThreatTriageStatus). A person moves it on. */
export const LINDDUN_TRIAGE_STATUS = "proposed" as const;

const MAX_PROPERTY_EVIDENCE = 6;

/** The category ids whose conditions this file implements. The pack must tag each of them. */
const LINKING = "L";
const IDENTIFYING = "I";
const DETECTING = "D";
const DISCLOSURE = "Dd";

/**
 * One diagram property that made a category apply (ontology PropertyEvidence). The path names the
 * element by its stable key: `dataFlow[<key>].dataCategories`, `component[<key>].type`,
 * `boundary[<id>].kind`.
 */
export interface PropertyEvidence {
  propertyPath: string;
  propertyValue: string;
}

/**
 * One LINDDUN category on one element or on the whole diagram (ontology LinddunThreat). `ruleId` is the
 * first rule that made it apply; `producedByRules` lists every one. A category code cannot evidence
 * (the pack's interview_only) carries `interviewQuestion`, the question that settles it. Ontology 0.9.0
 * has no slot for the question yet, so it is a scanner field.
 */
export interface LinddunThreat extends RuleProvenance {
  framework: string;
  category: string;
  status: Extract<ThreatStatus, "unknown">;
  triageStatus: typeof LINDDUN_TRIAGE_STATUS;
  source: typeof LINDDUN_SOURCE;
  ruleId: string;
  producedByRules: string[];
  propertyEvidence: PropertyEvidence[];
  interviewQuestion?: string;
}

export interface LinddunElement {
  elementId: string;
  /** The key the property paths use: the input's `stableKey`, or `elementId` when it has none. */
  elementKey: string;
  elementKind: "component" | "dataFlow";
  /** The DFD3 shape (ontology element_shape). */
  frameworkElementKind: StrideElementKind;
  /**
   * The categories code evidenced on this element, in LINDDUN order (ontology linddun_categories).
   * A category with an interview question is in `threats` but never here.
   */
  linddunCategories: string[];
  threats: LinddunThreat[];
}

export interface LinddunPassResult {
  elements: LinddunElement[];
  /** Threats about the whole diagram, not one element (ontology: no applies_to). */
  diagramThreats: LinddunThreat[];
}

/** `stableKey` is the element's stable key (DATAP-1053) for property paths. Without one, the path uses `id`. */
export interface LinddunComponentInput {
  id: string;
  stableKey?: string;
  name: string;
  type: string;
  subType?: string;
}

export interface LinddunFlowInput {
  id: string;
  stableKey?: string;
  sourceComponentId: string;
  targetComponentId: string;
  dataCategories?: string[];
  relationship?: FlowRelationship;
}

/** Facts or scan output. Without `boundaries`, no flow counts as crossing a trust boundary. */
export interface LinddunGraphInput {
  components: readonly LinddunComponentInput[];
  dataFlows: readonly LinddunFlowInput[];
  boundaries?: Pick<BoundaryGraph, "boundaries" | "inside">;
}

type LinddunSettings = KindSettings<"linddun">;

export interface LinddunRules {
  version: number;
  framework: string;
  categories: LinddunSettings["categories"];
  scannerTagged: string[];
  interviewOnly: string[];
  partial: string[];
  linking: LinddunSettings["linking"];
  disclosure: LinddunSettings["disclosure"];
  detecting: LinddunSettings["detecting"];
  pack: LoadedPack<"linddun">;
}

let cached: LinddunRules | undefined;

export function loadLinddunRules(): LinddunRules {
  if (cached) return cached;
  const pack = getRuleEngine().pack("linddun", "linddun");
  const s = pack.settings;
  const rules: LinddunRules = {
    version: pack.version,
    framework: s.framework,
    categories: s.categories,
    scannerTagged: s.scanner_tagged,
    interviewOnly: s.interview_only,
    partial: s.partial,
    linking: s.linking,
    disclosure: s.disclosure,
    detecting: s.detecting,
    pack,
  };
  const ids = rules.categories.map((c) => c.id);
  const fail = (message: string): never => {
    throw new Error(`linddun.rules.yaml: ${message}`);
  };
  if (new Set(ids).size !== ids.length) fail("category ids must be unique");
  const tagged = new Set(rules.scannerTagged);
  const asked = new Set(rules.interviewOnly);
  for (const id of ids) {
    if (tagged.has(id) === asked.has(id)) fail(`category ${id} must be in exactly one of scanner_tagged and interview_only`);
  }
  for (const id of [...tagged, ...asked]) if (!ids.includes(id)) fail(`unknown category ${id}`);
  for (const id of [LINKING, IDENTIFYING, DETECTING, DISCLOSURE]) {
    if (!tagged.has(id)) fail(`the pass implements category ${id}, so it must be in scanner_tagged`);
  }
  for (const id of rules.partial) if (!tagged.has(id)) fail(`partial category ${id} is not in scanner_tagged`);
  for (const rule of pack.rules) {
    const { role, category } = rule.outcome;
    if (role === "data_category" && !tagged.has(category)) fail(`rule ${rule.id} tags ${category}, which is not in scanner_tagged`);
    if (role === "interview_gap" && !asked.has(category)) fail(`rule ${rule.id} asks about ${category}, which is not in interview_only`);
  }
  // A category with no rule would never be reported, and nothing would say so.
  for (const id of tagged) {
    if (!pack.rules.some((r) => r.outcome.role === "data_category" && r.outcome.category === id)) fail(`no data_category rule tags ${id}`);
  }
  for (const id of asked) {
    if (!pack.rules.some((r) => r.outcome.role === "interview_gap" && r.outcome.category === id)) fail(`no interview_gap rule asks about ${id}`);
  }
  // Rule ids carry the table version, so results from different tables are never compared as the same.
  for (const rule of pack.rules) {
    if (!rule.id.startsWith(`${rules.framework}/v${rules.version}/`)) {
      fail(`rule id ${rule.id} must start with ${rules.framework}/v${rules.version}/`);
    }
  }
  cached = rules;
  return cached;
}

/** The text the data_category rules read: the DPV ancestry of the category, root first. */
export function linddunCategoryKey(concept: string): string {
  return [PERSONAL_DATA_ROOT, ...personalDataAncestry(concept)].join(" ");
}

interface CategorySignal {
  /** Rules that make the category apply on their own. */
  direct: string[];
  /** Rules that make it apply only next to other personal data on the same flow. */
  combined: string[];
}

/** The LINDDUN categories one DPV category can make apply, each with its matching rule ids in priority order. */
function signalsOf(concept: string, rules: LinddunRules): Map<string, CategorySignal> {
  const out = new Map<string, CategorySignal>();
  const matches = rules.pack.matchString(linddunCategoryKey(concept), { filter: (r) => r.outcome.role === "data_category" });
  for (const match of matches) {
    if (match.outcome.role !== "data_category") continue;
    const signal = out.get(match.outcome.category) ?? { direct: [], combined: [] };
    (match.outcome.combined ? signal.combined : signal.direct).push(match.rule.id);
    out.set(match.outcome.category, signal);
  }
  return out;
}

interface Accumulated {
  ruleIds: string[];
  evidence: PropertyEvidence[];
}

function appendEvidence(into: PropertyEvidence[], evidence: readonly PropertyEvidence[]): void {
  for (const e of evidence) {
    if (!into.some((x) => x.propertyPath === e.propertyPath && x.propertyValue === e.propertyValue)) into.push(e);
  }
}

/**
 * The LINDDUN pass over a diagram's components and flows. A data flow is a flow between two different
 * components that is not structural (the STRIDE rule). Only flows with DPV personal-data categories,
 * and the components at their ends, can get a record. Elements with no threat are left out. Components
 * come first, then flows, each by id; categories are in the pack's order.
 */
export function linddunPass(graph: LinddunGraphInput, rules: LinddunRules = loadLinddunRules()): LinddunPassResult {
  const strideRules = loadStrideRules();
  const components = new Map(graph.components.map((c) => [c.id, c]));
  const kindOf = (c: LinddunComponentInput) => strideComponentKind({ type: c.type, subType: c.subType || undefined }, strideRules);
  const flowKeyOf = new Map(graph.dataFlows.map((f) => [f.id, f.stableKey || f.id]));
  const componentKeyOf = (c: LinddunComponentInput) => c.stableKey || c.id;

  const flows = [...graph.dataFlows]
    .filter(
      (f) =>
        f.sourceComponentId !== f.targetComponentId &&
        !isStructuralFlowForStride(f, strideRules) &&
        components.has(f.sourceComponentId) &&
        components.has(f.targetComponentId),
    )
    .map((flow) => ({
      flow,
      concepts: [...new Set(flow.dataCategories ?? [])].filter(isPersonalDataConcept).sort((a, b) => a.localeCompare(b)),
    }))
    .filter((f) => f.concepts.length > 0)
    .sort((a, b) => a.flow.id.localeCompare(b.flow.id));

  const signalCache = new Map<string, Map<string, CategorySignal>>();
  const signals = (concept: string) => {
    let found = signalCache.get(concept);
    if (!found) {
      found = signalsOf(concept, rules);
      signalCache.set(concept, found);
    }
    return found;
  };

  const crossingOf = new Map<string, string[]>();
  if (graph.boundaries && rules.disclosure.any_boundary_crossing) {
    const crossing = boundaryCrossings(
      flows.map((f) => f.flow),
      graph.boundaries,
    );
    for (const c of crossing) crossingOf.set(c.flowId, c.crossed);
  }
  const boundaryKind = new Map((graph.boundaries?.boundaries ?? []).map((b) => [b.id, b.kind]));

  const threats = new Map<string, Map<string, Accumulated>>();
  const add = (elementKey: string, category: string, ruleIds: readonly string[], evidence: readonly PropertyEvidence[]) => {
    const byCategory = threats.get(elementKey) ?? new Map<string, Accumulated>();
    threats.set(elementKey, byCategory);
    const acc = byCategory.get(category) ?? { ruleIds: [], evidence: [] };
    byCategory.set(category, acc);
    for (const id of ruleIds) if (!acc.ruleIds.includes(id)) acc.ruleIds.push(id);
    appendEvidence(acc.evidence, evidence);
  };
  const flowKey = (id: string) => `dataFlow:${id}`;
  const componentKey = (id: string) => `component:${id}`;
  const categoryEvidence = (flowId: string, concepts: readonly string[]): PropertyEvidence[] =>
    concepts.map((concept) => ({ propertyPath: `dataFlow[${flowKeyOf.get(flowId)}].dataCategories`, propertyValue: concept }));
  const typeEvidence = (c: LinddunComponentInput): PropertyEvidence => ({ propertyPath: `component[${componentKeyOf(c)}].type`, propertyValue: c.type });

  /**
   * The concepts of a flow that make `category` apply, the rules that matched them, and the concepts to
   * cite. A combined rule counts only when the flow also carries a concept no combined rule of the
   * category matches; that concept is cited too.
   */
  const matching = (concepts: readonly string[], category: string) => {
    const direct = concepts.filter((c) => (signals(c).get(category)?.direct.length ?? 0) > 0);
    const combinedOnly = concepts.filter((c) => !direct.includes(c) && (signals(c).get(category)?.combined.length ?? 0) > 0);
    const companions = concepts.filter((c) => (signals(c).get(category)?.combined.length ?? 0) === 0);
    const useCombined = combinedOnly.length > 0 && companions.length > 0;
    const hit = useCombined ? concepts.filter((c) => direct.includes(c) || combinedOnly.includes(c)) : direct;
    const ruleIds = hit.flatMap((c) => (direct.includes(c) ? signals(c).get(category)!.direct : signals(c).get(category)!.combined));
    const cited = useCombined ? concepts.filter((c) => hit.includes(c) || companions.includes(c)) : hit;
    return { concepts: hit, ruleIds, cited };
  };

  const linkingFlowsByConcept = new Map<string, Array<(typeof flows)[number]>>();
  for (const entry of flows) {
    const { flow, concepts } = entry;
    const target = components.get(flow.targetComponentId)!;

    const identifying = matching(concepts, IDENTIFYING);
    if (identifying.concepts.length > 0) add(flowKey(flow.id), IDENTIFYING, identifying.ruleIds, categoryEvidence(flow.id, identifying.cited));

    if (rules.detecting.target_component_types.includes(target.type)) {
      const detecting = matching(concepts, DETECTING);
      if (detecting.concepts.length > 0) {
        add(flowKey(flow.id), DETECTING, detecting.ruleIds, [...categoryEvidence(flow.id, detecting.cited), typeEvidence(target)]);
      }
    }

    const crossed = crossingOf.get(flow.id) ?? [];
    const toRecipient = rules.disclosure.target_component_types.includes(target.type);
    if (toRecipient || crossed.length > 0) {
      const disclosed = matching(concepts, DISCLOSURE);
      if (disclosed.concepts.length > 0) {
        const why: PropertyEvidence[] = [
          ...(toRecipient ? [typeEvidence(target)] : []),
          ...crossed.map((id) => ({ propertyPath: `boundary[${id}].kind`, propertyValue: boundaryKind.get(id) ?? "other" })),
        ];
        // The reason goes first so the evidence cap never drops it.
        add(flowKey(flow.id), DISCLOSURE, disclosed.ruleIds, [...why, ...categoryEvidence(flow.id, disclosed.cited)]);
      }
    }

    const targetKind = kindOf(target);
    const linkTarget =
      (targetKind !== undefined && (rules.linking.target_kinds as string[]).includes(targetKind)) ||
      rules.linking.target_component_types.includes(target.type);
    if (linkTarget) {
      for (const concept of matching(concepts, LINKING).concepts) {
        const list = linkingFlowsByConcept.get(concept) ?? [];
        list.push(entry);
        linkingFlowsByConcept.set(concept, list);
      }
    }
  }

  for (const concept of [...linkingFlowsByConcept.keys()].sort((a, b) => a.localeCompare(b))) {
    const linked = linkingFlowsByConcept.get(concept)!;
    const targets = new Set(linked.map((f) => f.flow.targetComponentId));
    if (targets.size < rules.linking.min_targets) continue;
    const ruleIds = signals(concept).get(LINKING)!.direct;
    // Every flow that carries the key is evidence on every element it links.
    const evidence = linked.flatMap(({ flow }) => categoryEvidence(flow.id, [concept]));
    for (const { flow } of linked) {
      add(flowKey(flow.id), LINKING, ruleIds, evidence);
      add(componentKey(flow.targetComponentId), LINKING, ruleIds, evidence);
    }
  }

  const order = new Map(rules.categories.map((c, i) => [c.id, i]));
  const byOrder = (a: { category: string }, b: { category: string }) => (order.get(a.category) ?? 0) - (order.get(b.category) ?? 0);
  const record = (category: string, ruleIds: readonly string[], evidence: readonly PropertyEvidence[]): LinddunThreat => ({
    framework: rules.framework,
    category,
    status: "unknown",
    triageStatus: LINDDUN_TRIAGE_STATUS,
    source: LINDDUN_SOURCE,
    ruleId: ruleIds[0]!,
    producedByRules: mergeRuleIds(ruleIds)!,
    propertyEvidence: evidence.slice(0, MAX_PROPERTY_EVIDENCE),
  });
  const evidencedOf = (elementKey: string): LinddunThreat[] =>
    [...(threats.get(elementKey) ?? new Map<string, Accumulated>()).entries()].map(([category, acc]) => record(category, acc.ruleIds, acc.evidence));

  /** One unknown threat per interview_only category whose interview_gap rule matches `key`. */
  const askedOf = (key: string, name: string, evidence: readonly PropertyEvidence[]): LinddunThreat[] => {
    const seen = new Set<string>();
    const asked: LinddunThreat[] = [];
    for (const match of rules.pack.matchString(key, { filter: (r) => r.outcome.role === "interview_gap" })) {
      const outcome = match.outcome;
      if (outcome.role !== "interview_gap" || seen.has(outcome.category)) continue;
      seen.add(outcome.category);
      asked.push({ ...record(outcome.category, [match.rule.id], evidence), interviewQuestion: outcome.question.replaceAll("{element}", name) });
    }
    return asked;
  };

  // The personal data at each component: the categories of the flows at its ends.
  const personalDataAt = new Map<string, PropertyEvidence[]>();
  for (const { flow, concepts } of flows) {
    for (const id of [flow.sourceComponentId, flow.targetComponentId]) {
      const list = personalDataAt.get(id) ?? [];
      appendEvidence(list, categoryEvidence(flow.id, concepts));
      personalDataAt.set(id, list);
    }
  }

  const elementOf = (
    element: Omit<LinddunElement, "linddunCategories" | "threats">,
    evidenced: LinddunThreat[],
    asked: LinddunThreat[],
  ): LinddunElement | undefined => {
    const all = [...evidenced, ...asked].sort(byOrder);
    if (all.length === 0) return undefined;
    return { ...element, linddunCategories: evidenced.sort(byOrder).map((t) => t.category), threats: all };
  };

  const elements: LinddunElement[] = [];
  for (const id of [...personalDataAt.keys()].sort((a, b) => a.localeCompare(b))) {
    const component = components.get(id)!;
    const kind = kindOf(component);
    if (!kind) continue;
    const element = elementOf(
      { elementId: id, elementKey: componentKeyOf(component), elementKind: "component", frameworkElementKind: kind },
      evidencedOf(componentKey(id)),
      askedOf(`${kind}/${component.type}`, component.name, personalDataAt.get(id)!),
    );
    if (element) elements.push(element);
  }
  for (const { flow, concepts } of flows) {
    const name = `${components.get(flow.sourceComponentId)!.name} -> ${components.get(flow.targetComponentId)!.name}`;
    const element = elementOf(
      { elementId: flow.id, elementKey: flowKeyOf.get(flow.id)!, elementKind: "dataFlow", frameworkElementKind: "data_flow" },
      evidencedOf(flowKey(flow.id)),
      askedOf("data_flow/", name, categoryEvidence(flow.id, concepts)),
    );
    if (element) elements.push(element);
  }

  const diagramEvidence = flows.flatMap(({ flow, concepts }) => categoryEvidence(flow.id, concepts));
  const diagramThreats = flows.length > 0 ? askedOf("diagram/", "the system", diagramEvidence).sort(byOrder) : [];
  return { elements, diagramThreats };
}
