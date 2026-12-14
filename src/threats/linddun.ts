/**
 * LINDDUN per element (DATAP-575): which LINDDUN privacy threat categories apply to a component
 * or flow, from the properties already on the diagram (the DPV data categories of the flows, the
 * component types, the boundaries). The table is patterns/linddun.rules.yaml. It follows the STRIDE
 * pass (stride.ts, DATAP-914) for the element kinds, the loader checks and rule provenance, and the
 * ontology 0.9.0 LinddunThreat record (ThreatRecord pattern) for the output. A record says a category
 * applies, never that a threat is present: every threat status is "unknown" and every triage status
 * "proposed". The categories code cannot show are interview gaps, not threats.
 */
import { boundaryCrossings, type BoundaryGraph } from "../boundaries/boundaries";
import type { FlowRelationship } from "../core/types/data-flow";
import type { RuleProvenance } from "../core/types/provenance";
import { isPersonalDataConcept, personalDataAncestry, PERSONAL_DATA_ROOT } from "../pii-signals/personal-data-taxonomy";
import { getRuleEngine, type LoadedPack } from "../rules";
import type { KindSettings } from "../rules/kinds";
import { mergeRuleIds } from "../rules/provenance";
import { isStructuralFlowForStride, loadStrideRules, strideComponentKind, type StrideElementKind, type ThreatStatus } from "./stride";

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
 * element: `dataFlow[<id>].dataCategories`, `component[<id>].type`, `boundary[<id>].kind`.
 */
export interface PropertyEvidence {
  propertyPath: string;
  propertyValue: string;
}

/**
 * One LINDDUN category on one element (ontology LinddunThreat). `ruleId` is the first rule that made
 * it apply; `producedByRules` lists every one.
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
}

/** A category the scanner does not tag, handed to the interview, for one element or the whole diagram. */
export interface LinddunInterviewGap extends RuleProvenance {
  framework: string;
  category: string;
  status: Extract<ThreatStatus, "unknown">;
  source: typeof LINDDUN_SOURCE;
  ruleId: string;
  producedByRules: string[];
  question: string;
  propertyEvidence: PropertyEvidence[];
}

export interface LinddunElement {
  elementId: string;
  elementKind: "component" | "dataFlow";
  /** The DFD3 shape (ontology element_shape). */
  frameworkElementKind: StrideElementKind;
  /** The categories of `threats`, in LINDDUN order (ontology linddun_categories). Gap categories are not listed. */
  linddunCategories: string[];
  threats: LinddunThreat[];
  interviewGaps: LinddunInterviewGap[];
}

export interface LinddunPassResult {
  elements: LinddunElement[];
  /** Gaps about the whole diagram, not one element (ontology: no applies_to). */
  diagramInterviewGaps: LinddunInterviewGap[];
}

export interface LinddunComponentInput {
  id: string;
  name: string;
  type: string;
  subType?: string;
}

export interface LinddunFlowInput {
  id: string;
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

/** The LINDDUN categories one DPV category can make apply, each with its matching rule ids in priority order. */
function signalsOf(concept: string, rules: LinddunRules): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const matches = rules.pack.matchString(linddunCategoryKey(concept), { filter: (r) => r.outcome.role === "data_category" });
  for (const match of matches) {
    const list = out.get(match.outcome.category) ?? [];
    list.push(match.rule.id);
    out.set(match.outcome.category, list);
  }
  return out;
}

interface Accumulated {
  ruleIds: string[];
  evidence: PropertyEvidence[];
}

const categoriesPath = (flowId: string) => `dataFlow[${flowId}].dataCategories`;

function categoryEvidence(flowId: string, concepts: readonly string[]): PropertyEvidence[] {
  return concepts.map((concept) => ({ propertyPath: categoriesPath(flowId), propertyValue: concept }));
}

function appendEvidence(into: PropertyEvidence[], evidence: readonly PropertyEvidence[]): void {
  for (const e of evidence) {
    if (!into.some((x) => x.propertyPath === e.propertyPath && x.propertyValue === e.propertyValue)) into.push(e);
  }
}

/**
 * The LINDDUN pass over a diagram's components and flows. A data flow is a flow between two different
 * components that is not structural (the STRIDE rule). Only flows with DPV personal-data categories,
 * and the components at their ends, can get a record. Elements with neither threats nor gaps are left
 * out. Components come first, then flows, each by id; categories are in the pack's order.
 */
