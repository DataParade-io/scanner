/**
 * STRIDE per element (DATAP-914): which threat categories apply to a component or flow.
 * The table is patterns/stride.rules.yaml. Every category starts as "unknown". The status
 * rules in the same file (DATAP-915) set "mitigated" or "open" from flow control and
 * authentication evidence, and, for processes and data stores (DATAP-977), from code evidence
 * on the component (patterns/stride-code-controls.rules.yaml). No evidence never sets "open".
 */
import { getRuleEngine, type LoadedPack } from "../rules";
import type { KindSettings } from "../rules/kinds";
import type { FlowAuthentication, FlowControlEvidence, FlowRelationship } from "../core/types/data-flow";

export type StrideElementKind = "external_entity" | "process" | "data_store" | "data_flow";
export type ThreatStatus = "unknown" | "mitigated" | "open";

/** One line of evidence behind a threat status. `control` is a control id or `auth:<kind>`. */
export interface ThreatEvidence {
  control: string;
  filePath: string;
  line: number;
}

export interface ElementThreat {
  framework: string;
  category: string;
  status: ThreatStatus;
  /** `<framework>/v<version>/<element kind>`: the table row that made the category apply. */
  ruleId: string;
  /** `<framework>/v<version>/<element kind>/<category>`: the status rule that set the status. Absent when unknown. */
  statusRuleId?: string;
  /** The evidence that set the status. Absent when unknown. */
  evidence?: ThreatEvidence[];
}

/** The flow facts that status rules read. */
export interface ThreatFlowInput {
  sourceComponentId?: string;
  targetComponentId?: string;
  authentication?: FlowAuthentication;
  controls?: FlowControlEvidence[];
  relationship?: FlowRelationship;
}

const MAX_THREAT_EVIDENCE = 6;

type StrideSettings = KindSettings<"stride">;

/**
 * The STRIDE table: the settings of the `stride` pack, and the pack itself, whose rules say which
 * element kind a component has.
 */
export interface StrideRules {
  version: number;
  framework: string;
  categories: StrideSettings["categories"];
  elements: StrideSettings["elements"];
  status_rules: StrideSettings["status_rules"];
  structural_flow_relationships: StrideSettings["structural_flow_relationships"];
  pack: LoadedPack<"stride">;
}

let cached: StrideRules | undefined;

/** The ids of the controls that the packs can report, to check the status rules against. */
function knownControlIds(): Set<string> {
  const engine = getRuleEngine();
  const ids = new Set<string>();
  for (const rule of engine.pack("flow-controls", "flow_control").rules) ids.add(rule.outcome.control);
  for (const rule of engine.pack("flow-authentication", "flow_authentication").rules) ids.add(`auth:${rule.outcome.kind}`);
  for (const rule of engine.pack("stride-code-controls", "stride_code_control").rules) {
    if (rule.outcome.role === "control") ids.add(rule.outcome.control);
  }
  return ids;
}

export function loadStrideRules(): StrideRules {
  if (cached) return cached;
  const pack = getRuleEngine().pack("stride", "stride");
  const rules: StrideRules = {
    version: pack.version,
    framework: pack.settings.framework,
    categories: pack.settings.categories,
    elements: pack.settings.elements,
    status_rules: pack.settings.status_rules,
    structural_flow_relationships: pack.settings.structural_flow_relationships,
    pack,
  };
  const known = new Set(rules.categories.map((c) => c.id));
  for (const [kind, row] of Object.entries(rules.elements)) {
    for (const c of row.categories) {
      if (!known.has(c)) throw new Error(`stride.rules.yaml: ${kind} uses unknown category ${c}`);
    }
  }
  for (const [kind, byCategory] of Object.entries(rules.status_rules)) {
    const applies = new Set(rules.elements[kind as StrideElementKind]?.categories ?? []);
    for (const c of Object.keys(byCategory ?? {})) {
      if (!applies.has(c)) throw new Error(`stride.rules.yaml: status rule ${kind}/${c} is for a category that does not apply`);
    }
  }
  // A control id that no pack reports would never set a status.
  const controls = knownControlIds();
  for (const [kind, byCategory] of Object.entries(rules.status_rules)) {
    for (const [category, rule] of Object.entries(byCategory ?? {})) {
      for (const id of [...rule.mitigated_by, ...rule.opened_by]) {
        if (!controls.has(id)) throw new Error(`stride.rules.yaml: status rule ${kind}/${category} names control ${id}, which no pack reports`);
      }
    }
  }
  // Rule ids carry the table version, so results from different tables are never compared as the same.
  for (const rule of pack.rules) {
    if (!rule.id.startsWith(`${rules.framework}/v${rules.version}/`)) {
      throw new Error(`stride.rules.yaml: rule id ${rule.id} must start with ${rules.framework}/v${rules.version}/`);
    }
  }
  cached = rules;
  return cached;
}

/** The text that the component rules read: `<type>/<subType>`, with an empty sub type when there is none. */
export function componentKey(component: { type: string; subType?: string }): string {
  return `${component.type}/${component.subType ?? ""}`;
}

