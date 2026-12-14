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
const categories = (flowId: string, ...concepts: string[]) =>
  concepts.map((propertyValue) => ({ propertyPath: `dataFlow[${flowId}].dataCategories`, propertyValue }));

describe("LINDDUN rules", () => {
  it("loads the pack: the ontology's seven category codes, four tagged from code, three handed to the interview", () => {
    const rules = loadLinddunRules();
    expect(rules.framework).toBe("linddun");
    expect(rules.version).toBe(1);
    expect(rules.categories.map((c) => c.id)).toEqual(["L", "I", "Nr", "D", "Dd", "U", "Nc"]);
    expect(rules.scannerTagged).toEqual(["L", "I", "D", "Dd"]);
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
  const { elements, diagramInterviewGaps } = linddunPass(graph);

  it("tags Identifying on a flow with a direct identifier, in the ontology LinddunThreat shape", () => {
    const signup = byId(elements, "flow-signup")!;
    expect(signup.elementKind).toBe("dataFlow");
    expect(signup.frameworkElementKind).toBe("data_flow");
    expect(signup.linddunCategories).toEqual(["I"]);
    const identifying = signup.threats[0]!;
    expect(identifying).toMatchObject({
      framework: "linddun",
      category: "I",
      status: "unknown",
      triageStatus: "proposed",
      source: "derived",
    });
    expect(identifying.propertyEvidence).toEqual(categories("flow-signup", "dpx:FirstName", "pd:EmailAddress"));
    expect(identifying.ruleId.startsWith("linddun/v1/identifying/")).toBe(true);
    expect(identifying.producedByRules).toContain(identifying.ruleId);
  });

  it("gives every derived threat its rules and property evidence, as the ontology requires", () => {
    for (const element of elements) {
      for (const t of element.threats) {
        expect(t.producedByRules.length).toBeGreaterThan(0);
        expect(t.propertyEvidence.length).toBeGreaterThan(0);
      }
    }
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
    expect(onStore.propertyEvidence).toEqual([
      ...categories("flow-save-order", "pd:EmailAddress"),
      ...categories("flow-welcome-mail", "pd:EmailAddress"),
    ]);
    expect(threats(byId(elements, "flow-signup"))).not.toContain("L");
    expect(threats(byId(elements, "api"))).not.toContain("L");
  });

  it("does not tag Linking when the key reaches only one target", () => {
    const oneTarget = linddunPass({ ...graph, dataFlows: graph.dataFlows.filter((f) => f.id !== "flow-welcome-mail") }).elements;
    expect(threats(byId(oneTarget, "flow-save-order"))).not.toContain("L");
    expect(threats(byId(oneTarget, "orders-db"))).not.toContain("L");
  });

  it("tags Data disclosure on personal data sent to a third party, citing the target type", () => {
    const disclosure = byId(elements, "flow-welcome-mail")!.threats.find((t) => t.category === "Dd")!;
    expect(disclosure.propertyEvidence).toEqual([
      ...categories("flow-welcome-mail", "dpx:FirstName", "pd:EmailAddress"),
      { propertyPath: "component[mailer].type", propertyValue: "third_party" },
    ]);
    expect(threats(byId(elements, "flow-page-view"))).toContain("Dd");
    expect(threats(byId(elements, "flow-save-order"))).not.toContain("Dd");
    expect(threats(byId(elements, "flow-signup"))).not.toContain("Dd");
  });

  it("tags Data disclosure on personal data that crosses into a browser boundary, only when boundaries are given", () => {
    const profile = byId(elements, "flow-profile")!;
    expect(profile.linddunCategories).toEqual(["Dd"]);
    expect(profile.threats[0]!.propertyEvidence).toEqual([
      ...categories("flow-profile", "pd:BirthDate"),
      { propertyPath: "boundary[browser:web].kind", propertyValue: "browser" },
    ]);
    const withoutBoundaries = linddunPass({ components: graph.components, dataFlows: graph.dataFlows }).elements;
    expect(byId(withoutBoundaries, "flow-profile")).toBeUndefined();
    expect(threats(byId(withoutBoundaries, "flow-welcome-mail"))).toContain("Dd");
  });

  it("tags Detecting (partial) only from a device signal sent to a third party", () => {
    expect(threats(byId(elements, "flow-page-view"))).toEqual(["D", "Dd"]);
    expect(threats(byId(elements, "flow-welcome-mail"))).not.toContain("D");
    const internal = linddunPass({
      components: graph.components,
      dataFlows: [{ ...graph.dataFlows.find((f) => f.id === "flow-page-view")!, targetComponentId: "api" }],
    }).elements;
    expect(threats(byId(internal, "flow-page-view"))).not.toContain("D");
  });

  it("never tags Unawareness, Non-compliance or Non-repudiation; they are interview gaps", () => {
    for (const element of elements) {
      for (const t of element.threats) expect(["U", "Nc", "Nr"]).not.toContain(t.category);
      for (const c of element.linddunCategories) expect(["U", "Nc", "Nr"]).not.toContain(c);
    }
    expect(gaps(byId(elements, "customer"))).toEqual(["U"]);
    expect(gaps(byId(elements, "mailer"))).toEqual(["U"]);
    expect(gaps(byId(elements, "api"))).toEqual(["Nr"]);
    expect(gaps(byId(elements, "orders-db"))).toEqual(["Nr"]);
    expect(gaps(byId(elements, "flow-signup"))).toEqual([]);
    const gap = byId(elements, "mailer")!.interviewGaps[0]!;
    expect(gap).toMatchObject({ framework: "linddun", category: "U", status: "unknown", source: "derived" });
    expect(gap.question).toContain("Mailer");
    expect(gap.producedByRules).toEqual([gap.ruleId]);
    expect(gap.propertyEvidence).toEqual(categories("flow-welcome-mail", "dpx:FirstName", "pd:EmailAddress"));
  });

  it("asks about Non-compliance once, for the whole diagram", () => {
    expect(diagramInterviewGaps.map((g) => g.category)).toEqual(["Nc"]);
    expect(diagramInterviewGaps[0]!.ruleId).toBe("linddun/v1/gap/non-compliance");
    expect(diagramInterviewGaps[0]!.propertyEvidence.length).toBe(6);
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
    expect(byId(elements, "flow-welcome-mail")!.linddunCategories).toEqual(["L", "I", "Dd"]);
  });

  it("is deterministic: the same result for the input in another order", () => {
    const reversed = linddunPass({
      components: [...graph.components].reverse(),
      dataFlows: [...graph.dataFlows].reverse(),
      boundaries: graph.boundaries,
    });
    expect(reversed).toEqual({ elements, diagramInterviewGaps });
  });

  it("returns nothing, not even the diagram gap, without DPV personal data", () => {
    const result = linddunPass({
      components: graph.components,
      dataFlows: [{ id: "f", sourceComponentId: "api", targetComponentId: "mailer", dataCategories: ["email"] }],
    });
    expect(result).toEqual({ elements: [], diagramInterviewGaps: [] });
  });

  it("caps property evidence at six", () => {
    const stores = Array.from({ length: 8 }, (_, i) => ({ id: `db-${i}`, name: `DB ${i}`, type: "asset", subType: "database" }));
    const result = linddunPass({
      components: [...graph.components, ...stores],
      dataFlows: stores.map((s) => ({ id: `f-${s.id}`, sourceComponentId: "api", targetComponentId: s.id, dataCategories: ["pd:EmailAddress"] })),
    }).elements;
    expect(byId(result, "db-0")!.threats.find((t) => t.category === "L")!.propertyEvidence).toHaveLength(6);
  });
});
