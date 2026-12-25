import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";

/** Observed data categories on flows between two components (DATAP-856). */

describe("scan: flows between components carry data categories", () => {
  it("gives the SDK and the HTTP flows to third parties the categories of the data they send", async () => {
    const root = path.join(__dirname, "..", "..", "fixtures", "flow-data-categories");
    const result = await scan(root, createDefaultScanConfiguration({ enableAiInference: false }));
    const name = new Map(result.scanResult.components.map((c) => [c.id, c.name]));
    const categoriesTo = (target: string) =>
      result.scanResult.dataFlows.find((f) => name.get(f.targetComponentId) === target)?.dataCategories;

    expect(categoriesTo("Stripe")).toEqual(["pd:EmailAddress", "pd:PhysicalAddress", "pd:TelephoneNumber", "pd:Transaction"]);
    expect(categoriesTo("Sendgrid")).toEqual(["dpx:FirstName", "pd:EmailAddress"]);
  });
});
