/**
 * Backward trace of the data-flows layer. For every accepted gold flow it records the chain of
 * links a scanner needs in order to match it, and blames a missed flow on the first link that failed:
 *
 * Decision (lead, 2026-12-15): the data step counts categories carried by the flow layer, because the
 * scorer judges flows by their own categories (decided 2026-12-15). A gold category is present when
 * a predicted flow at the gold flow's location (same file, overlapping lines or within DATA_NEAR_LINES)
 * carries it, as well as when an occurrence or data item does. Each found category reports which layer
 * named it: `flow`, `occurrences` or `data-items`.
 *
 *   1. source endpoint  is the gold source component matched by a predicted component?
 *   2. sink endpoint    the same test for the target
 *   3. data             is each gold category found as a data item or occurrence at the flow evidence?
 *   4. link             given both endpoints, is there a predicted flow between them, and is it the
 *                       right way round, with the right categories and type?
 *   5. match            did the scorer match the flow?
 *
 * This module holds the classification only. It takes plain inputs (gold flows, predicted flows,
 * predicted components and data items of one packet) so it can be tested on small fixtures.
 * `flow-backtrace-inputs.ts` builds the inputs from a scorecard run with the scorer's own
 * assignment and matchers; nothing here re-implements matching. Whether a pair of flows fails on
 * endpoint, type, vendor or category comes from `attributeGraphMatch`, passed in as `stagesFor`.
 */

import { goldFunnelFlags, type GoldFunnelFlags } from "./flow-funnel";

export const FLOW_BACKTRACE_SCHEMA = "flow-backtrace/1";

export const FIRST_BREAKS = [
  "source_missing",
  "source_identity",
  "sink_missing",
  "sink_identity",
  "data_missing",
  "data_wrong_category",
  "link_missing",
  "link_wrong_direction",
  "link_wrong_categories",
  "link_wrong_type",
  "scorer_or_label",
  "out_of_scope",
] as const;
export type FirstBreak = (typeof FIRST_BREAKS)[number];

export type MatchStage =
  | "topology_detection"
  | "endpoint_resolution"
  | "semantic_classification"
  | "vendor_resolution"
  | "data_categories";

export interface Loc {
  file_path: string;
  start_line: number;
  end_line: number;
}

/** One end of a flow: the identity the scorer compares (`type:subtype`, a third party by its subtype) and the vendor. */
export interface EndpointSpec {
  identity: string;
  endpoint_key: string | null;
  vendor: string | null;
}

/** The gold component record a gold flow names as its source or target, with the scorer's verdict on it. */
export interface GoldComponentRef {
  id: string;
  name: string | null;
  identity_key: string;
  locations: Loc[];
  matched: boolean;
}

export interface GoldFlowInput {
  id: string;
  subject_name: string | null;
  identity_key: string;
  flow_type: string;
  categories: string[];
  locations: Loc[];
  source: EndpointSpec;
  target: EndpointSpec;
  source_component: GoldComponentRef | null;
  target_component: GoldComponentRef | null;
  /** Id of the predicted flow the scorer paired with this gold flow, or null. */
  matched_pred_id: string | null;
  /** The scanner never read the evidence file (the layer ledger), so the flow cannot be scored. */
  unread: boolean;
  disposition_candidate?: string | null;
}

export interface PredFlowInput {
  id: string;
  key: string;
  identity_key: string;
  source: EndpointSpec;
  target: EndpointSpec;
  source_name?: string;
  target_name?: string;
  flow_type: string;
  categories: string[];
  locations: Loc[];
  relationship?: string;
  rules?: string[];
}

export interface PredComponentInput {
  id: string;
  name: string;
  /** Flow-level identity: `type:subtype`, `application` read as `service`, a third party by subtype. */
  identity: string;
  vendor: string | null;
  locations: Loc[];
}

export interface PredDataItemInput {
  layer: "occurrences" | "data-items" | "flow";
  /** The concept the scanner gives the item (`pd:EmailAddress`). */
  category: string;
  /** Concepts above `category` in the taxonomy. */
  ancestry: string[];
  locations: Loc[];
}

export interface PacketBacktraceInput {
  packet: string;
  gold: GoldFlowInput[];
  predicted: PredFlowInput[];
  components: PredComponentInput[];
  dataItems: PredDataItemInput[];
  /** Stages of the strict match that fail for a (gold, predicted) pair, from the scorer's `attributeGraphMatch`. Empty: the pair matches. */
  stagesFor: (goldId: string, predId: string) => MatchStage[];
}