/** The element kind of a component; undefined when no rule matches. */
export function strideComponentKind(
  component: { type: string; subType?: string },
  rules: StrideRules = loadStrideRules(),
): StrideElementKind | undefined {
  return rules.pack.firstString(componentKey(component))?.outcome.kind;
}

export function strideThreatsForKind(kind: StrideElementKind, rules: StrideRules = loadStrideRules()): ElementThreat[] {
  const row = rules.elements[kind];
  if (!row) return [];
  const order = new Map(rules.categories.map((c, i) => [c.id, i]));
  return [...row.categories]
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map((category) => ({
      framework: rules.framework,
      category,
      status: "unknown" as const,
      ruleId: `${rules.framework}/v${rules.version}/${kind}`,
    }));
}

export function isStructuralFlowForStride(
  flow: ThreatFlowInput,
  rules: StrideRules = loadStrideRules(),
): boolean {
  return flow.relationship !== undefined && rules.structural_flow_relationships.includes(flow.relationship);
}

/** Control and authentication evidence of one flow, as threat evidence with its effect. */
function flowEvidence(flow: ThreatFlowInput): Array<ThreatEvidence & { weakens: boolean }> {
  const out: Array<ThreatEvidence & { weakens: boolean }> = [];
  for (const c of flow.controls ?? []) {
    out.push({ control: c.control, filePath: c.filePath, line: c.line, weakens: c.effect === "weakens" });
  }
  for (const a of flow.authentication?.evidence ?? []) {
    out.push({ control: `auth:${a.kind}`, filePath: a.filePath, line: a.line, weakens: false });
  }
  return out;
}

function isChecked(flow: ThreatFlowInput): boolean {
  return flow.controls !== undefined || flow.authentication !== undefined;
}

function strip(e: ThreatEvidence & { weakens?: boolean }): ThreatEvidence {
  return { control: e.control, filePath: e.filePath, line: e.line };
}

type StatusRule = { mitigated_by: string[]; opened_by: string[] };

function withStatus(
  threat: ElementThreat,
  status: ThreatStatus,
  kind: StrideElementKind,
  evidence: ThreatEvidence[],
  rules: StrideRules,
): ElementThreat {
  if (status === "unknown") return threat;
  return {
    ...threat,
    status,
    statusRuleId: `${rules.framework}/v${rules.version}/${kind}/${threat.category}`,
    evidence: evidence.slice(0, MAX_THREAT_EVIDENCE),
  };
}

/** Status of one category from one flow's evidence. */
function flowStatus(flow: ThreatFlowInput, rule: StatusRule): { status: ThreatStatus; evidence: ThreatEvidence[] } {
  const evidence = flowEvidence(flow);
  const open = evidence.filter((e) => e.weakens && rule.opened_by.includes(e.control));
  if (open.length > 0) return { status: "open", evidence: open.map(strip) };
  const mitigated = evidence.filter((e) => !e.weakens && rule.mitigated_by.includes(e.control));
  if (mitigated.length > 0) return { status: "mitigated", evidence: mitigated.map(strip) };
  return { status: "unknown", evidence: [] };
}

/**
 * Threats of a component. For an external entity, `flows` are the flows to and from it:
 * one "open" flow makes the category open; it is mitigated only when every checked flow
 * is mitigated.
 */
export function strideThreatsForComponent(
  component: { type: string; subType?: string; controls?: FlowControlEvidence[] },
  flows: ThreatFlowInput[] = [],
  rules: StrideRules = loadStrideRules(),
): ElementThreat[] {
  const kind = strideComponentKind(component, rules);
  if (!kind) return [];
  const statusRules = rules.status_rules[kind] ?? {};
  const checked = flows.filter((flow) => isChecked(flow) && !isStructuralFlowForStride(flow, rules));
  return strideThreatsForKind(kind, rules).map((threat) => {
    const rule = statusRules[threat.category];
    if (!rule) return threat;
    if (kind === "process" || kind === "data_store") {
      // A process or data store reads the code evidence on the component itself, not its flows.
      const own = flowStatus({ controls: component.controls }, rule);
      return withStatus(threat, own.status, kind, own.evidence, rules);
    }
    if (checked.length === 0) return threat;
    const results = checked.map((f) => flowStatus(f, rule));
    const open = results.filter((r) => r.status === "open");
    if (open.length > 0) return withStatus(threat, "open", kind, open.flatMap((r) => r.evidence), rules);
    if (results.every((r) => r.status === "mitigated")) {
      // One line per flow first, so the evidence covers as many flows as the cap allows.
      const first = results.map((r) => r.evidence[0]!);
      return withStatus(threat, "mitigated", kind, first, rules);
    }
    return threat;
  });
}

/** Threats of a data flow, with statuses from its control and authentication evidence. */
export function strideThreatsForFlow(flow: ThreatFlowInput = {}, rules: StrideRules = loadStrideRules()): ElementThreat[] {
  if (isStructuralFlowForStride(flow, rules)) return [];
  const statusRules = rules.status_rules.data_flow ?? {};
  return strideThreatsForKind("data_flow", rules).map((threat) => {
    const rule = statusRules[threat.category];
    if (!rule) return threat;
    const { status, evidence } = flowStatus(flow, rule);
    return withStatus(threat, status, "data_flow", evidence, rules);
  });
}
