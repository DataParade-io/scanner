import { parseBoundaryLabels, scoreBoundaryLabels, type PredictedBoundaries } from "./boundary-labels";
import { buildBoundaryMismatches, splitFlowKey } from "./boundary-mismatches";
import type { PredictedBoundaryDetail, PredictedFlowDetail } from "./boundary-report";

const base = {
  element: "x",
  evidence: [{ file_path: "app/x.rb", line: 3 }],
  rationale: "Read.",
  review_state: "proposed",
  proposed_by: "test",
  proposed_at: "2026-12-14",
};

const labels = parseBoundaryLabels(
  {
    version: "boundary-labels/1",
    scope_note: "test",
    labels: [
      { ...base, id: "vendor", type: "element_boundary", subject_key: "third_party:stripe", expected_boundary_kind: "third_party" },
      { ...base, id: "absent", type: "element_boundary", subject_key: "third_party:paypal", expected_boundary_kind: "third_party" },
      { ...base, id: "call", type: "flow_crossing", subject_key: "flow:asset:api->third_party:stripe", expected_crossing: true },
      { ...base, id: "inside", type: "flow_crossing", subject_key: "flow:asset:auth_service->asset:service", expected_crossing: false },
    ],
  },
  "boundaries.yaml",
);

const flow = (overrides: Partial<PredictedFlowDetail>): PredictedFlowDetail => ({
  key: "flow:asset:service->third_party:payment_processor",
  source_key: "asset:application",
  target_key: "third_party:stripe",
  crosses: true,
  source_boundary: "service",
  target_boundary: "third_party",
  evidence: ["app/pay.rb:9"],
  ...overrides,
});

const detail: PredictedBoundaryDetail = {
  elements: [
    { key: "third_party:stripe", name: "Stripe", boundary: "third_party", evidence: ["app/pay.rb:9"] },
    { key: "asset:paypal", name: "Paypal", boundary: "service", evidence: ["app/pp.rb:1"] },
  ],
  flows: [
    flow({}),
    flow({ key: "flow:asset:api->asset:service", source_key: "asset:api", target_key: "asset:service", crosses: false, target_boundary: "service" }),
    flow({ key: "flow:asset:x->asset:y", source_key: "asset:x", target_key: "asset:y", crosses: false }),
  ],
};

const predicted: PredictedBoundaries = {
  elements: new Map([["third_party:stripe", ["third_party"]]]),
  flows: new Map([["flow:asset:service->third_party:payment_processor", [true]]]),
};

describe("buildBoundaryMismatches", () => {
  const score = scoreBoundaryLabels(labels, predicted);
  const { matched, mismatches } = buildBoundaryMismatches([{ repoKey: "p", labels, score, detail }]);

  it("puts hits in the audit pool and lists each miss with empty root-cause fields", () => {
    expect(matched.map((m) => m.id)).toEqual(["vendor"]);
    expect(mismatches.map((m) => [m.id, m.cause])).toEqual([
      ["absent", "element_missing"],
      ["call", "element_missing"],
      ["inside", "element_missing"],
    ]);
    expect(mismatches.every((m) => m.root_cause === "" && m.note === "" && m.action === "")).toBe(true);
    expect(mismatches[0]!.label_evidence).toEqual(["app/x.rb:3"]);
  });

  it("lists scanner flows with the labelled target first, then the labelled source with a target of the same type", () => {
    const call = mismatches.find((m) => m.id === "call")!;
    expect(call.near_flows!.map((f) => f.target_key)).toEqual(["third_party:stripe"]);
    const inside = mismatches.find((m) => m.id === "inside")!;
    expect(inside.near_flows!.map((f) => `${f.source_key}->${f.target_key}`)).toEqual(["asset:api->asset:service"]);
  });

  it("lists scanner elements with the labelled key or the same name part", () => {
    const absent = mismatches.find((m) => m.id === "absent")!;
    expect(absent.near_elements!.map((e) => e.key)).toEqual(["asset:paypal"]);
  });
});

describe("splitFlowKey", () => {
  it("splits at the first arrow and rejects other keys", () => {
    expect(splitFlowKey("flow:asset:api->third_party:stripe")).toEqual({ source: "asset:api", target: "third_party:stripe" });
    expect(splitFlowKey("asset:api")).toBeNull();
    expect(splitFlowKey("flow:asset:api")).toBeNull();
  });
});

describe("boundary label provenance", () => {
  const parse = (provenance: unknown) =>
    parseBoundaryLabels(
      {
        version: "boundary-labels/1",
        scope_note: "test",
        labels: [{ ...base, id: "a", type: "element_boundary", subject_key: "asset:api", expected_boundary_kind: "service", provenance }],
      },
      "boundaries.yaml",
    );

  it("keeps a flat mapping of review fields and rejects anything else", () => {
    expect(parse({ review_method: "mismatch_adjudication", reviewed_at: "2026-12-14", audit_seed: 7 }).labels[0]!.provenance).toEqual({
      review_method: "mismatch_adjudication",
      reviewed_at: "2026-12-14",
      audit_seed: 7,
    });
    expect(() => parse(["x"])).toThrow(/expected a mapping/);
    expect(() => parse({ nested: { a: 1 } })).toThrow(/expected a string or a number/);
  });
});
