import fs from "fs";
import path from "path";

import {
  linddunPass,
  loadLinddunRules,
  type LinddunElement,
  type LinddunGraphInput,
} from "../../../src/threats/linddun";

/** LINDDUN applicability per DFD element (DATAP-575), on a synthetic graph. */

const FIXTURE = path.join(__dirname, "..", "..", "fixtures", "linddun-synthetic", "graph.json");

function fixture(): Required<LinddunGraphInput> {
  return JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as Required<LinddunGraphInput>;
}

function byId(elements: LinddunElement[], id: string): LinddunElement | undefined {
  return elements.find((e) => e.elementId === id);
}

const threats = (element: LinddunElement | undefined) => element?.threats.map((t) => t.category) ?? [];
const gaps = (element: LinddunElement | undefined) => element?.interviewGaps.map((g) => g.category) ?? [];

describe("LINDDUN rules", () => {
  it("loads the pack: seven categories, four tagged from code, three handed to the interview", () => {
    const rules = loadLinddunRules();
    expect(rules.framework).toBe("linddun");
    expect(rules.version).toBe(1);
    expect(rules.categories.map((c) => c.id)).toEqual(["L", "I", "Nr", "D", "DD", "U", "Nc"]);
    expect(rules.scannerTagged).toEqual(["L", "I", "D", "DD"]);
    expect(rules.interviewOnly).toEqual(["Nr", "U", "Nc"]);
    expect(rules.partial).toEqual(["D"]);
  });

  it("every rule id starts with linddun/v<version>/", () => {
    const rules = loadLinddunRules();
    for (const rule of rules.pack.rules) expect(rule.id.startsWith(`linddun/v${rules.version}/`)).toBe(true);
  });
});

