import { traceFlow, type GoldFlowInput, type Loc, type PacketBacktraceInput, type PredComponentInput, type PredFlowInput } from "./flow-backtrace";
import { buildFunnel, predictedFunnelFlags } from "./flow-funnel";
import { funnelRows } from "./scripts/flow-funnel-csv";

const at = (line: number, path = "app/users.ts"): Loc => ({ file_path: path, start_line: line, end_line: line });
const spec = (identity: string) => ({ identity, endpoint_key: identity.split(":")[1] ?? null, vendor: null });

function gold(overrides: Partial<GoldFlowInput> = {}): GoldFlowInput {
  return {
    id: "g1",
    subject_name: null,
    identity_key: "flow:asset:api->asset:database",
    flow_type: "database_query",
    categories: ["pd:EmailAddress", "pd:Username"],
    locations: [at(10)],
    source: spec("asset:api"),
    target: spec("asset:database"),
    source_component: null,
    target_component: null,
    matched_pred_id: null,
    unread: false,
    ...overrides,
  };
}

function pred(overrides: Partial<PredFlowInput> = {}): PredFlowInput {
  return {
    id: "p1",
    key: "k",
    identity_key: "flow:asset:api->asset:database",
    source: spec("asset:api"),
    target: spec("asset:database"),
    flow_type: "database_query",
    categories: ["pd:EmailAddress", "pd:Username"],
    locations: [at(10)],
    ...overrides,
  };
}

const api: PredComponentInput = { id: "c1", name: "api", identity: "asset:api", vendor: null, locations: [at(1)] };
const database: PredComponentInput = { id: "c2", name: "db", identity: "asset:database", vendor: null, locations: [at(2)] };

function packet(overrides: Partial<PacketBacktraceInput> = {}): PacketBacktraceInput {
  return { packet: "demo", gold: [gold()], predicted: [], components: [api, database], dataItems: [], stagesFor: () => [], ...overrides };
}

const flags = (input: PacketBacktraceInput, index = 0) => traceFlow(input.gold[index]!, input).funnel;

describe("gold funnel stages", () => {
  it("stops at the source when no component of its identity exists", () => {
    const f = flags(packet({ components: [database], predicted: [pred()] }));
    expect(f).toMatchObject({ source_found: false, destination_found: true, linked: false, located: false, right_data: false, matched: false });
  });

  it("stops at the destination", () => {
    const f = flags(packet({ components: [api], predicted: [pred()] }));
    expect(f).toMatchObject({ source_found: true, destination_found: false, linked: false });
  });

  it("is not linked when no flow of that identity exists, and not when it only runs the other way", () => {
    expect(flags(packet()).linked).toBe(false);
    expect(flags(packet({ predicted: [pred({ identity_key: "flow:asset:database->asset:api" })] })).linked).toBe(false);
  });

  it("is linked but not located when the flow is on far-away lines or in another file", () => {
    const far = flags(packet({ predicted: [pred({ locations: [at(80)] })] }));
    expect(far).toMatchObject({ linked: true, located: false, category_share: 0, right_data: false });
    const other = flags(packet({ predicted: [pred({ locations: [at(10, "app/other.ts")] })] }));
    expect(other).toMatchObject({ linked: true, located: false });
  });

  it("is located with a flow near the lines and gives partial credit for categories", () => {
    const f = flags(packet({ predicted: [pred({ locations: [at(13)], categories: ["pd:EmailAddress"] })] }));
    expect(f).toMatchObject({ linked: true, located: true, category_share: 0.5, right_data: false, matched: false });
  });

  it("takes the best located flow for the categories", () => {
    const f = flags(packet({ predicted: [pred({ categories: ["pd:Username"] }), pred({ id: "p2", categories: ["pd:EmailAddress", "pd:Username", "pd:Phone"] })] }));
    expect(f).toMatchObject({ category_share: 1, right_data: true });
  });

  it("counts a gold flow without categories as right data once located", () => {
    const g = gold({ categories: [] });
    const f = flags(packet({ gold: [g], predicted: [pred({ categories: [] })] }));
    expect(f).toMatchObject({ located: true, category_share: 1, right_data: true });
  });

  it("holds every stage for a strictly matched flow", () => {
    const g = gold({ matched_pred_id: "p1" });
    const f = flags(packet({ gold: [g], predicted: [pred()], components: [] }));
    expect(f).toMatchObject({ source_found: true, destination_found: true, linked: true, located: true, right_data: true, matched: true });
  });
});

