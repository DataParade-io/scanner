/**
 * Flow funnel (compass metrics; the strict match stays the headline).
 *
 * The strict match is all or nothing, so it hides how far a scanner got on a flow. The funnel puts
 * every gold flow through cumulative stages and counts how many reach each one:
 *
 *   1. source endpoint found       the trace's own endpoint test (matched, or a same-type predicted component)
 *   2. destination endpoint found  the same for the target
 *   3. linked                      some predicted flow of the gold flow's identity (source to target) exists in the packet, at any location
 *   4. located                     that flow's evidence overlaps the gold flow's lines, or sits within the window
 *   5. right data                  a located flow carries every gold category (partial credit: share of gold categories carried)
 *   6. full match                  the scorer's strict match
 *
 * A stage counts a flow only when the earlier stages hold, and a strictly matched flow holds all of them.
 * The precision side runs the predicted flows of fully labelled scopes (matched flows and in-scope false
 * positives) through the counterpart stages, so a stage cannot be raised by predicting more:
 *
 *   1. endpoints in gold   some gold flow of the packet has the flow's identity (source to target)
 *   2. located at gold     such a gold flow's lines overlap the flow's evidence, or sit within the window
 *   3. right data          the flow carries every category of that gold flow (and category precision: the share of the
 *                          flow's categories that the gold flow has; 1 when the gold names none, as for the scorer)
 *   4. full match          the scorer's strict match
 *
 * Pure functions over the plain inputs of `flow-backtrace.ts`; nothing here re-implements the scorer.
 */
import type { GoldFlowInput, Loc, PacketBacktraceInput, PredFlowInput } from "./flow-backtrace";

export interface GoldFunnelFlags {
  source_found: boolean;
  destination_found: boolean;
  linked: boolean;
  located: boolean;
  /** Best share of the gold categories carried by one located flow; 1 when the gold names none; 0 when not located. */
  category_share: number;
  /** A located flow carries every gold category. */
  right_data: boolean;
  matched: boolean;
}

function norm(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\/+/, "").trim();
}

/** The two location lists overlap, or sit in one file within `window` lines. */
export function locationsNear(a: Loc[], b: Loc[], window: number): boolean {
  return a.some((x) => b.some((y) => norm(x.file_path) === norm(y.file_path) && x.start_line <= y.end_line + window && y.start_line <= x.end_line + window));
}

function share(wanted: string[], carried: string[]): number {
  if (wanted.length === 0) return 1;
  return wanted.filter((category) => carried.includes(category)).length / wanted.length;
}

/** The funnel flags of one gold flow. `sourceFound` and `destinationFound` are the trace's endpoint verdicts. */
export function goldFunnelFlags(
  gold: GoldFlowInput,
  input: PacketBacktraceInput,
  sourceFound: boolean,
  destinationFound: boolean,
  window: number,
): GoldFunnelFlags {
  const matchedPred = gold.matched_pred_id === null ? undefined : input.predicted.find((p) => p.id === gold.matched_pred_id);
  const matched = gold.matched_pred_id !== null;
  const linkedFlows = input.predicted.filter((p) => p.identity_key === gold.identity_key);
  const located = linkedFlows.filter((p) => locationsNear(p.locations, gold.locations, window));
  if (matchedPred && !located.includes(matchedPred)) located.push(matchedPred);
  const best = located.reduce((top, p) => Math.max(top, share(gold.categories, p.categories)), 0);
  const isLinked = matched || (sourceFound && destinationFound && linkedFlows.length > 0);
  const isLocated = matched || (isLinked && located.length > 0);
  const categoryShare = isLocated ? best : 0;
  return {
    source_found: matched || sourceFound,
    destination_found: matched || destinationFound,
    linked: isLinked,
    located: isLocated,
    category_share: categoryShare,
    right_data: isLocated && categoryShare === 1,
    matched,
  };
}

export interface PredFunnelFlags {
  endpoints_in_gold: boolean;
  located_at_gold: boolean;
  right_data: boolean;
  /** Share of the flow's categories that the gold flow it sits at has; 0 when not located. */
  category_precision: number;
  matched: boolean;
}

