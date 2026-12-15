import assert from "node:assert";
import { join } from "node:path";

import { Given, Then, When } from "@cucumber/cucumber";

import { createDefaultScanConfiguration, scan } from "../../src/core/pipeline/orchestrator";
import type { OrchestratorScanResult } from "../../src/core/pipeline/orchestrator-result";

interface FlowCategoriesWorld {
  root?: string;
  result?: OrchestratorScanResult;
}

Given("the flow-data-categories fixture", function () {
  (this as FlowCategoriesWorld).root = join(__dirname, "..", "..", "tests", "fixtures", "flow-data-categories");
});

Given("the flow-payload-categories fixture", function () {
  (this as FlowCategoriesWorld).root = join(__dirname, "..", "..", "tests", "fixtures", "flow-payload-categories");
});

When("it is scanned without AI inference", async function () {
  const w = this as FlowCategoriesWorld;
  w.result = await scan(w.root!, createDefaultScanConfiguration({ enableAiInference: false }));
});

Then("the flow to {string} has the data categories {string}", function (target: string, expected: string) {
  const { scanResult } = (this as FlowCategoriesWorld).result!;
  const name = new Map(scanResult.components.map((c) => [c.id, c.name]));
  const flow = scanResult.dataFlows.find((f) => name.get(f.targetComponentId) === target);
  assert.ok(flow, `expected a flow to ${target}`);
  assert.deepStrictEqual(flow.dataCategories, expected.split(",").map((c) => c.trim()));
});

Then("the flow to {string} has no data categories", function (target: string) {
  const { scanResult } = (this as FlowCategoriesWorld).result!;
  const name = new Map(scanResult.components.map((c) => [c.id, c.name]));
  const flow = scanResult.dataFlows.find((f) => name.get(f.targetComponentId) === target);
  assert.ok(flow, `expected a flow to ${target}`);
  assert.deepStrictEqual(flow.dataCategories, []);
});