describe("predicted funnel stages", () => {
  const golds = [gold()];

  it("stops when no gold flow has the identity", () => {
    expect(predictedFunnelFlags(pred({ identity_key: "flow:asset:web->asset:api" }), golds, false, 5)).toMatchObject({ endpoints_in_gold: false, located_at_gold: false, right_data: false });
  });

  it("stops when the gold flow is elsewhere", () => {
    expect(predictedFunnelFlags(pred({ locations: [at(60)] }), golds, false, 5)).toMatchObject({ endpoints_in_gold: true, located_at_gold: false });
  });

  it("needs every gold category for right data, and reports category precision", () => {
    const partial = predictedFunnelFlags(pred({ categories: ["pd:EmailAddress", "pd:Phone"] }), golds, false, 5);
    expect(partial).toMatchObject({ located_at_gold: true, right_data: false, category_precision: 0.5 });
    const full = predictedFunnelFlags(pred({ categories: ["pd:EmailAddress", "pd:Username"] }), golds, false, 5);
    expect(full).toMatchObject({ right_data: true, category_precision: 1 });
  });

  it("does not credit a flow that carries nothing when the gold names categories", () => {
    expect(predictedFunnelFlags(pred({ categories: [] }), golds, false, 5)).toMatchObject({ right_data: false, category_precision: 0 });
  });

  it("gives full category precision when the gold names no category", () => {
    expect(predictedFunnelFlags(pred(), [gold({ categories: [] })], false, 5).category_precision).toBe(1);
  });

  it("holds every stage for a matched flow", () => {
    expect(predictedFunnelFlags(pred({ locations: [at(99)] }), golds, true, 5)).toMatchObject({ endpoints_in_gold: true, located_at_gold: true, right_data: true, matched: true });
  });
});

describe("buildFunnel", () => {
  it("counts stages cumulatively and keeps the shares", () => {
    const input = packet({
      gold: [gold(), gold({ id: "g2", locations: [at(50)] }), gold({ id: "g3", locations: [at(70)], matched_pred_id: "p3" })],
      predicted: [pred({ categories: ["pd:EmailAddress"] }), pred({ id: "p3", locations: [at(70)] })],
    });
    const flowFlags = input.gold.map((g) => traceFlow(g, input).funnel);
    const predFlags = [
      predictedFunnelFlags(input.predicted[0]!, input.gold, false, 5),
      predictedFunnelFlags(input.predicted[1]!, input.gold, true, 5),
      predictedFunnelFlags(pred({ id: "p9", identity_key: "flow:asset:web->asset:api" }), input.gold, false, 5),
    ];
    const funnel = buildFunnel(flowFlags, predFlags);
    expect(funnel.gold.stages.map((s) => s.count)).toEqual([3, 3, 3, 2, 1, 1]);
    expect(funnel.gold.stages[3]!.share).toBeCloseTo(2 / 3);
    expect(funnel.gold.all_categories_present).toBe(1);
    expect(funnel.gold.category_recall_all).toBeCloseTo((0.5 + 0 + 1) / 3);
    expect(funnel.gold.category_recall_located).toBeCloseTo((0.5 + 1) / 2);
    expect(funnel.predicted.stages.map((s) => s.count)).toEqual([2, 2, 1, 1]);
    expect(funnel.predicted.total).toBe(3);
    const counts = funnel.gold.stages.map((s) => s.count);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });

  it("has null shares for an empty scope", () => {
    const funnel = buildFunnel([], []);
    expect(funnel.gold.stages[0]!.share).toBeNull();
    expect(funnel.gold.category_recall_all).toBeNull();
    expect(funnel.predicted.category_precision_all).toBeNull();
  });
});

describe("funnelRows", () => {
  it("writes one row per stage with the commit label and set", () => {
    const funnel = buildFunnel([], []);
    const file = { scanner_commit: "0123456789abcdef", set: "data-flows-dev", generated_at: "2026-12-15T00:00:00.000Z", funnel } as unknown as Parameters<typeof funnelRows>[0];
    const rows = funnelRows(file, { "01234567": "round X" });
    expect(rows.length).toBe(6 + 2 + 4 + 2);
    expect(rows[0]).toEqual(["2026-12-15T00:00:00.000Z", "01234567", "round X", "dev", "gold", "source_found", "0", "0", ""]);
    expect(funnelRows({ ...file, set: "benchmark" } as never, {})[0]!.slice(1, 4)).toEqual(["01234567", "01234567", "main"]);
  });
});
