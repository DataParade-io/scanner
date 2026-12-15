import {
  blockingCategories,
  blockingComponents,
  bucketFalsePositive,
  countByFirstBreak,
  linkMechanisms,
  traceFlow,
  type BacktraceRecord,
  type GoldComponentRef,
  type GoldFlowInput,
  type Loc,
  type MatchStage,
  type PacketBacktraceInput,
  type PredComponentInput,
  type PredDataItemInput,
  type PredFlowInput,
} from "./flow-backtrace";
import { buildBacktraceFile, formatBacktraceMarkdown } from "./flow-backtrace-report";
import { buildFunnel } from "./flow-funnel";
import { predictedComponentIdentity } from "./flow-backtrace-inputs";

const file = "app/users.ts";
const at = (line: number, path: string = file): Loc => ({ file_path: path, start_line: line, end_line: line });

const spec = (identity: string, vendor: string | null = null) => ({ identity, endpoint_key: identity.split(":")[1] ?? null, vendor });

function gold(overrides: Partial<GoldFlowInput> = {}): GoldFlowInput {
  return {
    id: "g1",
    subject_name: "Users API writes a user",
    identity_key: "flow:asset:api->asset:database",
    flow_type: "database_query",
    categories: ["pd:EmailAddress"],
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
    key: "flow:asset:api->asset:database at app/users.ts:10",
    identity_key: "flow:asset:api->asset:database",
    source: spec("asset:api"),
    target: spec("asset:database"),
    flow_type: "database_query",
    categories: ["pd:EmailAddress"],
    locations: [at(10)],
    ...overrides,
  };
}

const api: PredComponentInput = { id: "c1", name: "asset:api", identity: "asset:api", vendor: null, locations: [at(1)] };
const database: PredComponentInput = { id: "c2", name: "asset:database", identity: "asset:database", vendor: null, locations: [at(2, "db/config.ts")] };
const email: PredDataItemInput = { layer: "occurrences", category: "pd:EmailAddress", ancestry: ["pd:Contact"], locations: [at(10)] };

function packet(overrides: Partial<PacketBacktraceInput> = {}): PacketBacktraceInput {
  return {
    packet: "demo",
    gold: [gold()],
    predicted: [],
    components: [api, database],
    dataItems: [email],
    stagesFor: () => [],
    ...overrides,
  };
}

function trace(input: PacketBacktraceInput, index = 0): BacktraceRecord {
  return traceFlow(input.gold[index]!, input);
}

describe("traceFlow: endpoints", () => {
  it("blames a source with no predicted component of its identity", () => {
    const record = trace(packet({ components: [database] }));
    expect(record.first_break).toBe("source_missing");
    expect(record.chain.source.status).toBe("missing");
    expect(record.chain.sink.status).toBe("matched");
    expect(record.also_failed).toEqual(["link_missing"]);
  });

  it("calls it an identity mismatch when another component sits in the flow's file", () => {
    const wrong: PredComponentInput = { id: "c9", name: "asset:service", identity: "asset:service", vendor: null, locations: [at(3)] };
    const record = trace(packet({ components: [wrong, database] }));
    expect(record.first_break).toBe("source_identity");
    expect(record.chain.source.predicted.map((p) => p.identity)).toEqual(["asset:service"]);
  });

  it("blames the sink when the source is fine", () => {
    const record = trace(packet({ components: [api] }));
    expect(record.first_break).toBe("sink_missing");
  });

  it("takes the source before the sink when both fail", () => {
    const record = trace(packet({ components: [] }));
    expect(record.first_break).toBe("source_missing");
    expect(record.also_failed).toContain("sink_missing");
  });

  it("uses the scorer's verdict on a gold component record when the flow names one", () => {
    const ref: GoldComponentRef = { id: "api-users", name: "Users API", identity_key: "asset:api", locations: [at(5)], matched: false };
    const missing = trace(packet({ gold: [gold({ source_component: ref })], components: [api, database] }));
    expect(missing.first_break).toBe("source_missing");
    expect(missing.chain.source.basis).toBe("gold_component");

    const wrongKind: PredComponentInput = { id: "c8", name: "asset:service", identity: "asset:service", vendor: null, locations: [at(5)] };
    const mismatch = trace(packet({ gold: [gold({ source_component: ref })], components: [wrongKind, database] }));
    expect(mismatch.first_break).toBe("source_identity");

    const matched = trace(packet({ gold: [gold({ source_component: { ...ref, matched: true } })], components: [], predicted: [] }));
    expect(matched.chain.source.status).toBe("matched");
  });

  it("compares the vendor of a third-party endpoint when the gold asserts one", () => {
    const stripe: PredComponentInput = { id: "c5", name: "third_party:stripe", identity: "third_party:payment_processor", vendor: "stripe", locations: [at(7)] };
    const flow = gold({
      identity_key: "flow:asset:api->third_party:payment_processor",
      target: { identity: "third_party:payment_processor", endpoint_key: "adyen", vendor: "adyen" },
    });
    const record = trace(packet({ gold: [flow], components: [api, stripe] }));
    expect(record.first_break).toBe("sink_identity");
  });
});

