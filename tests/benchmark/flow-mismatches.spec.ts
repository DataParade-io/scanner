import fs from "fs";
import os from "os";
import path from "path";
import YAML from "yaml";

import type { LayerFinding } from "../eval/types";
import {
  buildFlowMismatches,
  FLOW_MISMATCH_SCHEMA,
  flowMismatchDir,
  flowPrecisionCap,
  validateFlowMismatchFile,
  type FlowMismatch,
} from "./flow-mismatches";
import { developmentSetName, resolveDefaultBenchmarkRoot } from "./paths";
import { annotationsToEvalCases } from "./to-eval-cases";
import { loadAnnotations } from "./manifest";
import type { BenchmarkRepoResult } from "./run-benchmark";

function endpoint(type: string, subtype: string) {
  return { component_type: type, endpoint_key: subtype, component_subtype: subtype };
}

function goldFlow(id: string, line: number, source: [string, string], target: [string, string], entities: [string, string]) {
  return {
    id,
    layer: "data_flows",
    subject: { key: `flow:${id}`, name: id },
    evidence: { file_path: "src/a.ts", start_line: line, end_line: line },
    expected: { status: "positive", labels: ["data_flow"] },
    rationale: `${id} rationale`,
    provenance: { proposed_by: "test", proposed_at: "2026-12-14", review_state: "accepted", reviewed_by: "test" },
    flow_canonical: {
      identity_key: `flow:${source.join(":")}->${target.join(":")}`,
      disposition_candidate: entities[0] === entities[1] ? "intra_component_lineage" : "graph_edge",
      source_entity_id: entities[0],
      target_entity_id: entities[1],
      endpoints: { source: endpoint(...source), target: endpoint(...target) },
    },
  };
}

function scannerFlow(line: number, source: [string, string], target: [string, string], flowType = "data_transfer"): LayerFinding {
  return {
    key: `flow:${source.join(":")}->${target.join(":")}`,
    labels: [flowType],
    layer: "data-flows",
    sourceFilePaths: ["src/a.ts"],
    sourceLines: [{ file_path: "src/a.ts", start_line: line, end_line: line }],
    flowEndpoints: {
      source: { componentType: source[0], endpointKey: source[1], componentSubtype: source[1] },
      target: { componentType: target[0], endpointKey: target[1], componentSubtype: target[1] },
    },
    flowDisplay: { source: { name: `${source[1]} component`, type: source[0] }, target: { name: `${target[1]} component`, type: target[0] } },
  };
}

function packetRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-mismatches-"));
  const repoDir = path.join(root, "repos", "demo");
  fs.mkdirSync(path.join(repoDir, "annotations"), { recursive: true });
  const annotations = [
    goldFlow("edge", 10, ["asset", "service"], ["asset", "database"], ["demo::svc", "demo::db"]),
    goldFlow("loop", 20, ["asset", "api"], ["asset", "api"], ["demo::api", "demo::api"]),
    {
      ...goldFlow("pending", 30, ["asset", "service"], ["asset", "service"], ["demo::svc", "demo::svc"]),
      provenance: { proposed_by: "test", proposed_at: "2026-12-14", review_state: "needs_adjudication" },
    },
  ];
  fs.writeFileSync(path.join(repoDir, "annotations", "data_flows.yaml"), YAML.stringify({ annotations }), "utf8");
  return root;
}

function result(root: string, findings: LayerFinding[]): BenchmarkRepoResult {
  const records = loadAnnotations(path.join(root, "repos", "demo"), "data_flows");
  const layerScopes = new Map([
    ["data_flows" as const, { exhaustive_scope_files: ["src/a.ts"], provenance: { proposed_by: "t", proposed_at: "t", review_state: "accepted" as const } }],
  ]);
  return {
    repoKey: "demo",
    materializedPath: root,
    evalCases: annotationsToEvalCases(records, "demo", { layerScopes: layerScopes as never }),
    scanResult: { fixture: "demo", findings, scannedFiles: ["src/a.ts"] },
    layerScores: {},
    canonicalRecords: [],
  };
}