/** The funnel flags of one predicted flow in a fully labelled scope. */
export function predictedFunnelFlags(pred: PredFlowInput, gold: GoldFlowInput[], matched: boolean, window: number): PredFunnelFlags {
  const sameEnds = gold.filter((g) => g.identity_key === pred.identity_key);
  const at = sameEnds.filter((g) => locationsNear(g.locations, pred.locations, window));
  const covering = at.filter((g) => g.categories.every((c) => pred.categories.includes(c)));
  const precision = at.reduce((top, g) => {
    const value = g.categories.length === 0 ? 1 : pred.categories.length === 0 ? 0 : pred.categories.filter((c) => g.categories.includes(c)).length / pred.categories.length;
    return Math.max(top, value);
  }, 0);
  const endpoints = matched || sameEnds.length > 0;
  const located = matched || (endpoints && at.length > 0);
  return {
    endpoints_in_gold: endpoints,
    located_at_gold: located,
    right_data: matched || (located && covering.length > 0),
    category_precision: matched ? Math.max(precision, 0) : located ? precision : 0,
    matched,
  };
}

export interface FunnelStage {
  key: string;
  label: string;
  count: number;
  /** Share of all flows on this side, 0 to 1; null when there are none. */
  share: number | null;
}

export interface FlowFunnel {
  note: string;
  gold: {
    total: number;
    stages: FunnelStage[];
    /** Mean share of gold categories carried, over all gold flows (0 for a flow that is not located). */
    category_recall_all: number | null;
    /** The same over the flows that are located. */
    category_recall_located: number | null;
    /** Located flows that carry every gold category. */
    all_categories_present: number;
  };
  predicted: {
    total: number;
    stages: FunnelStage[];
    /** Mean over all predicted flows of the share of their categories that the gold flow they sit at has (0 when not located). */
    category_precision_all: number | null;
    category_precision_located: number | null;
  };
}

export const FUNNEL_NOTE = "Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones.";

function stage(key: string, label: string, count: number, total: number): FunnelStage {
  return { key, label, count, share: total === 0 ? null : count / total };
}

function mean(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function buildFunnel(goldFlags: GoldFunnelFlags[], predFlags: PredFunnelFlags[]): FlowFunnel {
  const g = goldFlags;
  const located = g.filter((f) => f.located);
  const p = predFlags;
  const pLocated = p.filter((f) => f.located_at_gold);
  return {
    note: FUNNEL_NOTE,
    gold: {
      total: g.length,
      stages: [
        stage("source_found", "source endpoint found", g.filter((f) => f.source_found).length, g.length),
        stage("destination_found", "destination endpoint found", g.filter((f) => f.source_found && f.destination_found).length, g.length),
        stage("linked", "linked (a predicted flow between them, any location)", g.filter((f) => f.source_found && f.destination_found && f.linked).length, g.length),
        stage("located", "located (that flow is at the gold lines)", g.filter((f) => f.linked && f.located).length, g.length),
        stage("right_data", "right data (every gold category carried)", g.filter((f) => f.located && f.right_data).length, g.length),
        stage("full_match", "full match (strict scorer match)", g.filter((f) => f.matched).length, g.length),
      ],
      category_recall_all: mean(g.map((f) => f.category_share)),
      category_recall_located: mean(located.map((f) => f.category_share)),
      all_categories_present: g.filter((f) => f.located && f.right_data).length,
    },
    predicted: {
      total: p.length,
      stages: [
        stage("endpoints_in_gold", "endpoints in gold (a gold flow has this source and target)", p.filter((f) => f.endpoints_in_gold).length, p.length),
        stage("located_at_gold", "located at gold (that gold flow is at these lines)", p.filter((f) => f.endpoints_in_gold && f.located_at_gold).length, p.length),
        stage("right_data", "right data (carries every category of that gold flow)", p.filter((f) => f.located_at_gold && f.right_data).length, p.length),
        stage("full_match", "full match (strict scorer match)", p.filter((f) => f.matched).length, p.length),
      ],
      category_precision_all: mean(p.map((f) => f.category_precision)),
      category_precision_located: mean(pLocated.map((f) => f.category_precision)),
    },
  };
}