describe("traceFlow: data", () => {
  it("blames missing data when no item is at the flow's lines", () => {
    const record = trace(packet({ dataItems: [] }));
    expect(record.first_break).toBe("data_missing");
    expect(record.chain.data.categories[0]!.status).toBe("missing");
  });

  it("notes a category found in the same file on other lines", () => {
    const record = trace(packet({ dataItems: [{ ...email, locations: [at(50)] }] }));
    expect(record.first_break).toBe("data_missing");
    expect(record.chain.data.categories[0]!.elsewhere_in_file).toBe(true);
  });

  it("blames the wrong category when the lines hold data under another category", () => {
    const username: PredDataItemInput = { layer: "occurrences", category: "pd:Username", ancestry: [], locations: [at(10)] };
    const record = trace(packet({ dataItems: [username] }));
    expect(record.first_break).toBe("data_wrong_category");
    expect(record.chain.data.categories[0]!.other_at_location[0]!.category).toBe("pd:Username");
  });

  it("accepts an item a few lines away, and says it was only near", () => {
    const record = trace(packet({ dataItems: [{ ...email, locations: [at(13)] }] }));
    expect(record.chain.data.status).toBe("all_found");
    expect(record.chain.data.categories[0]!.near_only).toBe(true);
    expect(record.chain.data.categories[0]!.found_by[0]!.distance).toBe("near");
    const exact = trace(packet());
    expect(exact.chain.data.categories[0]!.near_only).toBe(false);
  });

  it("does not read a neighbour under another category as a wrong category", () => {
    const username: PredDataItemInput = { layer: "occurrences", category: "pd:Username", ancestry: [], locations: [at(12)] };
    const record = trace(packet({ dataItems: [username] }));
    expect(record.first_break).toBe("data_missing");
  });

  it("accepts a more specific child of the gold category", () => {
    const child: PredDataItemInput = { layer: "data-items", category: "pd:WorkEmail", ancestry: ["pd:EmailAddress"], locations: [at(10)] };
    const record = trace(packet({ dataItems: [child] }));
    expect(record.chain.data.status).toBe("all_found");
  });

  it("needs no data for a gold flow without categories", () => {
    const record = trace(packet({ gold: [gold({ categories: [] })], dataItems: [] }));
    expect(record.chain.data.status).toBe("not_applicable");
    expect(record.first_break).toBe("link_missing");
  });

  it("counts a category carried by a predicted flow at the lines, and names the flow layer", () => {
    const input = packet({ dataItems: [], predicted: [pred({ flow_type: "api_call" })], stagesFor: () => ["semantic_classification"] });
    const record = trace(input);
    expect(record.chain.data.status).toBe("all_found");
    expect(record.chain.data.categories[0]!.named_by).toEqual(["flow"]);
    expect(record.chain.data.categories[0]!.found_by[0]!.layer).toBe("flow");
    expect(record.first_break).toBe("link_wrong_type");
  });

  it("counts a flow of any identity at the lines, since the scorer judges a flow by its own categories", () => {
    const other = pred({ identity_key: "flow:asset:web->asset:api", locations: [at(10)] });
    const record = trace(packet({ dataItems: [], predicted: [other] }));
    expect(record.chain.data.categories[0]!.named_by).toEqual(["flow"]);
    expect(record.first_break).not.toBe("data_missing");
  });

  it("accepts a flow a few lines away as near, and not one in another file or beyond the window", () => {
    const near = trace(packet({ dataItems: [], predicted: [pred({ locations: [at(13)] })] }));
    expect(near.chain.data.categories[0]!.status).toBe("found");
    expect(near.chain.data.categories[0]!.near_only).toBe(true);
    const far = trace(packet({ dataItems: [], predicted: [pred({ locations: [at(30)] })] }));
    expect(far.first_break).toBe("data_missing");
    const elsewhere = trace(packet({ dataItems: [], predicted: [pred({ locations: [at(10, "app/other.ts")] })] }));
    expect(elsewhere.first_break).toBe("data_missing");
  });

  it("does not count a flow that carries other categories", () => {
    const record = trace(packet({ dataItems: [], predicted: [pred({ categories: ["pd:Username"] })] }));
    expect(record.first_break).toBe("data_missing");
    // A flow under another category is not a wrong-category sighting; that needs an occurrence or data item on the lines.
    expect(record.chain.data.categories[0]!.status).toBe("missing");
  });

  it("names every layer that carries the category", () => {
    const record = trace(
      packet({
        dataItems: [email, { ...email, layer: "data-items" }],
        predicted: [pred()],
      }),
    );
    expect(record.chain.data.categories[0]!.named_by).toEqual(["flow", "occurrences", "data-items"]);
  });

  it("names the data layer alone when no flow is at the lines", () => {
    expect(trace(packet()).chain.data.categories[0]!.named_by).toEqual(["occurrences"]);
  });

  it("does not let the flow layer evidence a matched flow's own categories in the suspicious check", () => {
    const g = gold({ matched_pred_id: "p1" });
    const record = traceFlow(g, packet({ gold: [g], predicted: [pred()], dataItems: [] }));
    expect(record.chain.data.status).toBe("all_found");
    expect(record.suspicious.map((s) => s.code)).toEqual(["categories_not_evidenced_by_data"]);
  });
});

