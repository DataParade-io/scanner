import type { DetectedComponent } from "../../../src/core/types/component";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import {
  SECTIONS_USING_SHARED_VENDOR_PROPERTY,
  SHARED_VENDOR_SECTION_ID,
  mergeSharedVendorsAcrossSections,
} from "../../../src/classifier/merge-shared-vendors-across-sections";
import { assignStableEntityIds } from "../../../src/core/pipeline/stable-entity-ids";
import { stableComponentKey } from "../../../src/core/pipeline/stable-component-ids";

function component(
  id: string,
  name: string,
  type: DetectedComponent["type"],
  sectionId: string,
  filePath: string,
  extraProperties: Record<string, unknown> = {},
): DetectedComponent {
  return {
    id,
    name,
    type,
    subType: type === "third_party" ? "saas_service" : "application",
    confidence: 0.8,
    detectedFrom: [],
    sourceLocations: [{ filePath, startLine: 1, endLine: 1 }],
    properties: { section_id: sectionId, ...extraProperties },
  };
}

function flow(id: string, sourceComponentId: string, targetComponentId: string): DetectedDataFlow {
  return { id, sourceComponentId, targetComponentId, type: "api_call", confidence: 0.8 };
}

const backendApplication = component("cmp_1", "backend", "asset", "backend", "backend/package.json");
const frontendApplication = component("cmp_2", "frontend", "asset", "frontend", "frontend/package.json");
const backendSentry = component("cmp_3", "Sentry", "third_party", "backend", "backend/src/sentry.ts", {
  data_categories_received: ["email"],
  propertyEvidence: { sdk_available: [{ filePath: "backend/src/sentry.ts", startLine: 1, endLine: 1 }] },
});
const frontendSentry = component("cmp_4", "Sentry", "third_party", "frontend", "frontend/sentry.client.ts", {
  data_categories_received: ["ip_address"],
  propertyEvidence: { sdk_available: [{ filePath: "frontend/sentry.client.ts", startLine: 1, endLine: 1 }] },
});
const backendStripe = component("cmp_5", "Stripe", "third_party", "backend", "backend/src/billing.ts");

describe("DATAP-966: one node per vendor across sections", () => {
  const merged = mergeSharedVendorsAcrossSections(
    [backendApplication, frontendApplication, backendSentry, frontendSentry, backendStripe],
    [flow("flow_1", "cmp_1", "cmp_3"), flow("flow_2", "cmp_2", "cmp_4"), flow("flow_3", "cmp_1", "cmp_5")],
  );

  it("merges copies of a vendor in different sections into one node in the shared section", () => {
    const sentryNodes = merged.components.filter((candidate) => candidate.name === "Sentry");
    expect(sentryNodes).toHaveLength(1);
    expect(sentryNodes[0].properties.section_id).toBe(SHARED_VENDOR_SECTION_ID);
    expect(sentryNodes[0].properties[SECTIONS_USING_SHARED_VENDOR_PROPERTY]).toEqual(["backend", "frontend"]);
    expect(sentryNodes[0].sourceLocations.map((location) => location.filePath).sort()).toEqual([
      "backend/src/sentry.ts",
      "frontend/sentry.client.ts",
    ]);
    expect(sentryNodes[0].properties.data_categories_received).toEqual(["email", "ip_address"]);
    expect((sentryNodes[0].properties.propertyEvidence as Record<string, unknown[]>).sdk_available).toHaveLength(2);
  });

  it("keeps an edge from each section that used the vendor", () => {
    const sentryId = merged.components.find((candidate) => candidate.name === "Sentry")?.id;
    expect(
      merged.dataFlows.filter((candidate) => candidate.targetComponentId === sentryId).map((candidate) => candidate.sourceComponentId).sort(),
    ).toEqual(["cmp_1", "cmp_2"]);
  });

  it("leaves a vendor that only one section uses in that section", () => {
    const stripe = merged.components.find((candidate) => candidate.name === "Stripe");
    expect(stripe?.properties.section_id).toBe("backend");
    expect(stripe?.properties[SECTIONS_USING_SHARED_VENDOR_PROPERTY]).toBeUndefined();
  });

  it("keys a vendor by its name only, so its id does not move with sections or files", () => {
    expect(stableComponentKey(backendSentry)).toBe("vendor:third_party|sentry");
    expect(stableComponentKey(frontendSentry)).toBe("vendor:third_party|sentry");
    const withStableIds = assignStableEntityIds({
      components: merged.components,
      dataFlows: merged.dataFlows,
      filesScanned: 0,
      filesSkipped: 0,
      totalLines: 0,
      scanDurationMs: 0,
      warnings: [],
      errors: [],
    });
    const sentryId = withStableIds.components.find((candidate) => candidate.name === "Sentry")?.id;
    expect(sentryId).toMatch(/^cmp_[0-9a-f]{12}$/);
    expect(withStableIds.dataFlows.filter((candidate) => candidate.targetComponentId === sentryId)).toHaveLength(2);
  });
});

describe("declaredOnly across merged copies", () => {
  const declared = (id: string, sectionId: string): DetectedComponent => ({
    ...component(id, "Sentry", "third_party", sectionId, `${sectionId}/package.json`),
    declaredOnly: true,
  });
  const called = (id: string, sectionId: string) => component(id, "Sentry", "third_party", sectionId, `${sectionId}/src/sentry.ts`);

  it("stays declared only when every copy is", () => {
    const merged = mergeSharedVendorsAcrossSections([declared("cmp_1", "a"), declared("cmp_2", "b")], []);
    const [vendor] = merged.components;
    expect(merged.components).toHaveLength(1);
    expect(vendor.declaredOnly).toBe(true);
  });

  it("is dropped when one copy is called, whichever copy survives", () => {
    for (const copies of [
      [declared("cmp_1", "a"), called("cmp_2", "b")],
      [called("cmp_1", "a"), declared("cmp_2", "b")],
    ]) {
      const merged = mergeSharedVendorsAcrossSections(copies, []);
      expect(merged.components).toHaveLength(1);
      expect("declaredOnly" in merged.components[0]).toBe(false);
    }
  });
});

