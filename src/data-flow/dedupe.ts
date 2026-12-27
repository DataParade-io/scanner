import type { DetectedDataFlow } from "../core/types/data-flow";
import { ruleIdField } from "../rules/provenance";
import type { SourceLocation } from "../core/types/file";

/**
 * `targetScopeReason` of a flow that stands for one data-access call. Each call is its own flow,
 * anchored at the line of the call, so two calls to the same store stay two flows (owner
 * delegation, 2026-12-15). Only calls on the very same line are one flow.
 */
export const DATA_ACCESS_CALL_REASON = "data-access-call";

/**
 * `targetScopeReason` of a flow that stands for one call to an outside service. Like a data-access
 * call, each call is its own flow at the line of the call.
 */
export const THIRD_PARTY_CALL_REASON = "third-party-call";

/** `targetScopeReason` of a flow that stands for the personal data that one handler reads from a request. */
export const REQUEST_INPUT_REASON = "request-input";

const ONE_FLOW_PER_CALL: ReadonlySet<string | undefined> = new Set([DATA_ACCESS_CALL_REASON, THIRD_PARTY_CALL_REASON, REQUEST_INPUT_REASON]);

function makeKey(flow: DetectedDataFlow): string {
  if (ONE_FLOW_PER_CALL.has(flow.targetScopeReason) && flow.sourceLocation) {
    return [
      flow.sourceComponentId,
      flow.targetComponentId,
      flow.type,
      flow.sourceLocation.filePath,
      flow.sourceLocation.startLine,
    ].join("\t");
  }
  if (
    flow.sourceComponentId === flow.targetComponentId &&
    flow.sourceLocation
  ) {
    return [
      flow.sourceComponentId,
      flow.targetComponentId,
      flow.type,
      flow.sourceLocation.filePath,
      flow.sourceLocation.startLine,
    ].join("\t");
  }
  return `${flow.sourceComponentId}\t${flow.targetComponentId}\t${flow.type}`;
}

function locationsEqual(a: SourceLocation, b: SourceLocation): boolean {
  return (
    a.filePath === b.filePath &&
    a.startLine === b.startLine &&
    a.endLine === b.endLine
  );
}

function compareSourceLocations(a: SourceLocation, b: SourceLocation): number {
  const fileCmp = a.filePath.localeCompare(b.filePath);
  if (fileCmp !== 0) return fileCmp;
  if (a.startLine !== b.startLine) return a.startLine - b.startLine;
  if (a.endLine !== b.endLine) return a.endLine - b.endLine;
  return 0;
}

function collectUniqueSourceLocations(flows: DetectedDataFlow[]): SourceLocation[] {
  const all: SourceLocation[] = [];
  const seen = new Set<string>();

  const locKey = (loc: SourceLocation) =>
    `${loc.filePath}:${loc.startLine}:${loc.endLine}`;

  for (const flow of flows) {
    if (flow.sourceLocation) {
      const key = locKey(flow.sourceLocation);
      if (!seen.has(key)) {
        seen.add(key);
        all.push(flow.sourceLocation);
      }
    }

    if (flow.sourceLocations) {
      for (const loc of flow.sourceLocations) {
        const key = locKey(loc);
        if (!seen.has(key)) {
          seen.add(key);
          all.push(loc);
        }
      }
    }
  }

  return all;
}

/**
 * Deduplicate DetectedDataFlow[] by (sourceComponentId, targetComponentId, type).
 * Preserves the base flow's id and metadata, uses the highest confidence,
 * and unions all contributing source locations.
 */
export function dedupeDataFlows(flows: DetectedDataFlow[]): DetectedDataFlow[] {
  const groups = new Map<string, DetectedDataFlow[]>();

  for (const flow of flows) {
    const key = makeKey(flow);
    const existing = groups.get(key);
    if (existing) {
      existing.push(flow);
    } else {
      groups.set(key, [flow]);
    }
  }

  const result: DetectedDataFlow[] = [];

  const groupEntries = Array.from(groups.entries()).sort(([aKey], [bKey]) =>
    aKey.localeCompare(bKey),
  );

  for (const [, group] of groupEntries) {
    const maxConfidence = group.reduce(
      (max, flow) => (flow.confidence > max ? flow.confidence : max),
      group[0]?.confidence ?? 0,
    );

    const base = [...group].sort((a, b) => {
      // Deterministic base selection:
      // - highest confidence
      // - tie-break by stable id
      if (a.confidence !== b.confidence) return b.confidence - a.confidence;
      return a.id.localeCompare(b.id);
    })[0]!;

    const allLocations = collectUniqueSourceLocations(group).sort(
      compareSourceLocations,
    );
    const primary = allLocations[0];

    result.push({
      ...base,
      confidence: maxConfidence,
      sourceLocation: primary ?? base.sourceLocation,
      sourceLocations:
        allLocations.length > 0 ? allLocations : base.sourceLocations,
      ...ruleIdField(...group),
    });
  }

  return result.sort((a, b) => {
    const keyA = makeKey(a);
    const keyB = makeKey(b);
    const cmp = keyA.localeCompare(keyB);
    if (cmp !== 0) return cmp;
    return a.id.localeCompare(b.id);
  });
}