describe("traceFlow: link", () => {
  it("blames a missing link when nothing is predicted at the lines", () => {
    const record = trace(packet());
    expect(record.first_break).toBe("link_missing");
    expect(record.chain.link.mechanism).toMatch(/^no_flow_at_location/);
    expect(record.chain.link.evaluated).toBe(true);
  });

  it("names the other identity found at the lines", () => {
    const hub = pred({ identity_key: "flow:asset:service->asset:api", source: spec("asset:service"), target: spec("asset:api") });
    const record = trace(packet({ predicted: [hub], stagesFor: () => ["topology_detection", "endpoint_resolution"] }));
    expect(record.first_break).toBe("link_missing");
    expect(record.chain.link.mechanism).toBe("other_identity_at_location: asset:service->asset:api instead of asset:api->asset:database");
  });

  it("notes the same identity on other lines of the file", () => {
    const record = trace(packet({ predicted: [pred({ locations: [at(40)] })] }));
    expect(record.first_break).toBe("link_missing");
    expect(record.chain.link.mechanism).toBe("same_identity_other_lines");
  });

  it("detects a wrong direction", () => {
    const reversed = pred({ identity_key: "flow:asset:database->asset:api", source: spec("asset:database"), target: spec("asset:api") });
    const record = trace(packet({ predicted: [reversed], stagesFor: () => ["topology_detection"] }));
    expect(record.first_break).toBe("link_wrong_direction");
  });

  it("detects wrong categories", () => {
    const record = trace(packet({ predicted: [pred({ categories: ["pd:Username"] })], stagesFor: () => ["data_categories"] }));
    expect(record.first_break).toBe("link_wrong_categories");
    expect(record.chain.link.mechanism).toBe("categories_differ: predicted lacks pd:EmailAddress");
  });

  it("detects a wrong flow type", () => {
    const record = trace(packet({ predicted: [pred({ flow_type: "api_call" })], stagesFor: () => ["semantic_classification"] }));
    expect(record.first_break).toBe("link_wrong_type");
  });

  it("sends a strict match the assignment dropped to scorer_or_label", () => {
    const record = trace(packet({ predicted: [pred()], stagesFor: () => [] }));
    expect(record.first_break).toBe("scorer_or_label");
    expect(record.chain.link.status).toBe("blocked_assignment");
  });

  it("sends an endpoint key or vendor difference at the right identity to scorer_or_label", () => {
    const record = trace(packet({ predicted: [pred()], stagesFor: () => ["endpoint_resolution"] }));
    expect(record.first_break).toBe("scorer_or_label");
    expect(record.chain.link.status).toBe("endpoint_key_or_vendor_differs");
  });

  it("does not evaluate the link as a break when an endpoint failed first", () => {
    const record = trace(packet({ components: [database], predicted: [] }));
    expect(record.first_break).toBe("source_missing");
    expect(record.chain.link.evaluated).toBe(false);
  });
});