export type EndpointStatus = "matched" | "identity_mismatch" | "missing";

export interface EndpointCheck {
  role: "source" | "sink";
  identity: string;
  vendor: string | null;
  /** `gold_component`: the scorer's component verdict on the gold component record the flow names. `type_in_packet`: no such record, so the test is a predicted component of this identity. */
  basis: "gold_component" | "type_same_file" | "type_in_packet" | "none";
  status: EndpointStatus;
  component: null | { id: string; name: string | null; identity_key: string; evidence: Loc | null };
  /** Predicted components that are there but have another identity (identity_mismatch), or that matched. */
  predicted: Array<{ name: string; identity: string; location: Loc | null }>;
  note: string;
}

export type DataLayer = "flow" | "occurrences" | "data-items";
export const DATA_LAYERS: DataLayer[] = ["flow", "occurrences", "data-items"];

export type CategoryStatus = "found" | "wrong_category" | "missing";

/**
 * A data item counts as "at the flow's lines" when it overlaps them, or sits in the same file within
 * this many lines. A flow's evidence is often the statement that writes or sends the data, and the
 * occurrences are the names a few lines above it (`const { email } = ...` then `db.insert(...)`).
 */
export const DATA_NEAR_LINES = 5;

export interface CategoryCheck {
  category: string;
  status: CategoryStatus;
  /** Found only by items near the lines, none overlapping them. */
  near_only: boolean;
  found_by: Array<{ layer: string; category: string; location: Loc; distance: "exact" | "near" }>;
  /** Items at the evidence with another category (wrong_category). */
  other_at_location: Array<{ layer: string; category: string; location: Loc }>;
  /** The category is found in the evidence file, on other lines. */
  elsewhere_in_file: boolean;
  /** Distinct layers that name the category at the flow's lines: `flow`, `occurrences`, `data-items`. */
  named_by: DataLayer[];
}

export interface DataCheck {
  status: "not_applicable" | "all_found" | "wrong_category" | "missing";
  categories: CategoryCheck[];
}

export type LinkStatus =
  | "matched"
  | "present"
  | "wrong_direction"
  | "wrong_categories"
  | "wrong_type"
  | "blocked_assignment"
  | "endpoint_key_or_vendor_differs"
  | "absent";

export interface LinkCandidate {
  key: string;
  identity_key: string;
  flow_type: string;
  categories: string[];
  relationship: string | null;
  rules: string[];
  failed_stages: MatchStage[];
  location: Loc | null;
  relation: "same_identity_at_location" | "reverse_identity" | "other_identity_at_location" | "same_identity_other_lines";
}

export interface LinkCheck {
  /** Both endpoints matched, so the link is the next link of the chain. When false the link is described for information only. */
  evaluated: boolean;
  status: LinkStatus;
  /** Short grouping key for the mechanism, for the summary. */
  mechanism: string;
  candidates: LinkCandidate[];
}

export interface BacktraceRecord {
  id: string;
  packet: string;
  gold_id: string;
  subject_name: string | null;
  identity_key: string;
  flow_type: string;
  disposition_candidate: string | null;
  categories: string[];
  evidence: Loc | null;
  evidence_locations: Loc[];
  matched: boolean;
  /** Null when the flow matched. */
  first_break: FirstBreak | null;
  /** Other links that also failed, in chain order (not the first). */
  also_failed: string[];
  chain: {
    source: EndpointCheck;
    sink: EndpointCheck;
    data: DataCheck;
    link: LinkCheck;
    match: { matched: boolean; scanner_flow: null | { key: string; identity_key: string; flow_type: string; categories: string[]; locations: number } };
  };
  /** Where the flow stands in the flow funnel (see `flow-funnel.ts`). */
  funnel: GoldFunnelFlags;
  /** Matched flows only: things that make the match less solid than it looks. */
  suspicious: Array<{ code: SuspiciousCode; detail: string }>;
}

export const SUSPICIOUS_CODES = [
  "superset_categories",
  "gold_has_no_categories",
  "flow_type_ancestor",
  "scanner_flow_covers_many_gold",
  "categories_not_evidenced_by_data",
  "endpoint_component_unmatched",
  "broad_scanner_flow",
] as const;
export type SuspiciousCode = (typeof SUSPICIOUS_CODES)[number];

const MAX_LOCATIONS = 6;
/** A scanner flow with this many locations merges many code sites. */
const BROAD_FLOW_LOCATIONS = 5;

function norm(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\/+/, "").trim();
}

