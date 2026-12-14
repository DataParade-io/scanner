import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";

/**
 * Components round 9: knex.default(...) creates the Knex database.
 */
describe("Knex through the ES module interop (components round 9)", () => {
  it("knex.default(config) is where the Knex database is created", async () => {
    const config = createDefaultScanConfiguration({ enableAiInference: false });
    const { scanResult } = await scan(path.join(__dirname, "..", "..", "fixtures", "instances", "knex-interop"), config);
    const knex = scanResult.components.find((c) => c.type === "asset" && c.subType === "database");
    expect(knex?.sourceLocations.map((l) => `${path.basename(l.filePath)}:${l.startLine}`)).toContain("database.js:7");
  });
});