export function linddunPass(graph: LinddunGraphInput, rules: LinddunRules = loadLinddunRules()): LinddunPassResult {
  const strideRules = loadStrideRules();
  const components = new Map(graph.components.map((c) => [c.id, c]));
  const kindOf = (c: LinddunComponentInput) => strideComponentKind({ type: c.type, subType: c.subType || undefined }, strideRules);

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

  const signalCache = new Map<string, Map<string, string[]>>();
  const signals = (concept: string) => {
    let found = signalCache.get(concept);
    if (!found) {
      found = signalsOf(concept, rules);
      signalCache.set(concept, found);
    }
    return found;
  };

  const crossedInto = new Map<string, { boundaryId: string; kind: string }>();
  if (graph.boundaries) {
    const kindOfBoundary = new Map(graph.boundaries.boundaries.map((b) => [b.id, b.kind]));
    const crossing = boundaryCrossings(
      flows.map((f) => f.flow),
      graph.boundaries,
    );
    for (const c of crossing) {
      const kind = kindOfBoundary.get(c.toBoundaryId);
      if (kind) crossedInto.set(c.flowId, { boundaryId: c.toBoundaryId, kind });
    }
  }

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
  const typeEvidence = (c: LinddunComponentInput): PropertyEvidence => ({ propertyPath: `component[${c.id}].type`, propertyValue: c.type });

  /** The concepts of a flow that make `category` apply, and the rules that matched them. */
  const matching = (concepts: readonly string[], category: string) => {
    const hit = concepts.filter((c) => signals(c).has(category));
    return { concepts: hit, ruleIds: hit.flatMap((c) => signals(c).get(category)!) };
  };

  const linkingFlowsByConcept = new Map<string, Array<(typeof flows)[number]>>();
  for (const entry of flows) {
    const { flow, concepts } = entry;
    const target = components.get(flow.targetComponentId)!;

    const identifying = matching(concepts, IDENTIFYING);
    if (identifying.concepts.length > 0) add(flowKey(flow.id), IDENTIFYING, identifying.ruleIds, categoryEvidence(flow.id, identifying.concepts));

    if (rules.detecting.target_component_types.includes(target.type)) {
      const detecting = matching(concepts, DETECTING);
      if (detecting.concepts.length > 0) {
        add(flowKey(flow.id), DETECTING, detecting.ruleIds, [...categoryEvidence(flow.id, detecting.concepts), typeEvidence(target)]);
      }
    }

    const crossed = crossedInto.get(flow.id);
    const toRecipient = rules.disclosure.target_component_types.includes(target.type);
    const intoBoundary = crossed !== undefined && (rules.disclosure.crossed_boundary_kinds as string[]).includes(crossed.kind);
    if (toRecipient || intoBoundary) {
      const disclosed = matching(concepts, DISCLOSURE);
      if (disclosed.concepts.length > 0) {
        const why = toRecipient
          ? typeEvidence(target)
          : { propertyPath: `boundary[${crossed!.boundaryId}].kind`, propertyValue: crossed!.kind };
        add(flowKey(flow.id), DISCLOSURE, disclosed.ruleIds, [...categoryEvidence(flow.id, disclosed.concepts), why]);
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
    const ruleIds = signals(concept).get(LINKING)!;
    // Every flow that carries the key is evidence on every element it links.
    const evidence = linked.flatMap(({ flow }) => categoryEvidence(flow.id, [concept]));
    for (const { flow } of linked) {
      add(flowKey(flow.id), LINKING, ruleIds, evidence);
      add(componentKey(flow.targetComponentId), LINKING, ruleIds, evidence);
    }
  }

  const order = new Map(rules.categories.map((c, i) => [c.id, i]));
  const byOrder = (a: { category: string }, b: { category: string }) => (order.get(a.category) ?? 0) - (order.get(b.category) ?? 0);
  const threatsOf = (elementKey: string): LinddunThreat[] =>
    [...(threats.get(elementKey) ?? new Map<string, Accumulated>()).entries()]
      .map(([category, acc]) => ({
        framework: rules.framework,
        category,
        status: "unknown" as const,
        triageStatus: LINDDUN_TRIAGE_STATUS,
        source: LINDDUN_SOURCE,
        ruleId: acc.ruleIds[0]!,
        producedByRules: mergeRuleIds(acc.ruleIds)!,
        propertyEvidence: acc.evidence.slice(0, MAX_PROPERTY_EVIDENCE),
      }))
      .sort(byOrder);

  const gapsOf = (key: string, name: string, evidence: readonly PropertyEvidence[]): LinddunInterviewGap[] => {
    const seen = new Set<string>();
    const gaps: LinddunInterviewGap[] = [];
    for (const match of rules.pack.matchString(key, { filter: (r) => r.outcome.role === "interview_gap" })) {
      const outcome = match.outcome;
      if (outcome.role !== "interview_gap" || seen.has(outcome.category)) continue;
      seen.add(outcome.category);
      gaps.push({
        framework: rules.framework,
        category: outcome.category,
        status: "unknown",
        source: LINDDUN_SOURCE,
        ruleId: match.rule.id,
        producedByRules: [match.rule.id],
        question: outcome.question.replaceAll("{element}", name),
        propertyEvidence: evidence.slice(0, MAX_PROPERTY_EVIDENCE),
      });
    }
    return gaps.sort(byOrder);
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

  const elementOf = (element: Omit<LinddunElement, "linddunCategories">): LinddunElement | undefined => {
    if (element.threats.length === 0 && element.interviewGaps.length === 0) return undefined;
    return { ...element, linddunCategories: element.threats.map((t) => t.category) };
  };

  const elements: LinddunElement[] = [];
  for (const id of [...personalDataAt.keys()].sort((a, b) => a.localeCompare(b))) {
    const component = components.get(id)!;
    const kind = kindOf(component);
    if (!kind) continue;
    const element = elementOf({
      elementId: id,
      elementKind: "component",
      frameworkElementKind: kind,
      threats: threatsOf(componentKey(id)),
      interviewGaps: gapsOf(`${kind}/${component.type}`, component.name, personalDataAt.get(id)!),
    });
    if (element) elements.push(element);
  }
  for (const { flow, concepts } of flows) {
    const name = `${components.get(flow.sourceComponentId)!.name} -> ${components.get(flow.targetComponentId)!.name}`;
    const element = elementOf({
      elementId: flow.id,
      elementKind: "dataFlow",
      frameworkElementKind: "data_flow",
      threats: threatsOf(flowKey(flow.id)),
      interviewGaps: gapsOf("data_flow/", name, categoryEvidence(flow.id, concepts)),
    });
    if (element) elements.push(element);
  }

  const diagramEvidence = flows.flatMap(({ flow, concepts }) => categoryEvidence(flow.id, concepts));
  const diagramInterviewGaps = flows.length > 0 ? gapsOf("diagram/", "the system", diagramEvidence) : [];
  return { elements, diagramInterviewGaps };
}