export function locsOverlap(a: Loc[], b: Loc[]): boolean {
  return a.some((x) => b.some((y) => norm(x.file_path) === norm(y.file_path) && x.start_line <= y.end_line && y.start_line <= x.end_line));
}

function sameFile(a: Loc[], b: Loc[]): boolean {
  return a.some((x) => b.some((y) => norm(x.file_path) === norm(y.file_path)));
}

function firstOverlap(from: Loc[], anchor: Loc[]): Loc | null {
  return from.find((x) => anchor.some((y) => norm(x.file_path) === norm(y.file_path) && x.start_line <= y.end_line && y.start_line <= x.end_line)) ?? null;
}

function firstInFile(from: Loc[], anchor: Loc[]): Loc | null {
  return from.find((x) => anchor.some((y) => norm(x.file_path) === norm(y.file_path))) ?? null;
}

/** `flow:<a>-><b>` to its two sides, or null for a key that is not typed. */
export function flowSides(identityKey: string): { source: string; target: string } | null {
  const body = identityKey.replace(/^flow:/, "");
  const arrow = body.indexOf("->");
  if (arrow <= 0) return null;
  return { source: body.slice(0, arrow), target: body.slice(arrow + 2) };
}

function reverseKey(identityKey: string): string | null {
  const sides = flowSides(identityKey);
  return sides ? `flow:${sides.target}->${sides.source}` : null;
}

function plain(loc: Loc): Loc {
  return { file_path: loc.file_path, start_line: loc.start_line, end_line: loc.end_line };
}

// --- Endpoint ---------------------------------------------------------------

function vendorOk(spec: EndpointSpec, component: PredComponentInput): boolean {
  if (spec.vendor === null) return true;
  return component.vendor === spec.vendor || (spec.endpoint_key !== null && component.vendor === spec.endpoint_key);
}

export function checkEndpoint(
  role: "source" | "sink",
  spec: EndpointSpec,
  ref: GoldComponentRef | null,
  flowLocations: Loc[],
  components: PredComponentInput[],
  /** Identities of both ends of the flow: a component of an end's own identity is no evidence against the other end. */
  endIdentities: string[] = [],
): EndpointCheck {
  const base = { role, identity: spec.identity, vendor: spec.vendor };
  if (ref && ref.locations.length > 0) {
    const component = { id: ref.id, name: ref.name, identity_key: ref.identity_key, evidence: ref.locations[0] ? plain(ref.locations[0]) : null };
    if (ref.matched) {
      return { ...base, basis: "gold_component", status: "matched", component, predicted: [], note: "gold component matched by the scorer" };
    }
    const overlapping = components.filter((c) => locsOverlap(c.locations, ref.locations));
    if (overlapping.length > 0) {
      return {
        ...base,
        basis: "gold_component",
        status: "identity_mismatch",
        component,
        predicted: overlapping.slice(0, MAX_LOCATIONS).map((c) => ({ name: c.name, identity: c.identity, location: firstOverlap(c.locations, ref.locations) })),
        note: "a predicted component sits at the gold component's lines with another identity",
      };
    }
    return { ...base, basis: "gold_component", status: "missing", component, predicted: [], note: "no predicted component at the gold component's lines" };
  }

  const same = components.filter((c) => c.identity === spec.identity && vendorOk(spec, c));
  if (same.length > 0) {
    const inFile = same.find((c) => sameFile(c.locations, flowLocations));
    return {
      ...base,
      basis: inFile ? "type_same_file" : "type_in_packet",
      status: "matched",
      component: null,
      predicted: same.slice(0, 3).map((c) => ({ name: c.name, identity: c.identity, location: c.locations[0] ? plain(c.locations[0]) : null })),
      note: inFile ? "a predicted component of this identity is in the flow's file" : "a predicted component of this identity exists in the packet",
    };
  }
  const nearby = components.filter((c) => !endIdentities.includes(c.identity) && sameFile(c.locations, flowLocations));
  if (nearby.length > 0 || components.some((c) => c.identity === spec.identity)) {
    return {
      ...base,
      basis: "type_in_packet",
      status: "identity_mismatch",
      component: null,
      predicted: nearby.slice(0, MAX_LOCATIONS).map((c) => ({ name: c.name, identity: c.identity, location: firstInFile(c.locations, flowLocations) })),
      note: nearby.length > 0 ? "predicted components in the flow's file have another identity" : "a component of this identity exists, with another vendor",
    };
  }
  return { ...base, basis: "none", status: "missing", component: null, predicted: [], note: "no predicted component of this identity in the packet" };
}

// --- Data -------------------------------------------------------------------

