import { parseStrideLabels, type PredictedStrideElement, scoreStrideLabels } from "./stride-labels";
import { precisionWithUnknown, predictedStrideElements } from "./stride-report";

function label(overrides: Record<string, unknown>) {
  return {
    id: "x",
    subject_key: "flow:asset:api->third_party:stripe",
    element_kind: "data_flow",
    element: "API to Stripe",
    category: "T",
    expected_status: "mitigated",
    control: "TLS (https endpoint)",
    evidence: [{ file_path: "src/pay.ts", line: 3 }],
    rationale: "Literal https base URL used by the call.",
    review_state: "proposed",
    proposed_by: "test",
    proposed_at: "2026-12-07",
    ...overrides,
  };
}

function file(labels: unknown[], extra: Record<string, unknown> = {}) {
  return parseStrideLabels({ version: "stride-labels/1", scope_note: "test", labels, ...extra }, "stride.yaml");
}

const flowKey = "flow:asset:api->third_party:stripe";

function element(key: string, kind: PredictedStrideElement["kind"], statuses: Record<string, "unknown" | "open" | "mitigated">) {
  return {
    key,
    kind,
    threats: Object.entries(statuses).map(([category, status]) => ({
      category,
      status,
      evidence: status === "unknown" ? [] : [{ file_path: "src/pay.ts", line: 3 }],
    })),
  };
}

describe("parseStrideLabels", () => {
  it("rejects unknown fields, duplicate pairs and kind/key mismatches", () => {
    expect(() => file([label({ extra: 1 })])).toThrow(/unknown field 'extra'/);
    expect(() => file([label({ id: "a" }), label({ id: "b" })])).toThrow(/a second label/);
    expect(() => file([label({ element_kind: "process" })])).toThrow(/data_flow label needs a flow: key/);
  });

  it("reads review provenance and rejects an unknown review method or one without a reviewer", () => {
    const provenance = {
      review_method: "blind_decision_labelling",
      adjudicated_in_run: "20261214T000000Z-stride-benchmark-00000000.json",
      reviewed_by: "test-model",
      reviewed_at: "2026-12-14",
      audit_seed: 7,
      review_note: "read in full",
    };
    expect(file([label(provenance)]).labels[0]).toMatchObject(provenance);
    expect(() => file([label({ ...provenance, review_method: "guess" })])).toThrow(/review_method/);
    expect(() => file([label({ review_method: "agent_review" })])).toThrow(/needs reviewed_by and reviewed_at/);
    expect(() => file([label({ ...provenance, audit_seed: "7" })])).toThrow(/audit_seed/);
  });

  it("requires a public source on every label of an example app", () => {
    expect(() => file([label({})], { example_app: true })).toThrow(/public source/);
    const ok = file([label({ public_source: { title: "SQL injection", url: "https://example.org" } })], { example_app: true });
    expect(ok.labels[0]!.public_source?.title).toBe("SQL injection");
  });
});

describe("scoreStrideLabels", () => {
  it("separates hits from each miss cause", () => {
    const labels = file([
      label({ id: "hit", category: "T" }),
      label({ id: "unknown", category: "D" }),
      label({ id: "wrong", category: "I", expected_status: "open" }),
      label({ id: "missing", subject_key: "flow:asset:api->third_party:paypal" }),
      label({ id: "no-category", subject_key: "third_party:stripe", element_kind: "external_entity", category: "E", expected_status: "open" }),
    ]);
    const predicted = [
      element(flowKey, "data_flow", { T: "mitigated", I: "mitigated", D: "unknown" }),
      element("third_party:stripe", "external_entity", { S: "mitigated", R: "unknown" }),
    ];
    const score = scoreStrideLabels(labels, predicted);
    const cause = Object.fromEntries(score.outcomes.map((o) => [o.id, o.hit ? "hit" : o.cause]));
    expect(cause).toEqual({
      hit: "hit",
      unknown: "left_unknown",
      wrong: "wrong_status",
      missing: "element_missing",
      "no-category": "category_not_applied",
    });
    expect(score.recall).toBeCloseTo(1 / 5);
    expect(score.precision).toBeCloseTo(1 / 2);
    expect(score.outcomes.find((o) => o.id === "hit")!.evidence_file_match).toBe(true);
    expect(score.unlabeledDecisions).toEqual([
      { key: "third_party:stripe", category: "S", status: "mitigated", evidence: [{ file_path: "src/pay.ts", line: 3 }] },
    ]);
    expect(score.outcomes.find((o) => o.id === "unknown")!.scanner_evidence).toBeUndefined();
  });

  it("combines elements that share a key: open wins over mitigated", () => {
    const labels = file([label({ category: "T", expected_status: "open" })]);
    const predicted = [element(flowKey, "data_flow", { T: "mitigated" }), element(flowKey, "data_flow", { T: "open" })];
    expect(scoreStrideLabels(labels, predicted).hits).toBe(1);
  });

  it("counts only the requested review states", () => {
    const labels = file([label({ review_state: "proposed" })]);
    expect(scoreStrideLabels(labels, [], { reviewStates: ["accepted"] }).labels).toBe(0);
  });
});

