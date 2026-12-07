/**
 * DFD3 shapes (DATAP-1001). Which DFD3 shape each DataParade element is drawn with, and the
 * facts that DFD3 lets a shape show. DFD3 is Adam Shostack's data flow diagram notation:
 * https://github.com/adamshostack/DFD3/ (README, "Definition" rules and "Rationales").
 *
 * Mapping (DFD3 shape: DataParade element):
 * - external entity (rule 1.1, anything outside your control: people, other organizations' systems):
 *   an `actor` or `third_party` component.
 * - process (rule 1.2, code you control): an `asset` component that is not a data store.
 * - data store (rule 1.3, any place data is kept: files, databases, cookies): an `asset` component
 *   of sub type database, cache, storage or config.
 * - data flow (rule 1.4, communication between processes, stores and entities): a data flow whose
 *   `relationship` is not structural.
 * - trust boundary (rule 1.5, a closed shape): a trust boundary node (DATAP-913).
 *
 * The component mapping is the STRIDE element mapping (`component_kinds` in
 * patterns/stride.rules.yaml), so a component has the same kind in a diagram and in the threat
 * model, with one exception: {@link EXTRA_DATA_STORE_SUB_TYPES}. The Terraform topology rules emit
 * the sub type `file_storage` (a bucket or file share), which the STRIDE table does not list, so
 * STRIDE reads it as a process. A file store is a data store in DFD3 (rule 1.3). The fix belongs in
 * the STRIDE table, with a rules version bump; until then the two differ for that sub type. Every element gets exactly one kind: components by the first matching STRIDE rule,
 * flows by their relationship, boundaries always. {@link auditDfd3Kinds} finds the exceptions.
 */
import type { FlowProtocol, FlowRelationship, FlowTransport } from "../core/types/data-flow";
import type { TrustBoundaryKind } from "../boundaries/trust-boundaries";
import { isStructuralFlowForStride, loadStrideRules, strideComponentKind, type StrideRules } from "../threats/stride";

export type Dfd3ComponentKind = "process" | "data_store" | "external_entity";
export type Dfd3Kind = Dfd3ComponentKind | "data_flow" | "trust_boundary";

export interface Dfd3Component {
  type: string;
  subType?: string;
  name: string;
}

export interface Dfd3Flow {
  type: string;
  relationship?: FlowRelationship;
  protocol?: FlowProtocol;
  transport?: FlowTransport;
}

/** What a DFD3 shape shows for a component. */
export interface Dfd3ComponentFacts {
  kind: Dfd3ComponentKind;
  /** Rule 4: every element has a label. */
  label: string;
}

/**
 * What a DFD3 shape shows for a flow. A flow with a structural relationship (uses_in_process,
 * exposes, depends_on, provisions) is not communication between elements, so DFD3 has no shape
 * for it: `kind` is `none` and a diagram does not draw it.
 */
export interface Dfd3FlowFacts {
  kind: "data_flow" | "none";
  /** Rule 4: every element has a label. */
  label: string;
  /** Why a flow has no kind. */
  reason?: "structural_relationship";
  /**
   * Rule 1.4 (a dot can mark where the flow starts) and the "Double headed arrows" rationale
   * (one filled and one open head show where a connection starts): `source` when the source end
   * starts the connection. Only for relationships where the caller starts it.
   */
  origin?: "source";
  /**
   * Rule 1.4 (flows are usually bidirectional): true when the relationship is a request with a
   * response. False for a one-way publish. Omitted when the relationship does not say.
   * Derived from the relationship, not proven from the code.
   */
  twoWay?: boolean;
}

/** What a DFD3 shape shows for a trust boundary. */
export interface Dfd3BoundaryFacts {
  kind: "trust_boundary";
  /** Rule 4: every element has a label. */
  label: string;
  /**
   * Rule 1.5 (a closed shape, usually a box) and rule 2 (dashed or dotted line). False for the
   * vendor and people boundaries: their elements are external entities, drawn outside the box
   * of the system, so there is nothing to enclose.
   */
  box: boolean;
}

/** Sub types that DFD3 reads as a data store but the STRIDE table does not list (see the file comment). */
export const EXTRA_DATA_STORE_SUB_TYPES: ReadonlySet<string> = new Set(["file_storage"]);

/** Relationships where the caller (the flow's source) starts the connection. */
const ORIGIN_AT_SOURCE: ReadonlySet<FlowRelationship> = new Set(["invokes", "queries", "publishes", "interacts", "authenticates_via"]);
/** Request and response relationships. */
const TWO_WAY: ReadonlySet<FlowRelationship> = new Set(["invokes", "queries", "authenticates_via", "interacts"]);