function itemHasCategory(item: PredDataItemInput, category: string): boolean {
  return item.category === category || item.ancestry.includes(category);
}

function nearLocation(from: Loc[], anchor: Loc[], window: number): Loc | null {
  return (
    from.find((x) => anchor.some((y) => norm(x.file_path) === norm(y.file_path) && x.start_line <= y.end_line + window && y.start_line <= x.end_line + window)) ?? null
  );
}

/**
 * One item per (predicted flow, category) so the flow layer is tested like the other two layers. The scorer
 * judges a predicted flow by the categories the flow carries, so these count as present data.
 */
export function flowLayerItems(flows: PredFlowInput[]): PredDataItemInput[] {
  return flows.flatMap((flow) => flow.categories.map((category) => ({ layer: "flow" as const, category, ancestry: [], locations: flow.locations })));
}

export function checkData(
  gold: GoldFlowInput,
  dataItems: PredDataItemInput[],
  window: number = DATA_NEAR_LINES,
  flows: PredFlowInput[] = [],
): DataCheck {
  if (gold.categories.length === 0) return { status: "not_applicable", categories: [] };
  const items = [...flowLayerItems(flows), ...dataItems];
  const located = items
    .map((item) => {
      const exact = firstOverlap(item.locations, gold.locations);
      return { item, exact, near: exact ?? nearLocation(item.locations, gold.locations, window) };
    })
    .filter((entry) => entry.near !== null);
  const categories: CategoryCheck[] = gold.categories.map((category) => {
    const found = located.filter((entry) => itemHasCategory(entry.item, category));
    // A wrong category is a data item on the very lines under another category; a neighbour says nothing about these lines.
    const other = located.filter((entry) => entry.item.layer !== "flow" && entry.exact !== null && !itemHasCategory(entry.item, category));
    const elsewhere = dataItems.some((item) => itemHasCategory(item, category) && sameFile(item.locations, gold.locations));
    const view = (entry: (typeof located)[number]) => ({
      layer: entry.item.layer,
      category: entry.item.category,
      location: plain((entry.exact ?? entry.near)!),
      distance: entry.exact ? ("exact" as const) : ("near" as const),
    });
    const status: CategoryStatus = found.length > 0 ? "found" : other.length > 0 ? "wrong_category" : "missing";
    return {
      category,
      status,
      near_only: found.length > 0 && found.every((entry) => entry.exact === null),
      found_by: found.sort((a, b) => Number(a.exact === null) - Number(b.exact === null)).slice(0, 3).map(view),
      other_at_location: status === "wrong_category" ? other.slice(0, 3).map((entry) => ({ layer: entry.item.layer, category: entry.item.category, location: plain(entry.exact!) })) : [],
      elsewhere_in_file: status !== "found" && elsewhere,
      named_by: DATA_LAYERS.filter((layer) => found.some((entry) => entry.item.layer === layer)),
    };
  });
  const failed = categories.filter((c) => c.status !== "found");
  if (failed.length === 0) return { status: "all_found", categories };
  // wrong_category only when every failed category was seen under another name at the evidence.
  return { status: failed.every((c) => c.status === "wrong_category") ? "wrong_category" : "missing", categories };
}

// --- Link -------------------------------------------------------------------

function candidateView(
  pred: PredFlowInput,
  relation: LinkCandidate["relation"],
  stages: MatchStage[],
  anchor: Loc[],
): LinkCandidate {
  return {
    key: pred.key,
    identity_key: pred.identity_key,
    flow_type: pred.flow_type,
    categories: pred.categories,
    relationship: pred.relationship ?? null,
    rules: pred.rules ?? [],
    failed_stages: stages,
    location: firstOverlap(pred.locations, anchor) ?? firstInFile(pred.locations, anchor),
    relation,
  };
}

