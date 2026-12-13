import type { DetectedComponent } from "../core/types/component";
import type { DetectedDataFlow } from "../core/types/data-flow";
import { isConcreteServiceSectionId } from "../core/sectioning/section-runtime";
import { findApplicationHubForFlows } from "./application-hub";

/**
 * Third parties that only a dependency manifest names (`package.json`, `requirements.txt`, a
 * Gemfile ...): the project declares the package and nothing calls it. The classifier sets
 * `declaredOnly` on such a component. It gets no data flow, because no data is known to move.
 */
export function isManifestOnlyThirdPartyComponent(
  component: DetectedComponent,
): boolean {
  return component.type === "third_party" && component.declaredOnly === true;
}

function nextFlowId(flows: DetectedDataFlow[], offset: number): string {
  let maxFlowNum = flows.reduce((max, f) => {
    const m = /^flow_(\d+)$/.exec(f.id);
    return m ? Math.max(max, Number.parseInt(m[1], 10)) : max;
  }, 0);
  return `flow_${maxFlowNum + offset}`;
}

function appendHubToThirdPartyFlows(
  components: DetectedComponent[],
  flows: DetectedDataFlow[],
  thirdParties: DetectedComponent[],
  enrichmentNotes: string,
  description: string,
  confidence: number,
): DetectedDataFlow[] {
  if (thirdParties.length === 0) return flows;

  const existingKeys = new Set(
    flows.map((f) => `${f.sourceComponentId}\t${f.targetComponentId}\t${f.type}`),
  );

  const synthetic: DetectedDataFlow[] = [];
  const sortedThirdParties = [...thirdParties].sort((a, b) =>
    a.id.localeCompare(b.id),
  );

  for (const thirdParty of sortedThirdParties) {
    const sectionId = String(thirdParty.properties?.section_id ?? "").trim();
    const hub = findApplicationHubForFlows(components, sectionId || undefined);
    if (!hub || hub.id === thirdParty.id) continue;

    const key = `${hub.id}\t${thirdParty.id}\tapi_call`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);

    synthetic.push({
      id: nextFlowId(flows, synthetic.length + 1),
      sourceComponentId: hub.id,
      targetComponentId: thirdParty.id,
      type: "api_call",
      confidence,
      description,
      enrichmentNotes,
      relationship: "depends_on",
    });
  }

  return synthetic.length > 0 ? [...flows, ...synthetic] : flows;
}

/**
 * Connects section hubs to third parties that have no in-section inbound edge.
 * Covers AI-enriched / non-manifest vendors so occupied sections are never
 * left with floating third parties.
 */
export function ensureHubToOrphanThirdPartyFlows(
  components: DetectedComponent[],
  flows: DetectedDataFlow[],
): DetectedDataFlow[] {
  const componentById = new Map(components.map((c) => [c.id, c]));
  const hasInSectionInbound = new Set<string>();

  for (const flow of flows) {
    const source = componentById.get(flow.sourceComponentId);
    const target = componentById.get(flow.targetComponentId);
    if (!source || !target || target.type !== "third_party") continue;
    const sourceSection = String(source.properties?.section_id ?? "").trim();
    const targetSection = String(target.properties?.section_id ?? "").trim();
    if (!sourceSection || sourceSection !== targetSection) continue;
    hasInSectionInbound.add(target.id);
  }

  const orphans = components.filter((c) => {
    if (c.type !== "third_party") return false;
    // A declared dependency is drawn unconnected: no call was found, so no flow is made.
    if (c.declaredOnly === true) return false;
    if (hasInSectionInbound.has(c.id)) return false;
    const sid = String(c.properties?.section_id ?? "").trim();
    return isConcreteServiceSectionId(sid);
  });

  return appendHubToThirdPartyFlows(
    components,
    flows,
    orphans,
    "section_hub_orphan_third_party",
    "Section hub to orphan third party",
    0.6,
  );
}