describe("traceFlow: scope and matches", () => {
  it("marks a flow in an unread file out_of_scope", () => {
    const record = trace(packet({ gold: [gold({ unread: true })] }));
    expect(record.first_break).toBe("out_of_scope");
    expect(record.also_failed).toEqual([]);
  });

  it("has no first break for a matched flow and flags a superset and a loose type", () => {
    const matchedPred = pred({ categories: ["pd:EmailAddress", "pd:Password"], flow_type: "data_transfer" });
    const input = packet({ gold: [gold({ matched_pred_id: "p1" })], predicted: [matchedPred] });
    const record = trace(input);
    expect(record.matched).toBe(true);
    expect(record.first_break).toBeNull();
    expect(record.suspicious.map((s) => s.code).sort()).toEqual(["flow_type_ancestor", "superset_categories"]);
    expect(record.suspicious.find((s) => s.code === "superset_categories")!.detail).toContain("pd:Password");
  });

  it("flags a match with no category in the gold, a match without data evidence, and a scanner flow that covers other gold flows", () => {
    const wide = pred({ locations: [at(10), at(11), at(12), at(13), at(14)] });
    const g1 = gold({ matched_pred_id: "p1", categories: [] });
    const g2 = gold({ id: "g2", locations: [at(11)] });
    const noData = traceFlow(g1, packet({ gold: [g1, g2], predicted: [wide], dataItems: [] }));
    expect(noData.suspicious.map((s) => s.code).sort()).toEqual(["broad_scanner_flow", "gold_has_no_categories", "scanner_flow_covers_many_gold"]);

    const g3 = gold({ matched_pred_id: "p1" });
    const unevidenced = traceFlow(g3, packet({ gold: [g3], predicted: [pred()], dataItems: [] }));
    expect(unevidenced.suspicious.map((s) => s.code)).toEqual(["categories_not_evidenced_by_data"]);

    const g4 = gold({ matched_pred_id: "p1" });
    const unmatched = traceFlow(g4, packet({ gold: [g4], predicted: [pred()], components: [database] }));
    expect(unmatched.suspicious.map((s) => s.code)).toEqual(["endpoint_component_unmatched"]);
  });
});

describe("false positives", () => {
  const goldFlows = [gold()];
  const records = new Map<string, BacktraceRecord>([["demo/g1", trace(packet())]]);
  const input = (cause: Parameters<typeof bucketFalsePositive>[0]["cause"], p: PredFlowInput, related: string[] = []) => ({ packet: "demo", id: "fp", cause, pred: p, related_gold_ids: related });

  it("buckets by the first reason that holds", () => {
    expect(bucketFalsePositive(input("gold_already_matched", pred()), goldFlows, records).bucket).toBe("duplicate_of_matched_flow");
    const missed = bucketFalsePositive(input("gold_differs", pred(), ["g1"]), goldFlows, records);
    expect(missed.bucket).toBe("overlaps_missed_gold");
    expect(missed.related_gold).toEqual([{ id: "g1", first_break: "link_missing", matched: false }]);
    expect(bucketFalsePositive(input("unscored_gold_at_location", pred()), goldFlows, records).bucket).toBe("overlaps_unscored_gold");

    const hub = pred({ identity_key: "flow:asset:service->asset:api", locations: [at(99, "other.ts")] });
    expect(bucketFalsePositive(input("no_gold_at_location", hub), goldFlows, records).bucket).toBe("endpoint_not_in_gold");
    expect(bucketFalsePositive(input("no_gold_at_location", pred({ locations: [at(3, "other.ts")] })), goldFlows, records).bucket).toBe("unlabelled_file");
    expect(bucketFalsePositive(input("no_gold_at_location", pred({ locations: [at(60)], categories: [] })), goldFlows, records).bucket).toBe("no_personal_data");
    expect(bucketFalsePositive(input("no_gold_at_location", pred({ locations: [at(60)] })), goldFlows, records).bucket).toBe("unlabelled_location");
  });
});