export function checkLink(gold: GoldFlowInput, predicted: PredFlowInput[], stagesFor: PacketBacktraceInput["stagesFor"], matched: boolean, evaluated: boolean): LinkCheck {
  const atLocation = predicted.filter((p) => locsOverlap(p.locations, gold.locations));
  const sameAtLocation = atLocation.filter((p) => p.identity_key === gold.identity_key);
  const out = (status: LinkStatus, mechanism: string, candidates: LinkCandidate[]): LinkCheck => ({
    evaluated,
    status,
    mechanism,
    candidates: candidates.slice(0, MAX_LOCATIONS),
  });

  if (matched) {
    const pair = sameAtLocation.find((p) => p.id === gold.matched_pred_id) ?? sameAtLocation[0];
    return out("matched", "matched", pair ? [candidateView(pair, "same_identity_at_location", [], gold.locations)] : []);
  }

  if (sameAtLocation.length > 0) {
    const scored = sameAtLocation
      .map((p) => ({ p, stages: stagesFor(gold.id, p.id) }))
      .sort((a, b) => a.stages.length - b.stages.length);
    const views = scored.map(({ p, stages }) => candidateView(p, "same_identity_at_location", stages, gold.locations));
    const best = scored[0]!.stages;
    if (best.length === 0) return out("blocked_assignment", "assignment_blocked: a strict match exists and the one-to-one rule dropped it", views);
    if (best.includes("endpoint_resolution") || best.includes("vendor_resolution")) {
      return out("endpoint_key_or_vendor_differs", "same_identity_endpoint_key_or_vendor_differs", views);
    }
    if (best.includes("semantic_classification")) {
      const pred = scored[0]!.p;
      return out("wrong_type", `flow_type_differs: predicted ${pred.flow_type || "none"}, gold ${gold.flow_type || "none"}`, views);
    }
    if (best.includes("data_categories")) {
      const pred = scored[0]!.p;
      const missing = gold.categories.filter((c) => !pred.categories.includes(c));
      return out("wrong_categories", `categories_differ: ${pred.categories.length === 0 ? "predicted none" : `predicted lacks ${missing.join(", ")}`}`, views);
    }
    return out("present", "same_identity_present_no_match", views);
  }

  const reverse = reverseKey(gold.identity_key);
  if (reverse && reverse !== gold.identity_key) {
    const reverseHere = predicted.filter((p) => p.identity_key === reverse && (locsOverlap(p.locations, gold.locations) || sameFile(p.locations, gold.locations)));
    if (reverseHere.length > 0) {
      return out(
        "wrong_direction",
        "reverse_direction",
        reverseHere.map((p) => candidateView(p, "reverse_identity", stagesFor(gold.id, p.id), gold.locations)),
      );
    }
  }

  if (atLocation.length > 0) {
    return out(
      "absent",
      `other_identity_at_location: ${atLocation[0]!.identity_key.replace(/^flow:/, "")} instead of ${gold.identity_key.replace(/^flow:/, "")}`,
      atLocation.map((p) => candidateView(p, "other_identity_at_location", stagesFor(gold.id, p.id), gold.locations)),
    );
  }
  const elsewhere = predicted.filter((p) => p.identity_key === gold.identity_key && sameFile(p.locations, gold.locations));
  if (elsewhere.length > 0) {
    return out("absent", "same_identity_other_lines", elsewhere.map((p) => candidateView(p, "same_identity_other_lines", stagesFor(gold.id, p.id), gold.locations)));
  }
  return out("absent", `no_flow_at_location: ${gold.flow_type || "data_transfer"}`, []);
}

function linkBreak(link: LinkCheck): FirstBreak {
  switch (link.status) {
    case "wrong_direction":
      return "link_wrong_direction";
    case "wrong_categories":
      return "link_wrong_categories";
    case "wrong_type":
      return "link_wrong_type";
    case "absent":
      return "link_missing";
    default:
      // blocked_assignment, endpoint_key_or_vendor_differs, present: everything is there, the scorer or the label decides.
      return "scorer_or_label";
  }
}

// --- Whole flow -------------------------------------------------------------

function suspiciousOf(gold: GoldFlowInput, pred: PredFlowInput | undefined, record: Pick<BacktraceRecord["chain"], "source" | "sink" | "data">, input: PacketBacktraceInput): BacktraceRecord["suspicious"] {
  const out: BacktraceRecord["suspicious"] = [];
  if (gold.categories.length === 0) {
    out.push({ code: "gold_has_no_categories", detail: "the gold names no category, so any predicted set matches" });
  }
  if (pred) {
    const extras = pred.categories.filter((c) => !gold.categories.includes(c));
    if (gold.categories.length > 0 && extras.length > 0) {
      out.push({ code: "superset_categories", detail: `predicted has ${extras.length} more: ${extras.join(", ")}` });
    }
    if (pred.flow_type !== gold.flow_type) {
      out.push({ code: "flow_type_ancestor", detail: `gold ${gold.flow_type || "none"}, predicted ${pred.flow_type || "none"}` });
    }
    const covered = input.gold.filter((g) => g.id !== gold.id && locsOverlap(g.locations, pred.locations)).length;
    if (covered > 0) {
      out.push({ code: "scanner_flow_covers_many_gold", detail: `the scanner flow's lines also overlap ${covered} other gold flow(s)` });
    }
    if (pred.locations.length >= BROAD_FLOW_LOCATIONS) {
      out.push({ code: "broad_scanner_flow", detail: `the scanner flow has ${pred.locations.length} locations` });
    }
  }
  // The flow's own categories are no evidence for the flow; this check asks only whether the data layers see them.
  const lacking = record.data.categories.filter((c) => !c.named_by.some((layer) => layer !== "flow")).map((c) => c.category);
  if (lacking.length > 0) {
    out.push({ code: "categories_not_evidenced_by_data", detail: `no data item or occurrence at the evidence for ${lacking.join(", ")}` });
  }
  for (const end of [record.source, record.sink]) {
    if (end.status !== "matched") {
      out.push({ code: "endpoint_component_unmatched", detail: `${end.role} ${end.identity}: ${end.status}` });
    }
  }
  return out;
}