describe("predictedStrideElements", () => {
  it("computes flow and component threats from flow controls, skipping structural flows", () => {
    const components = [
      { id: "a", type: "asset", subType: "api", name: "API", confidence: 1, sourceLocations: [] },
      { id: "s", type: "third_party", name: "Stripe", confidence: 1, sourceLocations: [] },
    ];
    const flows = [
      {
        id: "f1",
        sourceComponentId: "a",
        targetComponentId: "s",
        controls: [{ control: "tls", effect: "mitigates", filePath: "src/pay.ts", line: 3 }],
      },
      { id: "f2", sourceComponentId: "a", targetComponentId: "a", relationship: "uses_in_process" },
    ];
    const elements = predictedStrideElements(components as never, flows as never);
    const flow = elements.find((e) => e.kind === "data_flow")!;
    expect(elements.filter((e) => e.kind === "data_flow")).toHaveLength(1);
    expect(flow.threats.find((t) => t.category === "T")!.status).toBe("mitigated");
    const stripe = elements.find((e) => e.key === "third_party:stripe")!;
    expect(stripe.threats.find((t) => t.category === "S")!.status).toBe("mitigated");
  });

  const tls = (file: string) => [{ control: "tls", effect: "mitigates", filePath: file, line: 3 }];
  const comp = (id: string, type: string, name: string, subType: string | undefined, file: string) => ({
    id,
    type,
    subType,
    name,
    confidence: 1,
    sourceLocations: [{ filePath: file, startLine: 1, endLine: 1 }],
  });

  it("keys a flow by its components, so flows to two vendors of one subtype stay two elements", () => {
    const components = [
      comp("a", "asset", "App", "application", "src/app.ts"),
      comp("s", "third_party", "Stripe", "payment_processor", "src/pay.ts"),
      comp("p", "third_party", "PayPal", "payment_processor", "src/pay.ts"),
    ];
    const flows = [
      { id: "f1", sourceComponentId: "a", targetComponentId: "s", controls: tls("src/pay.ts"), sourceLocation: { filePath: "src/pay.ts", startLine: 3, endLine: 3 } },
      { id: "f2", sourceComponentId: "a", targetComponentId: "p", sourceLocation: { filePath: "src/pay.ts", startLine: 9, endLine: 9 } },
    ];
    const keys = predictedStrideElements(components as never, flows as never)
      .filter((e) => e.kind === "data_flow")
      .map((e) => e.key);
    expect(keys).toEqual(["flow:asset:application->third_party:stripe", "flow:asset:application->third_party:paypal"]);
  });

  it("does not score internal hub flows between two processes of one section", () => {
    const components = [comp("a", "asset", "App", "application", "src/app.ts"), comp("u", "asset", "Auth", "auth_service", "src/auth.ts")];
    const hub = { id: "h", sourceComponentId: "a", targetComponentId: "u", targetScope: "local", targetScopeReason: "same-section-id", controls: tls("src/auth.ts") };
    const other = { ...hub, id: "o", targetScope: "cross_section_internal", targetScopeReason: "different-section-id" };
    expect(predictedStrideElements(components as never, [hub] as never).filter((e) => e.kind === "data_flow")).toHaveLength(0);
    expect(predictedStrideElements(components as never, [other] as never).filter((e) => e.kind === "data_flow")).toHaveLength(1);
  });

  it("reads only components, flows and code evidence in scope", () => {
    const components = [
      comp("a", "asset", "App", "application", "src/app.ts"),
      comp("x", "third_party", "Example", "saas_service", "vendor/fixture.js"),
      { ...comp("api", "asset", "API", "api", "src/api.ts"), controls: [{ control: "rate_limit", effect: "mitigates", filePath: "vendor/limit.ts", line: 1 }] },
    ];
    const flows = [{ id: "f", sourceComponentId: "a", targetComponentId: "x", controls: tls("vendor/fixture.js"), sourceLocation: { filePath: "vendor/fixture.js", startLine: 3, endLine: 3 } }];
    const elements = predictedStrideElements(components as never, flows as never, { inScope: (file) => file.startsWith("src/") });
    expect(elements.map((e) => e.key).sort()).toEqual(["asset:api", "asset:application"]);
    expect(elements.find((e) => e.key === "asset:api")!.threats.find((t) => t.category === "D")!.status).toBe("unknown");
  });

  it("keeps a component defined outside the scope when in-scope code reaches it or shows a control on it", () => {
    const components = [
      comp("a", "asset", "App", "application", "src/app.ts"),
      comp("db", "asset", "Database", "database", "data/db.ts"),
      { ...comp("hub", "asset", "App hub", "service", "Gemfile"), controls: [{ control: "rate_limit", effect: "mitigates", filePath: "src/limit.ts", line: 1 }] },
    ];
    const flows = [{ id: "q", sourceComponentId: "a", targetComponentId: "db", sourceLocation: { filePath: "src/routes.ts", startLine: 5, endLine: 5 } }];
    const keys = predictedStrideElements(components as never, flows as never, { inScope: (file) => file.startsWith("src/") }).map((e) => e.key);
    expect(keys).toEqual(expect.arrayContaining(["asset:database", "asset:service"]));
  });

  it("keeps a component or flow with no location, since it cannot be out of scope", () => {
    const components = [comp("a", "asset", "App", "application", "src/app.ts"), { ...comp("u", "actor", "Customer", "customer", "x"), sourceLocations: [] }];
    const flows = [{ id: "in", sourceComponentId: "u", targetComponentId: "a" }];
    const keys = predictedStrideElements(components as never, flows as never, { inScope: (file) => file.startsWith("src/") }).map((e) => e.key);
    expect(keys).toEqual(expect.arrayContaining(["actor:customer", "flow:actor:customer->asset:application"]));
  });
});

describe("precisionWithUnknown", () => {
  it("bounds the precision of all decisions by counting unknown decisions as wrong or right", () => {
    expect(precisionWithUnknown(40, 44, 56)).toEqual({ decisions: 100, labelledDecisionShare: 0.44, precisionLower: 0.4, precisionUpper: 0.96 });
    expect(precisionWithUnknown(0, 0, 0)).toEqual({ decisions: 0, labelledDecisionShare: null, precisionLower: null, precisionUpper: null });
  });
});