describe("buildFlowMismatches", () => {
  it("lists misses and false positives from the scorer's assignment, with a mechanical cause", () => {
    const root = packetRoot();
    const { mismatches, matched, totals } = buildFlowMismatches(
      [
        result(root, [
          scannerFlow(10, ["asset", "service"], ["asset", "database"]),
          scannerFlow(20, ["asset", "api"], ["asset", "database"], "api_call"),
          scannerFlow(30, ["asset", "service"], ["third_party", "analytics"], "api_call"),
          scannerFlow(40, ["asset", "service"], ["asset", "cache"]),
        ]),
      ],
      root,
    );

    expect(totals).toEqual({ gold: 2, matched: 1, predicted: 4, predicted_matched: 1, unread_gold: 0, precision_cap_matches: 2 });
    expect(flowPrecisionCap(totals)).toBe(0.5);
    expect(matched.map((match) => match.label.id)).toEqual(["edge"]);
    const byId = new Map(mismatches.map((mismatch) => [mismatch.id, mismatch]));
    const miss = byId.get("demo/loop/miss")!;
    expect(miss.cause).toBe("identity_differs");
    expect(miss.label?.self_loop).toBe(true);
    expect(miss.near[0]?.view.target?.component_name).toBe("database component");
    expect(byId.get("demo/flow:asset:api->asset:database#src/a.ts:20/false_positive")?.cause).toBe("gold_differs");
    expect(byId.get("demo/flow:asset:service->third_party:analytics#src/a.ts:30/false_positive")?.cause).toBe("unscored_gold_at_location");
    expect(byId.get("demo/flow:asset:service->asset:cache#src/a.ts:40/false_positive")?.cause).toBe("no_gold_at_location");
    expect(validateFlowMismatchFile({ schema: FLOW_MISMATCH_SCHEMA, mismatches })).toEqual([]);
  });

  it("names the endpoint stage when the key is the same and an endpoint differs", () => {
    const root = packetRoot();
    const wrongEndpoint = scannerFlow(20, ["asset", "api"], ["asset", "api"]);
    wrongEndpoint.flowEndpoints!.target.endpointKey = "other";
    const { mismatches } = buildFlowMismatches([result(root, [scannerFlow(10, ["asset", "service"], ["asset", "database"]), wrongEndpoint])], root);
    expect(mismatches.find((mismatch) => mismatch.id === "demo/loop/miss")?.cause).toBe("endpoint_differs");
  });
});

function mismatch(overrides: Partial<FlowMismatch> = {}): FlowMismatch {
  return {
    id: "demo/loop/miss",
    packet: "demo",
    kind: "miss",
    cause: "no_finding_at_location",
    identity_key: "flow:asset:api->asset:api",
    label: null,
    scanner: null,
    near: [],
    root_cause: null,
    note: "",
    action: null,
    ...overrides,
  };
}

describe("validateFlowMismatchFile", () => {
  it("rejects a half-filled classification, a missing note and a scanner cause with a label fix", () => {
    const file = (mismatches: FlowMismatch[]) => ({ schema: FLOW_MISMATCH_SCHEMA, mismatches });
    expect(validateFlowMismatchFile(file([mismatch({ root_cause: "label_wrong", action: "label_fix", note: "src/a.ts:20 is an in-process call." })]))).toEqual([]);
    expect(validateFlowMismatchFile(file([mismatch({ root_cause: "label_wrong" })]))).toHaveLength(2);
    expect(validateFlowMismatchFile(file([mismatch({ root_cause: "scanner_miss", action: "label_fix", note: "x" })]))).toEqual([
      "demo/loop/miss: scanner_miss cannot take label_fix",
    ]);
  });
});

describe("committed data-flow mismatch files", () => {
  const dir = flowMismatchDir(path.join(__dirname, "history/mismatches"));

  it("are valid, name an existing run record, and add up to the run's totals", () => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      expect(validateFlowMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        expect(fs.existsSync(path.join(__dirname, "history/runs", content.run_record))).toBe(true);
      }
      const misses = content.mismatches.filter((m: FlowMismatch) => m.kind === "miss").length;
      const falsePositives = content.mismatches.filter((m: FlowMismatch) => m.kind === "false_positive").length;
      expect(misses).toBe(content.totals.gold - content.totals.matched);
      expect(falsePositives).toBe(content.totals.predicted - content.totals.predicted_matched);
      expect(content.matched).toHaveLength(content.totals.matched);
    }
  });
});

describe("developmentSetName", () => {
  const root = resolveDefaultBenchmarkRoot(__dirname);

  it("names the main root benchmark and a heldout root <name>-dev", () => {
    expect(developmentSetName(undefined, __dirname)).toBe("benchmark");
    expect(developmentSetName(root, __dirname)).toBe("benchmark");
    expect(developmentSetName(path.join(root, "heldout", "components"), __dirname)).toBe("components-dev");
    expect(developmentSetName(path.join(root, "heldout", "data-flows"), __dirname)).toBe("data-flows-dev");
  });
});