export function traceFlow(gold: GoldFlowInput, input: PacketBacktraceInput): BacktraceRecord {
  const matched = gold.matched_pred_id !== null;
  const source = checkEndpoint("source", gold.source, gold.source_component, gold.locations, input.components, [gold.source.identity, gold.target.identity]);
  const sink = checkEndpoint("sink", gold.target, gold.target_component, gold.locations, input.components, [gold.source.identity, gold.target.identity]);
  const endpointsOk = source.status === "matched" && sink.status === "matched";
  const link = checkLink(gold, input.predicted, input.stagesFor, matched, endpointsOk);
  const data = checkData(gold, input.dataItems, DATA_NEAR_LINES, input.predicted);
  const pred = matched ? input.predicted.find((p) => p.id === gold.matched_pred_id) : undefined;

  const failures: FirstBreak[] = [];
  if (!matched) {
    if (source.status !== "matched") failures.push(source.status === "missing" ? "source_missing" : "source_identity");
    if (sink.status !== "matched") failures.push(sink.status === "missing" ? "sink_missing" : "sink_identity");
    if (data.status === "missing") failures.push("data_missing");
    if (data.status === "wrong_category") failures.push("data_wrong_category");
    // The endpoints decide whether the link is the next link; a missing endpoint already is the break.
    failures.push(linkBreak(link));
  }
  const firstBreak: FirstBreak | null = gold.unread ? "out_of_scope" : (failures[0] ?? null);
  const alsoFailed: string[] = firstBreak === "out_of_scope" ? [] : failures.slice(1);

  const chain = { source, sink, data, link, match: { matched, scanner_flow: pred ? { key: pred.key, identity_key: pred.identity_key, flow_type: pred.flow_type, categories: pred.categories, locations: pred.locations.length } : null } };
  return {
    id: `${input.packet}/${gold.id}`,
    packet: input.packet,
    gold_id: gold.id,
    subject_name: gold.subject_name,
    identity_key: gold.identity_key,
    flow_type: gold.flow_type,
    disposition_candidate: gold.disposition_candidate ?? null,
    categories: gold.categories,
    evidence: gold.locations[0] ? plain(gold.locations[0]) : null,
    evidence_locations: gold.locations.slice(0, MAX_LOCATIONS).map(plain),
    matched,
    first_break: matched ? null : firstBreak,
    also_failed: matched ? [] : alsoFailed,
    chain,
    funnel: goldFunnelFlags(gold, input, source.status === "matched", sink.status === "matched", DATA_NEAR_LINES),
    suspicious: matched ? suspiciousOf(gold, pred, chain, input) : [],
  };
}

// --- False positives --------------------------------------------------------

export const FP_BUCKETS = [
  "duplicate_of_matched_flow",
  "overlaps_missed_gold",
  "overlaps_unscored_gold",
  "endpoint_not_in_gold",
  "unlabelled_file",
  "no_personal_data",
  "unlabelled_location",
] as const;
export type FalsePositiveBucket = (typeof FP_BUCKETS)[number];

/** The scorer's cause for a false positive (`flow-mismatches.ts`). */
export type FlowFalsePositiveCause =
  | "no_gold_at_location"
  | "unscored_gold_at_location"
  | "gold_differs"
  | "gold_already_matched"
  | "ambiguous_assignment";

export interface FalsePositiveInput {
  packet: string;
  id: string;
  cause: FlowFalsePositiveCause;
  pred: PredFlowInput;
  /** Gold flows whose lines the prediction overlaps (from the scorer's `near`). */
  related_gold_ids: string[];
}

