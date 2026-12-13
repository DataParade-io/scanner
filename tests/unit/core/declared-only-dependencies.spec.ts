import path from "path";

import {
  createDefaultScanConfiguration,
  scan,
} from "../../../src/core/pipeline/orchestrator";
import { buildDiagramGraphFromScanResult, DECLARED_ONLY_DESCRIPTION } from "../../../src/core/pipeline/graph-mapping";
import { detectedComponentSchema } from "../../../src/core/schema/scan-result.schema";

const fixture = path.join(__dirname, "..", "..", "fixtures", "declared-only-dependencies");

describe("declared-only dependencies", () => {
  it("reports a dependency that only a manifest names as a component marked declaredOnly, with no data flow", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    const byService = new Map(
      scanResult.components
        .filter((c) => c.type === "third_party")
        .map((c) => [String(c.properties.serviceName), c] as const),
    );

    for (const name of ["stripe", "sentry"]) {
      const component = byService.get(name);
      expect(component).toBeDefined();
      expect(component!.declaredOnly).toBe(true);
      expect(component!.sourceLocations.map((l) => l.filePath)).toEqual(["package.json"]);
      const touching = scanResult.dataFlows.filter(
        (flow) => flow.sourceComponentId === component!.id || flow.targetComponentId === component!.id,
      );
      expect(touching).toEqual([]);
    }
  });

  it("does not mark a dependency that code calls, and keeps its data flow", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    const openai = scanResult.components.find((c) => c.type === "third_party" && c.properties.serviceName === "openai");
    expect(openai).toBeDefined();
    expect(openai!.declaredOnly).toBeUndefined();
    expect(openai!.sourceLocations.map((l) => l.filePath)).toContain("src/ask.ts");
    expect(scanResult.dataFlows.some((flow) => flow.targetComponentId === openai!.id)).toBe(true);
  });

  it("is an optional field of the scan result schema", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    for (const component of scanResult.components) {
      expect(detectedComponentSchema.safeParse(component).success).toBe(true);
    }
    expect(scanResult.components.some((c) => c.declaredOnly === true)).toBe(true);
    expect(scanResult.components.filter((c) => c.declaredOnly !== true).every((c) => !("declaredOnly" in c))).toBe(true);
  });

  it("draws a declared-only component as a node with no edge, marked declared, not called", async () => {
    const { scanResult } = await scan(fixture, createDefaultScanConfiguration({ enableAiInference: false }));
    const graph = buildDiagramGraphFromScanResult(scanResult);
    const stripe = scanResult.components.find((c) => c.properties.serviceName === "stripe")!;
    const node = graph.nodes.find((n) => n.id === stripe.id)!;
    expect((node.data as Record<string, unknown>).declaredOnly).toBe(true);
    expect(node.data.description).toBe(DECLARED_ONLY_DESCRIPTION);
    expect(graph.edges.filter((e) => e.source === stripe.id || e.target === stripe.id)).toEqual([]);

    const openai = scanResult.components.find((c) => c.properties.serviceName === "openai")!;
    const called = graph.nodes.find((n) => n.id === openai.id)!;
    expect("declaredOnly" in called.data).toBe(false);
    expect(called.data.description).not.toBe(DECLARED_ONLY_DESCRIPTION);
  });
});