describe("LINDDUN pass on the synthetic graph", () => {
  const graph = fixture();
  const elements = linddunPass(graph);

  it("tags Identifying on a flow with a direct identifier, with status unknown, source scan and evidence", () => {
    const signup = byId(elements, "flow-signup")!;
    expect(signup.elementKind).toBe("dataFlow");
    expect(signup.frameworkElementKind).toBe("data_flow");
    const identifying = signup.threats.find((t) => t.category === "I")!;
    expect(identifying).toMatchObject({ framework: "linddun", category: "I", status: "unknown", source: "scan" });
    expect(identifying.evidence).toEqual([
      { control: "dpx:FirstName", filePath: "src/routes/signup.ts", line: 14 },
      { control: "pd:EmailAddress", filePath: "src/routes/signup.ts", line: 14 },
    ]);
    expect(identifying.ruleId.startsWith("linddun/v1/identifying/")).toBe(true);
    expect(identifying.producedByRules).toContain(identifying.ruleId);
    expect(identifying.statusRuleId).toBeUndefined();
  });

  it("does not tag Identifying for categories DPV does not file as identifying", () => {
    expect(threats(byId(elements, "flow-page-view"))).not.toContain("I");
    expect(threats(byId(elements, "flow-profile"))).not.toContain("I");
  });

  it("tags Linking when one join key reaches two stores or third parties, on the flows and on the targets", () => {
    for (const id of ["flow-save-order", "flow-welcome-mail", "orders-db", "mailer"]) {
      expect(threats(byId(elements, id))).toContain("L");
    }
    const onStore = byId(elements, "orders-db")!.threats.find((t) => t.category === "L")!;
    expect(onStore.evidence.map((e) => e.control)).toEqual(["pd:EmailAddress", "pd:EmailAddress"]);
    expect(onStore.evidence.map((e) => e.line)).toEqual([31, 58]);
    expect(threats(byId(elements, "flow-signup"))).not.toContain("L");
    expect(threats(byId(elements, "api"))).not.toContain("L");
  });

  it("does not tag Linking when the key reaches only one target", () => {
    const oneTarget = linddunPass({ ...graph, dataFlows: graph.dataFlows.filter((f) => f.id !== "flow-welcome-mail") });
    expect(threats(byId(oneTarget, "flow-save-order"))).not.toContain("L");
    expect(threats(byId(oneTarget, "orders-db"))).not.toContain("L");
  });

  it("tags Data disclosure on personal data sent to a third party", () => {
    expect(threats(byId(elements, "flow-welcome-mail"))).toContain("DD");
    expect(threats(byId(elements, "flow-page-view"))).toContain("DD");
    expect(threats(byId(elements, "flow-save-order"))).not.toContain("DD");
    expect(threats(byId(elements, "flow-signup"))).not.toContain("DD");
  });

  it("tags Data disclosure on personal data that crosses into a browser boundary, only when boundaries are given", () => {
    expect(threats(byId(elements, "flow-profile"))).toEqual(["DD"]);
    const withoutBoundaries = linddunPass({ components: graph.components, dataFlows: graph.dataFlows });
    expect(threats(byId(withoutBoundaries, "flow-profile"))).toEqual([]);
    expect(threats(byId(withoutBoundaries, "flow-welcome-mail"))).toContain("DD");
  });

  it("tags Detecting (partial) only from a device signal sent to a third party", () => {
    expect(threats(byId(elements, "flow-page-view"))).toEqual(["D", "DD"]);
    expect(threats(byId(elements, "flow-welcome-mail"))).not.toContain("D");
    const internal = linddunPass({
      components: graph.components,
      dataFlows: [{ ...graph.dataFlows.find((f) => f.id === "flow-page-view")!, targetComponentId: "api" }],
    });
    expect(threats(byId(internal, "flow-page-view"))).not.toContain("D");
  });

  it("never tags Unawareness, Non-compliance or Non-repudiation; they are interview gaps", () => {
    for (const element of elements) {
      for (const t of element.threats) expect(["U", "Nc", "Nr"]).not.toContain(t.category);
    }
    expect(gaps(byId(elements, "flow-signup"))).toEqual(["Nc"]);
    expect(gaps(byId(elements, "customer"))).toEqual(["U"]);
    expect(gaps(byId(elements, "mailer"))).toEqual(["U"]);
    expect(gaps(byId(elements, "api"))).toEqual(["Nr"]);
    expect(gaps(byId(elements, "orders-db"))).toEqual(["Nr"]);
    const gap = byId(elements, "flow-welcome-mail")!.interviewGaps[0]!;
    expect(gap).toMatchObject({ framework: "linddun", category: "Nc", status: "unknown", source: "scan" });
    expect(gap.question).toContain("API -> Mailer");
    expect(gap.producedByRules).toEqual([gap.ruleId]);
  });

  it("returns nothing for flows without personal data, self flows and structural flows, or for their ends alone", () => {
    for (const id of ["flow-audit", "flow-health", "flow-self", "flow-depends", "worker", "audit-db"]) {
      expect(byId(elements, id)).toBeUndefined();
    }
  });

  it("orders elements (components, then flows, by id) and categories in LINDDUN order", () => {
    expect(elements.map((e) => e.elementId)).toEqual([
      "analytics",
      "api",
      "customer",
      "mailer",
      "orders-db",
      "web",
      "flow-page-view",
      "flow-profile",
      "flow-save-order",
      "flow-signup",
      "flow-welcome-mail",
    ]);
    expect(threats(byId(elements, "flow-welcome-mail"))).toEqual(["L", "I", "DD"]);
  });

  it("is deterministic: the same result for the input in another order", () => {
    const reversed = linddunPass({
      components: [...graph.components].reverse(),
      dataFlows: [...graph.dataFlows].reverse(),
      boundaries: graph.boundaries,
    });
    expect(reversed).toEqual(elements);
  });

  it("ignores data categories that are not DPV concepts", () => {
    const result = linddunPass({
      components: graph.components,
      dataFlows: [{ id: "f", sourceComponentId: "api", targetComponentId: "mailer", dataCategories: ["email"] }],
    });
    expect(result).toEqual([]);
  });

  it("caps evidence at six lines", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ filePath: "src/x.ts", startLine: i + 1, endLine: i + 1 }));
    const result = linddunPass({
      components: graph.components,
      dataFlows: [{ id: "f", sourceComponentId: "api", targetComponentId: "mailer", dataCategories: ["pd:EmailAddress"], sourceLocations: many }],
    });
    expect(byId(result, "f")!.threats.every((t) => t.evidence.length === 6)).toBe(true);
  });
});