export interface FalsePositiveRecord {
  id: string;
  packet: string;
  bucket: FalsePositiveBucket;
  scorer_cause: FlowFalsePositiveCause;
  identity_key: string;
  flow_type: string;
  categories: string[];
  relationship: string | null;
  rules: string[];
  evidence: Loc | null;
  locations: number;
  related_gold: Array<{ id: string; first_break: FirstBreak | null; matched: boolean }>;
}

/**
 * Bucket one in-scope scanner flow that matched no gold flow, by the first reason that holds:
 * the scorer found it overlapping gold (a duplicate of a matched flow, an overlap with a missed flow,
 * an unscored record), else it has an endpoint kind no gold flow of the packet has, else its file has no
 * gold flow, else it carries no personal data, else the lines are not labelled.
 */
export function bucketFalsePositive(
  fp: FalsePositiveInput,
  gold: GoldFlowInput[],
  records: Map<string, BacktraceRecord>,
): FalsePositiveRecord {
  const sides = flowSides(fp.pred.identity_key);
  const goldIdentities = new Set(gold.flatMap((g) => [g.source.identity, g.target.identity]));
  const endpointKnown = sides === null || (goldIdentities.has(sides.source) && goldIdentities.has(sides.target));
  const fileLabelled = gold.some((g) => sameFile(g.locations, fp.pred.locations));
  let bucket: FalsePositiveBucket;
  if (fp.cause === "gold_already_matched" || fp.cause === "ambiguous_assignment") bucket = "duplicate_of_matched_flow";
  else if (fp.cause === "gold_differs") bucket = "overlaps_missed_gold";
  else if (fp.cause === "unscored_gold_at_location") bucket = "overlaps_unscored_gold";
  else if (!endpointKnown) bucket = "endpoint_not_in_gold";
  else if (!fileLabelled) bucket = "unlabelled_file";
  else if (fp.pred.categories.length === 0) bucket = "no_personal_data";
  else bucket = "unlabelled_location";
  return {
    id: fp.id,
    packet: fp.packet,
    bucket,
    scorer_cause: fp.cause,
    identity_key: fp.pred.identity_key,
    flow_type: fp.pred.flow_type,
    categories: fp.pred.categories,
    relationship: fp.pred.relationship ?? null,
    rules: fp.pred.rules ?? [],
    evidence: fp.pred.locations[0] ? plain(fp.pred.locations[0]) : null,
    locations: fp.pred.locations.length,
    related_gold: fp.related_gold_ids.map((id) => {
      const record = records.get(`${fp.packet}/${id}`);
      return { id, first_break: record?.first_break ?? null, matched: record?.matched ?? false };
    }),
  };
}

// --- Aggregation ------------------------------------------------------------

export interface BlockingComponent {
  identity: string;
  packet: string;
  name: string | null;
  evidence: Loc | null;
  basis: EndpointCheck["basis"];
  /** `missing`, `identity_mismatch`, or `mixed` for a type-level endpoint that is missing for some flows and misidentified for others. */
  status: EndpointStatus | "mixed";
  /** Gold flows that fail at this component, at either end. */
  flows_blocked: number;
  /** Of those, flows for which this is the first break. */
  first_break_flows: number;
  /** What the scanner has instead (identity mismatches): identity names. */
  predicted_as: string[];
  gold_flow_ids: string[];
}

/**
 * Components that block gold flows: a failed endpoint is counted once per gold flow, and a self loop once.
 * An endpoint with a gold component record is one group per record. An endpoint without one is one group
 * per packet, identity and vendor: the packet lacks a component of that kind, wherever the flows are.
 */