describe("aggregates", () => {
  const selfLoop = gold({ id: "g2", identity_key: "flow:asset:auth_service->asset:auth_service", source: spec("asset:auth_service"), target: spec("asset:auth_service"), locations: [at(20)] });
  const flows = [gold(), gold({ id: "g3", locations: [at(30)], categories: ["pd:Password"] }), selfLoop];
  const input = packet({ gold: flows, components: [database], dataItems: [], stagesFor: (): MatchStage[] => [] });
  const records = flows.map((g) => traceFlow(g, input));

  it("counts a blocking component once per flow, a self loop once", () => {
    const blocked = blockingComponents(records);
    const apiBlock = blocked.find((c) => c.identity === "asset:api")!;
    expect(apiBlock.flows_blocked).toBe(2);
    expect(apiBlock.first_break_flows).toBe(2);
    expect(blocked.find((c) => c.identity === "asset:auth_service")!.flows_blocked).toBe(1);
    expect(blocked[0]!.identity).toBe("asset:api");
  });

  it("groups an endpoint with no component record by packet and identity, and calls mixed states mixed", () => {
    const wrong: PredComponentInput = { id: "c9", name: "asset:service", identity: "asset:service", vendor: null, locations: [at(30)] };
    const twoFlows = [gold(), gold({ id: "g4", locations: [at(30, "lib/other.ts")] })];
    const mixedInput = packet({ gold: twoFlows, components: [wrong, database], dataItems: [] });
    const blocked = blockingComponents(twoFlows.map((g) => traceFlow(g, mixedInput)));
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ identity: "asset:api", flows_blocked: 2, status: "mixed" });
  });

  it("counts categories that failed the data step", () => {
    const categories = blockingCategories(records);
    expect(categories.map((c) => [c.category, c.flows_failed])).toEqual([["pd:EmailAddress", 2], ["pd:Password", 1]]);
  });

  it("counts first breaks", () => {
    const counts = countByFirstBreak(records);
    expect(counts.source_missing).toBe(3);
    expect(counts.matched).toBe(0);
  });

  it("groups link mechanisms and gates them behind earlier breaks", () => {
    const mechanisms = linkMechanisms(records);
    expect(mechanisms[0]!.mechanism).toMatch(/^no_flow_at_location/);
    expect(mechanisms[0]!.flows).toBe(0);
    expect(mechanisms[0]!.gated_by_earlier).toBe(3);
  });

  it("builds a file and a summary from the records", () => {
    const built = buildBacktraceFile({
      set: "demo-dev",
      scannerCommit: "0123456789abcdef",
      dirty: false,
      generatedAt: "2026-12-14T00:00:00.000Z",
      records,
      falsePositives: [],
      totals: { gold: 3, matched: 0, predicted: 0, predicted_matched: 0, unread_gold: 0, precision_cap_matches: 0 },
      funnel: buildFunnel(records.map((r) => r.funnel), []),
    });
    expect(built.totals).toEqual({ gold: 3, matched: 0, missed: 3, recall: 0 });
    expect(built.by_packet[0]!.by_first_break).toEqual({ source_missing: 3 });
    const markdown = formatBacktraceMarkdown(built);
    expect(markdown).toContain("| `source_missing` | 3 |");
    expect(markdown).toContain("## Flow funnel");
    expect(markdown).toContain("Top 20 components that block gold flows");
    expect(markdown).not.toContain("Check failed");
  });
});

describe("predictedComponentIdentity", () => {
  it("reads a flow identity from a component finding", () => {
    expect(predictedComponentIdentity({ key: "asset:application", labels: ["asset", "application"] }).identity).toBe("asset:service");
    expect(predictedComponentIdentity({ key: "asset:api", labels: ["asset", "api"] }).identity).toBe("asset:api");
    expect(predictedComponentIdentity({ key: "third_party:sendgrid", labels: ["third_party", "email_provider"] })).toEqual({ identity: "third_party:email_provider", vendor: "sendgrid" });
    expect(predictedComponentIdentity({ key: "third_party:stripe", labels: ["third_party"] })).toEqual({ identity: "third_party:stripe", vendor: "stripe" });
  });
});
