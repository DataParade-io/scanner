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
const asked = (element: LinddunElement | undefined) => element?.threats.filter((t) => t.interviewQuestion).map((t) => t.category) ?? [];
const categories = (flowKey: string, ...concepts: string[]) =>
  concepts.map((propertyValue) => ({ propertyPath: `dataFlow[${flowKey}].dataCategories`, propertyValue }));
const boundary = (id: string, kind: string) => ({ propertyPath: `boundary[${id}].kind`, propertyValue: kind });
const WELCOME = "flow_5e1c0de0a1b2";
const MAILER = "cmp_3a11e7000c0d";

describe("LINDDUN rules", () => {
  it("loads the pack: the ontology's seven category codes, four tagged from code, three asked in the interview", () => {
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
  const { elements, diagramThreats } = linddunPass(graph);

  it("tags Identifying on a flow with a direct identifier, in the ontology LinddunThreat shape", () => {
    const signup = byId(elements, "flow-signup")!;
    expect(signup.elementKind).toBe("dataFlow");
    expect(signup.frameworkElementKind).toBe("data_flow");
    expect(signup.linddunCategories).toEqual(["I", "Dd"]);
    const identifying = signup.threats[0]!;
    expect(identifying).toMatchObject({
      framework: "linddun",
      category: "I",
      status: "unknown",
      triageStatus: "proposed",
      source: "derived",
    });
    expect(identifying.interviewQuestion).toBeUndefined();
    expect(identifying.propertyEvidence).toEqual(categories("flow-signup", "dpx:FirstName", "pd:EmailAddress"));
    expect(identifying.ruleId.startsWith("linddun/v1/identifying/")).toBe(true);
    expect(identifying.producedByRules).toContain(identifying.ruleId);
  });

  it("gives every derived threat its rules and property evidence, as the ontology requires", () => {
    for (const t of [...elements.flatMap((e) => e.threats), ...diagramThreats]) {
      expect(t.producedByRules.length).toBeGreaterThan(0);
      expect(t.propertyEvidence.length).toBeGreaterThan(0);
    }
  });

  it("names elements in property paths by their stable key, and by id when they have none", () => {
    const welcome = byId(elements, "flow-welcome-mail")!;
    expect(welcome.elementKey).toBe(WELCOME);
    expect(byId(elements, "mailer")!.elementKey).toBe(MAILER);
    expect(byId(elements, "flow-signup")!.elementKey).toBe("flow-signup");
    const paths = welcome.threats.flatMap((t) => t.propertyEvidence.map((e) => e.propertyPath));
    expect(paths).toContain(`dataFlow[${WELCOME}].dataCategories`);
    expect(paths).toContain(`component[${MAILER}].type`);
    expect(paths.some((p) => p.includes("flow-welcome-mail") || p.includes("[mailer]"))).toBe(false);
  });

  it("does not tag Identifying for a device signal alone, or for categories DPV does not file as identifying", () => {
    expect(threats(byId(elements, "flow-page-view"))).not.toContain("I");
    expect(threats(byId(elements, "flow-login-log"))).not.toContain("I");
    expect(threats(byId(elements, "flow-profile"))).not.toContain("I");
  });

  it("tags Identifying for a device signal combined with other personal data, citing both", () => {
    const identifying = byId(elements, "flow-checkout")!.threats.find((t) => t.category === "I")!;
    expect(identifying.ruleId).toBe("linddun/v1/identifying/device-combined");
    expect(identifying.propertyEvidence).toEqual(categories("flow-checkout", "pd:IPAddress", "pd:PhysicalAddress"));
  });

  it("tags Linking when one join key reaches two stores or third parties, on the flows and on the targets", () => {
    for (const id of ["flow-save-order", "flow-welcome-mail", "orders-db", "mailer"]) {
      expect(threats(byId(elements, id))).toContain("L");
    }
    const onStore = byId(elements, "orders-db")!.threats.find((t) => t.category === "L")!;
    expect(onStore.propertyEvidence).toEqual([
      ...categories("flow-save-order", "pd:EmailAddress"),
      ...categories(WELCOME, "pd:EmailAddress"),
      ...categories("flow-login-log", "pd:IPAddress"),
      ...categories("flow-page-view", "pd:IPAddress"),
    ]);
    expect(threats(byId(elements, "flow-signup"))).not.toContain("L");
    expect(threats(byId(elements, "api"))).not.toContain("L");
  });

  it("treats IP addresses and device ids as join keys", () => {
    for (const id of ["flow-page-view", "flow-login-log", "analytics"]) {
      expect(byId(elements, id)!.threats.find((t) => t.category === "L")!.ruleId).toBe("linddun/v1/linking/device-key");
    }
  });

  it("treats names as join keys as well as direct identifiers", () => {
    const result = linddunPass({
      components: graph.components,
      dataFlows: [
        { id: "f-a", sourceComponentId: "api", targetComponentId: "orders-db", dataCategories: ["dpx:FirstName"] },
        { id: "f-b", sourceComponentId: "api", targetComponentId: "mailer", dataCategories: ["dpx:FirstName"] },
      ],
    }).elements;
    expect(byId(result, "f-a")!.linddunCategories).toEqual(["L", "I"]);
    expect(byId(result, "f-a")!.threats[0]!.ruleId).toBe("linddun/v1/linking/join-key");
  });

  it("does not tag Linking when the key reaches only one target", () => {
    const oneTarget = linddunPass({ ...graph, dataFlows: graph.dataFlows.filter((f) => f.id !== "flow-welcome-mail") }).elements;
    expect(threats(byId(oneTarget, "flow-save-order"))).not.toContain("L");
    const loginOnly = linddunPass({ ...graph, dataFlows: graph.dataFlows.filter((f) => f.id !== "flow-page-view") }).elements;
    expect(threats(byId(loginOnly, "flow-login-log"))).not.toContain("L");
  });

  it("tags Data disclosure on personal data sent to a third party, citing the target type before the boundaries", () => {
    const disclosure = byId(elements, "flow-welcome-mail")!.threats.find((t) => t.category === "Dd")!;
    expect(disclosure.propertyEvidence).toEqual([
      { propertyPath: `component[${MAILER}].type`, propertyValue: "third_party" },
      boundary("service:api", "service"),
      boundary("system", "system"),
      boundary("third_party:mailer", "third_party"),
      ...categories(WELCOME, "dpx:FirstName", "pd:EmailAddress"),
    ]);
    expect(threats(byId(elements, "flow-page-view"))).toContain("Dd");
  });

  it("tags Data disclosure on every trust-boundary crossing, internal ones included, citing each crossed boundary", () => {
    const profile = byId(elements, "flow-profile")!;
    expect(profile.linddunCategories).toEqual(["Dd"]);
    expect(profile.threats[0]!.propertyEvidence).toEqual([
      boundary("service:api", "service"),
      boundary("browser:web", "browser"),
      ...categories("flow-profile", "pd:BirthDate"),
    ]);
    const saveOrder = byId(elements, "flow-save-order")!.threats.find((t) => t.category === "Dd")!;
    expect(saveOrder.propertyEvidence.slice(0, 2)).toEqual([boundary("service:api", "service"), boundary("data_store:orders-db", "data_store")]);
    expect(threats(byId(elements, "flow-signup"))).toContain("Dd");
  });

  it("does not tag Data disclosure without a boundary crossing or a third party, nor on data at rest", () => {
    const withoutBoundaries = linddunPass({ components: graph.components, dataFlows: graph.dataFlows }).elements;
    expect(byId(withoutBoundaries, "flow-profile")).toBeUndefined();
    expect(threats(byId(withoutBoundaries, "flow-save-order"))).not.toContain("Dd");
    expect(threats(byId(withoutBoundaries, "flow-welcome-mail"))).toContain("Dd");
    const sameBoundary = linddunPass({
      ...graph,
      dataFlows: [{ id: "f", sourceComponentId: "api", targetComponentId: "worker", dataCategories: ["pd:BirthDate"] }],
    }).elements;
    expect(byId(sameBoundary, "f")).toBeUndefined();
    for (const element of elements) {
      if (element.elementKind === "component") expect(element.linddunCategories).not.toContain("Dd");
    }
  });

  it("tags Detecting (partial) only from a device signal sent to a third party", () => {
    expect(threats(byId(elements, "flow-page-view"))).toEqual(["L", "D", "Dd"]);
    expect(threats(byId(elements, "flow-welcome-mail"))).not.toContain("D");
    expect(threats(byId(elements, "flow-checkout"))).not.toContain("D");
  });

  it("records Unawareness and Non-repudiation as unknown threats with the interview question, never in linddunCategories", () => {
    for (const element of elements) {
      for (const c of element.linddunCategories) expect(["U", "Nc", "Nr"]).not.toContain(c);
      for (const t of element.threats) expect(t.interviewQuestion !== undefined).toBe(["U", "Nc", "Nr"].includes(t.category));
    }
    expect(asked(byId(elements, "customer"))).toEqual(["U"]);
    expect(asked(byId(elements, "mailer"))).toEqual(["U"]);
    expect(asked(byId(elements, "api"))).toEqual(["Nr"]);
    expect(asked(byId(elements, "orders-db"))).toEqual(["Nr"]);
    expect(asked(byId(elements, "flow-signup"))).toEqual([]);
    expect(byId(elements, "customer")!.linddunCategories).toEqual([]);
    expect(byId(elements, "mailer")!.threats.map((t) => t.category)).toEqual(["L", "U"]);
    const unaware = byId(elements, "mailer")!.threats.find((t) => t.category === "U")!;
    expect(unaware).toMatchObject({ framework: "linddun", category: "U", status: "unknown", triageStatus: "proposed", source: "derived" });
    expect(unaware.interviewQuestion).toContain("Mailer");
    expect(unaware.producedByRules).toEqual([unaware.ruleId]);
    expect(unaware.propertyEvidence).toEqual(categories(WELCOME, "dpx:FirstName", "pd:EmailAddress"));
  });

  it("records Non-compliance once, for the whole diagram", () => {
    expect(diagramThreats.map((t) => t.category)).toEqual(["Nc"]);
    expect(diagramThreats[0]).toMatchObject({ status: "unknown", triageStatus: "proposed", source: "derived", ruleId: "linddun/v1/gap/non-compliance" });
    expect(diagramThreats[0]!.interviewQuestion).toContain("legal basis");
    expect(diagramThreats[0]!.propertyEvidence.length).toBe(6);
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
      "flow-checkout",
      "flow-login-log",
      "flow-page-view",
      "flow-profile",
      "flow-save-order",
      "flow-signup",
      "flow-welcome-mail",
    ]);
    expect(byId(elements, "flow-welcome-mail")!.linddunCategories).toEqual(["L", "I", "Dd"]);
    expect(byId(elements, "orders-db")!.threats.map((t) => t.category)).toEqual(["L", "Nr"]);
  });

  it("is deterministic: the same result for the input in another order", () => {
    const reversed = linddunPass({
      components: [...graph.components].reverse(),
      dataFlows: [...graph.dataFlows].reverse(),
      boundaries: graph.boundaries,
    });
    expect(reversed).toEqual({ elements, diagramThreats });
  });

  it("returns nothing, not even the diagram threat, without DPV personal data", () => {
    const result = linddunPass({
      components: graph.components,
      dataFlows: [{ id: "f", sourceComponentId: "api", targetComponentId: "mailer", dataCategories: ["email"] }],
    });
    expect(result).toEqual({ elements: [], diagramThreats: [] });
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
