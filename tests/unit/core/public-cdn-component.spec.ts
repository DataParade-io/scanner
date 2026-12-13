import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { buildDiagramGraphFromScanResult } from "../../../src/core/pipeline/graph-mapping";
import { detectedComponentSchema } from "../../../src/core/schema/scan-result.schema";

const fixture = path.join(__dirname, "..", "..", "fixtures", "public-cdn");

describe("public CDN components", () => {
  it("marks a vendor that a page loads from a public CDN with cdn: true and gives its flow the IP address", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    const thirdParties = new Map(scanResult.components.filter((c) => c.type === "third_party").map((c) => [String(c.properties.serviceName), c] as const));

    for (const name of ["jsdelivr", "google_fonts"]) {
      const component = thirdParties.get(name);
      expect(component).toBeDefined();
      expect(component!.cdn).toBe(true);
      expect(component!.declaredOnly).toBeUndefined();
      expect("cdn" in component!.properties).toBe(false);
      const flows = scanResult.dataFlows.filter((flow) => flow.targetComponentId === component!.id);
      expect(flows.length).toBeGreaterThan(0);
      expect(flows.every((flow) => flow.dataCategories?.includes("pd:IPAddress"))).toBe(true);
      expect(component!.properties.data_categories_received).toEqual(expect.arrayContaining(["pd:IPAddress"]));
    }
  });

  it("leaves the field off a vendor that code calls, and does not report a package registry", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    const stripe = scanResult.components.find((c) => c.type === "third_party" && c.properties.serviceName === "stripe");
    expect(stripe).toBeDefined();
    expect("cdn" in stripe!).toBe(false);
    expect(scanResult.components.some((c) => c.type === "third_party" && /npm/i.test(String(c.properties.serviceName)))).toBe(false);
  });

  it("is an optional field of the scan result schema and a flag on the node of the diagram graph", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    for (const component of scanResult.components) expect(detectedComponentSchema.safeParse(component).success).toBe(true);
    expect(scanResult.components.filter((c) => c.cdn !== true).every((c) => !("cdn" in c))).toBe(true);
    const graph = buildDiagramGraphFromScanResult(scanResult);
    const jsdelivr = scanResult.components.find((c) => c.properties.serviceName === "jsdelivr")!;
    expect((graph.nodes.find((n) => n.id === jsdelivr.id)!.data as Record<string, unknown>).cdn).toBe(true);
    const stripe = scanResult.components.find((c) => c.properties.serviceName === "stripe")!;
    expect("cdn" in (graph.nodes.find((n) => n.id === stripe.id)!.data as Record<string, unknown>)).toBe(false);
  });
});
