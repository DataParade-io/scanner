import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src";
import type { OrchestratorScanResult } from "../../../src";
import { collectRuleIds } from "../../../src/rules";

const fixture = (name: string) => path.resolve(__dirname, "../../fixtures", name);

async function scanFixture(name: string): Promise<OrchestratorScanResult> {
  return scan(fixture(name), createDefaultScanConfiguration({ enableAiInference: false }));
}

describe("rule provenance in a scan (DATAP-1009)", () => {
  let result: OrchestratorScanResult;
  beforeAll(async () => {
    result = await scanFixture("rule-provenance-basic");
  }, 60_000);

  const component = (subType: string, name?: RegExp) =>
    result.scanResult.components.find((c) => c.subType === subType && (!name || name.test(c.name)));

  it("names the rule behind a database, a route and a third party", () => {
    expect(component("database")?.producedByRules).toContain("db-clients/typescript-pg-creation");
    expect(component("api")?.producedByRules).toContain("routes/typescript-express-call");
    expect(component("payment_processor")?.producedByRules).toEqual(
      expect.arrayContaining(["external-apis/typescript-node-fetch-call"]),
    );
  });

  it("names the rules behind flow fields", () => {
    const flows = result.scanResult.dataFlows;
    const external = flows.find((f) => f.targetScope === "external")!;
    expect(external.producedByRules).toEqual(
      expect.arrayContaining(["external-apis/typescript-node-fetch-call", "flow-authentication/bearer", "flow-controls/tls"]),
    );
    expect(flows.find((f) => f.type === "database_query")?.producedByRules).toContain("flow-protocol/sql-engine");
  });

  it("names the rule behind data items and occurrences", () => {
    expect(result.dataItems.length).toBeGreaterThan(0);
    for (const item of result.dataItems) expect(item.producedByRules).toBeDefined();
    const email = result.dataItems.find((i) => i.id === "data_item:pd:EmailAddress")!;
    expect(email.producedByRules).toEqual(["pii-signals/email-address"]);
    expect(result.occurrences.every((o) => o.producedByRules?.length === 1)).toBe(true);
  });

  it("sorts ids and leaves the field off facts that no rule produced", () => {
    for (const c of result.scanResult.components) {
      if (c.producedByRules) expect(c.producedByRules).toEqual([...new Set(c.producedByRules)].sort());
    }
    const actor = result.scanResult.components.find((c) => c.type === "actor" && c.detectedFrom.length === 0);
    if (actor) expect("producedByRules" in actor).toBe(false);
  });

  it("lists each referenced rule once and every id resolves", () => {
    const { rules } = result.scanResult;
    expect(rules).toBeDefined();
    const listed = rules!.map((r) => r.id);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed).toEqual([...listed].sort());
    for (const rule of rules!) {
      expect(rule.reason.length).toBeGreaterThan(0);
      expect(rule.pack.length).toBeGreaterThan(0);
      expect(rule.packVersion).toMatch(/^v\d+$/);
      expect(rule.id.startsWith(`${rule.pack}/`)).toBe(true);
    }
    const used = new Set<string>();
    collectRuleIds(result.scanResult, used);
    collectRuleIds(result.occurrences, used);
    collectRuleIds(result.dataItems, used);
    expect(used.size).toBeGreaterThan(0);
    for (const id of used) expect(listed).toContain(id);
    expect(listed.filter((id) => !used.has(id))).toEqual([]);
  });

  it("names the rule behind a data action from a pattern rule", async () => {
    const actions = await scanFixture("data-actions-basic");
    const assignments = actions.scanResult.components.flatMap(
      (c) => (c.properties.dataActions as Array<{ producedByRules?: string[] }> | undefined) ?? [],
    );
    const fromRules = assignments.filter((a) => a.producedByRules);
    expect(fromRules.length).toBeGreaterThan(0);
    for (const a of fromRules) {
      for (const id of a.producedByRules!) {
        expect(actions.scanResult.rules!.map((r) => r.id)).toContain(id);
        expect(id.startsWith("data-action/")).toBe(true);
      }
    }
  }, 60_000);
});