/** The DFD3 kind of a component; undefined when no rule matches (the type is not actor, third_party or asset). */
export function dfd3KindOfComponent(component: Pick<Dfd3Component, "type" | "subType">, rules: StrideRules = loadStrideRules()): Dfd3ComponentKind | undefined {
  const kind = strideComponentKind(component, rules);
  if (kind === "data_flow") return undefined;
  if (kind === "process" && component.type === "asset" && component.subType && EXTRA_DATA_STORE_SUB_TYPES.has(component.subType)) {
    return "data_store";
  }
  return kind;
}

/** The kinds of every STRIDE rule that matches a component, except the catch-all of its type. */
export function dfd3KindCandidates(component: Pick<Dfd3Component, "type" | "subType">, rules: StrideRules = loadStrideRules()): Dfd3ComponentKind[] {
  const wants = (expected: string | string[] | undefined, value: string | undefined) =>
    expected === undefined || (value !== undefined && (Array.isArray(expected) ? expected.includes(value) : expected === value));
  const kinds = new Set<Dfd3ComponentKind>();
  if (component.type === "asset" && component.subType && EXTRA_DATA_STORE_SUB_TYPES.has(component.subType)) kinds.add("data_store");
  for (const rule of rules.component_kinds) {
    // A rule without a sub type is the fallback for its type; a more specific rule before it wins.
    if (rule.when.subType === undefined && kinds.size > 0) continue;
    if (wants(rule.when.type, component.type) && wants(rule.when.subType, component.subType)) kinds.add(rule.kind);
  }
  return [...kinds];
}

export function dfd3ComponentFacts(component: Dfd3Component, rules: StrideRules = loadStrideRules()): Dfd3ComponentFacts | undefined {
  const kind = dfd3KindOfComponent(component, rules);
  return kind ? { kind, label: component.name } : undefined;
}

export function dfd3FlowFacts(flow: Dfd3Flow, rules: StrideRules = loadStrideRules()): Dfd3FlowFacts {
  const label = flowLabel(flow);
  if (isStructuralFlowForStride({ relationship: flow.relationship }, rules)) {
    return { kind: "none", label, reason: "structural_relationship" };
  }
  return {
    kind: "data_flow",
    label,
    ...(flow.relationship && ORIGIN_AT_SOURCE.has(flow.relationship) ? { origin: "source" as const } : {}),
    ...(flow.relationship && (TWO_WAY.has(flow.relationship) || flow.relationship === "publishes")
      ? { twoWay: TWO_WAY.has(flow.relationship) }
      : {}),
  };
}

const NO_BOX: ReadonlySet<TrustBoundaryKind> = new Set(["third_party", "external_actor"]);

export function dfd3BoundaryFacts(boundary: { name: string; kind: TrustBoundaryKind }): Dfd3BoundaryFacts {
  return { kind: "trust_boundary", label: boundary.name, box: !NO_BOX.has(boundary.kind) };
}

/** A label for a flow: its protocol and transport, else its type. */
function flowLabel(flow: Dfd3Flow): string {
  const known = (v: string | undefined) => (v && v !== "unknown" ? v : undefined);
  const parts = [known(flow.protocol), known(flow.transport)].filter((v): v is string => v !== undefined);
  return parts.length > 0 ? parts.join(" over ").replace(/_/g, " ") : flow.type.replace(/_/g, " ");
}

export interface Dfd3Audit {
  /** Components with no DFD3 kind. */
  noKind: Array<{ id: string }>;
  /** Components that more than one specific rule gives different kinds. */
  severalKinds: Array<{ id: string; kinds: Dfd3ComponentKind[] }>;
  /** Flows with no DFD3 kind on purpose: they are structural, not communication. */
  structuralFlows: Array<{ id: string; relationship: FlowRelationship }>;
}

/** Find the elements of a scan that have no DFD3 kind, or more than one. */
export function auditDfd3Kinds(
  components: Array<Dfd3Component & { id: string }>,
  flows: Array<Dfd3Flow & { id: string }> = [],
  rules: StrideRules = loadStrideRules(),
): Dfd3Audit {
  const audit: Dfd3Audit = { noKind: [], severalKinds: [], structuralFlows: [] };
  for (const c of components) {
    const kinds = dfd3KindCandidates(c, rules);
    if (kinds.length === 0 || dfd3KindOfComponent(c, rules) === undefined) audit.noKind.push({ id: c.id });
    else if (kinds.length > 1) audit.severalKinds.push({ id: c.id, kinds });
  }
  for (const f of flows) {
    if (dfd3FlowFacts(f, rules).kind === "none" && f.relationship) audit.structuralFlows.push({ id: f.id, relationship: f.relationship });
  }
  return audit;
}