export function blockingComponents(records: BacktraceRecord[]): BlockingComponent[] {
  const groups = new Map<string, BlockingComponent>();
  for (const record of records) {
    if (record.matched || record.first_break === "out_of_scope") continue;
    const seen = new Set<string>();
    for (const end of [record.chain.source, record.chain.sink]) {
      if (end.status === "matched") continue;
      const key = end.component ? `${record.packet}|component|${end.component.id}` : `${record.packet}|type|${end.identity}|${end.vendor ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let group = groups.get(key);
      if (!group) {
        group = {
          identity: end.component ? end.component.identity_key : end.identity,
          packet: record.packet,
          name: end.component?.name ?? null,
          evidence: end.component?.evidence ?? record.evidence,
          basis: end.basis,
          status: end.status,
          flows_blocked: 0,
          first_break_flows: 0,
          predicted_as: [],
          gold_flow_ids: [],
        };
        groups.set(key, group);
      } else if (group.status !== end.status) {
        group.status = "mixed";
      }
      for (const found of end.predicted) {
        const label = found.identity;
        if (!group.predicted_as.includes(label) && group.predicted_as.length < 4) group.predicted_as.push(label);
      }
      group.flows_blocked += 1;
      if ((end.role === "source" && (record.first_break === "source_missing" || record.first_break === "source_identity")) || (end.role === "sink" && (record.first_break === "sink_missing" || record.first_break === "sink_identity"))) {
        group.first_break_flows += 1;
      }
      group.gold_flow_ids.push(record.gold_id);
    }
  }
  return [...groups.values()].sort((a, b) => b.flows_blocked - a.flows_blocked || b.first_break_flows - a.first_break_flows || a.packet.localeCompare(b.packet) || a.identity.localeCompare(b.identity));
}

export interface BlockingCategory {
  category: string;
  /** Gold flows where the category failed the data step. */
  flows_failed: number;
  /** Of those, flows whose first break is the data step. */
  first_break_flows: number;
  missing: number;
  wrong_category: number;
  /** Failed, but found in the evidence file on other lines. */
  elsewhere_in_file: number;
}

export function blockingCategories(records: BacktraceRecord[]): BlockingCategory[] {
  const groups = new Map<string, BlockingCategory>();
  for (const record of records) {
    if (record.matched || record.first_break === "out_of_scope") continue;
    for (const category of record.chain.data.categories) {
      if (category.status === "found") continue;
      const group = groups.get(category.category) ?? { category: category.category, flows_failed: 0, first_break_flows: 0, missing: 0, wrong_category: 0, elsewhere_in_file: 0 };
      group.flows_failed += 1;
      if (record.first_break === "data_missing" || record.first_break === "data_wrong_category") group.first_break_flows += 1;
      if (category.status === "missing") group.missing += 1;
      else group.wrong_category += 1;
      if (category.elsewhere_in_file) group.elsewhere_in_file += 1;
      groups.set(category.category, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.flows_failed - a.flows_failed || b.first_break_flows - a.first_break_flows || a.category.localeCompare(b.category));
}

export interface LinkMechanismCount {
  mechanism: string;
  status: LinkStatus;
  /** Missed flows with this link mechanism whose endpoints are all matched (the link is the break or the next one). */
  flows: number;
  /** Of those, flows whose first break is the link step (or the scorer). */
  first_break_flows: number;
  /** Missed flows with this mechanism at the link even though an earlier link failed. */
  gated_by_earlier: number;
  example_flow_types: string[];
  example_rules: string[];
}

/** Link mechanisms of missed flows, grouped on the part of the mechanism before its detail. */
export function linkMechanisms(records: BacktraceRecord[]): LinkMechanismCount[] {
  const groups = new Map<string, LinkMechanismCount & { types: Map<string, number>; rules: Map<string, number> }>();
  for (const record of records) {
    if (record.matched || record.first_break === "out_of_scope") continue;
    const link = record.chain.link;
    const mechanism = link.mechanism;
    const group = groups.get(mechanism) ?? { mechanism, status: link.status, flows: 0, first_break_flows: 0, gated_by_earlier: 0, example_flow_types: [], example_rules: [], types: new Map(), rules: new Map() };
    if (link.evaluated) {
      group.flows += 1;
      if (record.first_break?.startsWith("link_") || record.first_break === "scorer_or_label") group.first_break_flows += 1;
    } else {
      group.gated_by_earlier += 1;
    }
    group.types.set(record.flow_type || "data_transfer", (group.types.get(record.flow_type || "data_transfer") ?? 0) + 1);
    for (const rule of link.candidates[0]?.rules ?? []) group.rules.set(rule, (group.rules.get(rule) ?? 0) + 1);
    groups.set(mechanism, group);
  }
  const top = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => `${name} (${count})`);
  return [...groups.values()]
    .map(({ types, rules, ...rest }) => ({ ...rest, example_flow_types: top(types), example_rules: top(rules) }))
    .sort((a, b) => b.flows - a.flows || b.gated_by_earlier - a.gated_by_earlier || a.mechanism.localeCompare(b.mechanism));
}

export function countByFirstBreak(records: BacktraceRecord[]): Record<FirstBreak | "matched", number> {
  const counts = Object.fromEntries([...FIRST_BREAKS, "matched" as const].map((key) => [key, 0])) as Record<FirstBreak | "matched", number>;
  for (const record of records) {
    if (record.matched) counts.matched += 1;
    else counts[record.first_break ?? "scorer_or_label"] += 1;
  }
  return counts;
}
