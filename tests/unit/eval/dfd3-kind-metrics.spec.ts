import fs from "fs";
import os from "os";
import path from "path";

import { computeDfd3KindMetric, pairDfd3KindByEndpoints } from "../../../src/eval/canonical/dfd3-kind-metrics";
import { layerOutcome } from "../../../src/ingest/eligibility";
import { evaluateCanonical } from "../../eval/canonical/evaluate-fixture";
import { createLayerLedger } from "../../eval/eligibility/types";
import type { EvalCase, FixtureScanResult, LayerFinding } from "../../eval/types";
import { mergeAttributeScores } from "../../benchmark/scorecard-vector";
import { parseAnnotationRecords } from "../../benchmark/manifest";
import { toDataFlowLayerFinding } from "../../eval/layers/data-flows/adapter";
import type { DetectedComponent } from "../../../src/core/types/component";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";

/** DFD3 kind as a property of the components and data-flows layers (DATAP-1001). */

describe("computeDfd3KindMetric", () => {
  it("scores accuracy over matched pairs whose gold asserts a kind", () => {
    const score = computeDfd3KindMetric(
      [
        { gold: "external_entity", finding: "external_entity" },
        { gold: "data_store", finding: "process" },
        { gold: "process", finding: undefined },
        { finding: "process" },
      ],
      true,
    );
    expect(score).toMatchObject({ state: "computable", value: 1 / 3, numerator: 1, denominator: 3 });
  });

  it("is not asserted when no gold asserts a kind, and not declared when the scanner gives none", () => {
    expect(computeDfd3KindMetric([{ finding: "process" }], true).state).toBe("not_asserted_by_gold");
    expect(computeDfd3KindMetric([{ gold: "data_flow" }], false)).toMatchObject({
      state: "scanner_capability_not_declared",
      value: null,
      numerator: 0,
      denominator: 1,
    });
  });

  it("merges across packets", () => {
    const merged = mergeAttributeScores([
      computeDfd3KindMetric([{ gold: "process", finding: "process" }], true),
      computeDfd3KindMetric([{ gold: "process", finding: "data_store" }], true),
      computeDfd3KindMetric([], true),
    ]);
    expect(merged).toMatchObject({ state: "computable", numerator: 1, denominator: 2 });
  });
});

const FIXTURE = "dfd3-fixture";
const FILE = "src/app.ts";

function componentCase(id: string, key: string, line: number, dfd3Kind?: EvalCase["dfd3Kind"]): EvalCase {
  const subType = key.split(":")[1] === "stripe" ? "payment_processor" : key.split(":")[1]!;
  return {
    id,
    fixture: FIXTURE,
    layer: "components",
    subject: { key },
    evidence: { file_path: FILE, start_line: line, end_line: line },
    expected: { status: "positive", labels: [subType] },
    rationale: "synthetic component",
    ...(dfd3Kind ? { dfd3Kind } : {}),
  };
}

function componentFinding(key: string, line: number, dfd3Kind?: LayerFinding["dfd3Kind"]): LayerFinding {
  return {
    key,
    labels: [key.split(":")[0]!, key.split(":")[1] === "stripe" ? "payment_processor" : key.split(":")[1]!],
    sourceFilePaths: [FILE],
    sourceLines: [{ file_path: FILE, start_line: line, end_line: line }],
    layer: "components",
    ...(dfd3Kind ? { dfd3Kind } : {}),
  };
}

const scan = (findings: LayerFinding[]): FixtureScanResult => ({
  fixture: FIXTURE,
  findings,
  scannedFiles: [FILE],
  eligibilityLedgers: { components: createLayerLedger("components", [layerOutcome(FILE, "successfully_processed")]) },
});

describe("evaluateCanonical DFD3 kind on the components layer", () => {
  const cases = [
    componentCase("c1", "third_party:stripe", 1, "external_entity"),
    componentCase("c2", "asset:database", 2, "data_store"),
    componentCase("c3", "asset:api", 3),
  ];

  it("scores the kind as a property and leaves headline recall alone", () => {
    const report = evaluateCanonical(cases, [
      scan([componentFinding("third_party:stripe", 1, "external_entity"), componentFinding("asset:database", 2, "process"), componentFinding("asset:api", 3, "process")]),
    ]);
    expect(report.scores.recall).toBe(1);
    expect(report.scores.dfd3Kind).toMatchObject({ state: "computable", value: 0.5, numerator: 1, denominator: 2 });
  });

  it("is not declared when the scanner gives no kind", () => {
    const report = evaluateCanonical(cases, [scan(cases.map((c, i) => componentFinding(c.subject.key, i + 1)))]);
    expect(report.scores.dfd3Kind?.state).toBe("scanner_capability_not_declared");
  });
});

describe("dfd3_attributes in annotation files", () => {
  function load(layer: string, attrs: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dfd3-"));
    const file = path.join(dir, `${layer}.yaml`);
    fs.writeFileSync(
      file,
      `annotations:
- id: a
  layer: ${layer}
  subject: { key: ${layer === "occurrences" ? "occurrence:pd:EmailAddress" : layer === "data_flows" ? "flow:asset:api->third_party:stripe" : "asset:api"} }
  evidence: { file_path: x.ts, start_line: 1, end_line: 1 }
  expected: { status: positive, labels: [] }
  rationale: r
  dfd3_attributes: ${attrs}
  provenance: { proposed_by: t, proposed_at: '2026-12-07', review_state: proposed }
`,
    );
    return () => parseAnnotationRecords(file);
  }

  it("accepts a kind that belongs to the layer", () => {
    expect(load("components", "{ dfd3_kind: process }")()).toBeDefined();
    expect(load("data_flows", "{ dfd3_kind: data_flow }")()).toBeDefined();
    expect(load("data_flows", "{ dfd3_kind: none }")()).toBeDefined();
  });

  it("rejects a kind from the other layer, unknown fields and other layers", () => {
    expect(load("components", "{ dfd3_kind: data_flow }")).toThrow(/not a components kind/);
    expect(load("components", "{ dfd3_kind: none }")).toThrow(/not a components kind/);
    expect(load("data_flows", "{ dfd3_kind: process }")).toThrow(/not a data_flows kind/);
    expect(load("components", "{ dfd3_kind: process, other: 1 }")).toThrow(/Unknown field/);
    expect(load("occurrences", "{ dfd3_kind: process }")).toThrow(/only supported on the components and data_flows/);
  });
});

const endpoints = (sourceKey: string, targetKey: string, vendor?: string) => ({
  source: { componentType: "asset", endpointKey: sourceKey, componentSubtype: sourceKey },
  target: {
    componentType: "third_party",
    endpointKey: targetKey,
    componentSubtype: "saas_service",
    ...(vendor ? { optionalAssertion: { vendor } } : {}),
  },
});
const at = (line: number) => [{ file_path: FILE, start_line: line, end_line: line }];

describe("DFD3 kind on data flows pairs on endpoints and evidence", () => {
  it("pairs a gold flow with a scanner flow that has the same endpoints on the same lines", () => {
    const { pairs, unpaired } = pairDfd3KindByEndpoints(
      [{ flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5), dfd3Kind: "data_flow" }],
      [{ flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5), dfd3Kind: "none" }],
    );
    expect(pairs).toEqual([{ gold: "data_flow", finding: "none" }]);
    expect(unpaired).toBe(0);
  });

  it("does not pair on other endpoints or other lines, and counts the gold flow as unpaired", () => {
    const gold = { flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5), dfd3Kind: "none" as const };
    expect(pairDfd3KindByEndpoints([gold], [{ flowEndpoints: endpoints("api", "acme"), evidenceLocations: at(5) }])).toEqual({ pairs: [], unpaired: 1 });
    expect(pairDfd3KindByEndpoints([gold], [{ flowEndpoints: endpoints("service", "other"), evidenceLocations: at(5) }]).unpaired).toBe(1);
    expect(pairDfd3KindByEndpoints([gold], [{ flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(9) }]).unpaired).toBe(1);
    expect(pairDfd3KindByEndpoints([gold], [{ evidenceLocations: at(5) }]).unpaired).toBe(1);
  });

  it("skips gold flows that assert no kind and pairs each scanner flow once", () => {
    const finding = { flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5), dfd3Kind: "data_flow" as const };
    const { pairs, unpaired } = pairDfd3KindByEndpoints(
      [
        { flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5) },
        { flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5), dfd3Kind: "data_flow" },
        { flowEndpoints: endpoints("service", "acme"), evidenceLocations: at(5), dfd3Kind: "none" },
      ],
      [finding],
    );
    expect(pairs).toEqual([{ gold: "data_flow", finding: "data_flow" }]);
    expect(unpaired).toBe(1);
  });

  it("reports a confusion matrix and the unpaired count", () => {
    const score = computeDfd3KindMetric(
      [
        { gold: "data_flow", finding: "data_flow" },
        { gold: "none", finding: "data_flow" },
        { gold: "none", finding: "none" },
        { gold: "none", finding: undefined },
      ],
      true,
      2,
    );
    expect(score).toEqual({
      state: "computable",
      value: 0.5,
      numerator: 2,
      denominator: 4,
      confusion: { data_flow: { data_flow: 1 }, none: { data_flow: 1, none: 1, undeclared: 1 } },
      unpaired: 2,
    });
  });
});

function flowCase(id: string, line: number, dfd3Kind?: EvalCase["dfd3Kind"], extra: Partial<EvalCase> = {}): EvalCase {
  return {
    id,
    fixture: FIXTURE,
    layer: "data-flows",
    subject: { key: "flow:asset:service->third_party:saas_service" },
    evidence: { file_path: FILE, start_line: line, end_line: line },
    expected: { status: "positive", labels: ["api_call"] },
    rationale: "synthetic flow",
    flow_canonical: {
      identity_key: "flow:asset:service->third_party:saas_service",
      flow_type: "api_call",
      disposition_candidate: "graph_edge",
      endpoints: {
        source: { component_type: "asset", endpoint_key: "service", component_subtype: "service" },
        target: { component_type: "third_party", endpoint_key: "acme", component_subtype: "saas_service" },
      },
      data_categories: ["pd:EmailAddress"],
    },
    ...(dfd3Kind ? { dfd3Kind } : {}),
    ...extra,
  } as EvalCase;
}

function flowFinding(line: number, dfd3Kind: LayerFinding["dfd3Kind"], key = "flow:asset:service->third_party:saas_service"): LayerFinding {
  return {
    key,
    labels: ["data_transfer"],
    sourceFilePaths: [FILE],
    sourceLines: [{ file_path: FILE, start_line: line, end_line: line }],
    layer: "data-flows",
    flowEndpoints: {
      source: { componentType: "asset", endpointKey: "service", componentSubtype: "service" },
      target: { componentType: "third_party", endpointKey: "acme", componentSubtype: "saas_service" },
    },
    flowAssertion: { dataCategories: [] },
    ...(dfd3Kind ? { dfd3Kind } : {}),
  };
}

describe("evaluateCanonical DFD3 kind on the data-flows layer", () => {
  const flowScan = (findings: LayerFinding[]): FixtureScanResult => ({
    fixture: FIXTURE,
    findings,
    scannedFiles: [FILE],
    eligibilityLedgers: { "data-flows": createLayerLedger("data-flows", [layerOutcome(FILE, "successfully_processed")]) },
  });

  it("scores the kind of a flow that the strict matcher does not match (other data categories, other flow type)", () => {
    const cases = [flowCase("f1", 1, "data_flow"), flowCase("f2", 2, "none"), flowCase("f3", 3, "none"), flowCase("f4", 4)];
    const report = evaluateCanonical(cases, [
      flowScan([flowFinding(1, "data_flow"), flowFinding(2, "data_flow"), flowFinding(3, "none"), flowFinding(4, "data_flow")]),
    ]);
    expect(report.scores.recall).toBe(0);
    expect(report.scores.dfd3Kind).toEqual({
      state: "computable",
      value: 2 / 3,
      numerator: 2,
      denominator: 3,
      confusion: { data_flow: { data_flow: 1 }, none: { data_flow: 1, none: 1 } },
    });
  });

  it("counts a gold flow with no scanner flow on its endpoints as unpaired, not as wrong", () => {
    const report = evaluateCanonical([flowCase("f1", 1, "data_flow"), flowCase("f2", 2, "none")], [flowScan([flowFinding(1, "data_flow")])]);
    expect(report.scores.dfd3Kind).toMatchObject({ state: "computable", numerator: 1, denominator: 1, unpaired: 1 });
  });
});

describe("the DFD3 kind that the scanner gives a flow finding", () => {
  const comp = (id: string, type: string, subType: string): DetectedComponent =>
    ({ id, name: id, type, subType, confidence: 1, detectedFrom: [], sourceLocations: [], properties: {} }) as DetectedComponent;
  const byId = new Map([comp("a", "asset", "service"), comp("b", "asset", "api")].map((c) => [c.id, c]));
  const flow = (relationship: DetectedDataFlow["relationship"]): DetectedDataFlow => ({
    id: "f",
    sourceComponentId: "a",
    targetComponentId: "b",
    type: "api_call",
    confidence: 1,
    relationship,
    sourceLocation: { filePath: FILE, startLine: 1, endLine: 1 },
  });

  it("is none for a structural relationship and data_flow for communication", () => {
    for (const relationship of ["uses_in_process", "exposes", "depends_on", "provisions"] as const) {
      expect(toDataFlowLayerFinding(flow(relationship), byId).dfd3Kind).toBe("none");
    }
    for (const relationship of ["invokes", "queries", "publishes", "interacts"] as const) {
      expect(toDataFlowLayerFinding(flow(relationship), byId).dfd3Kind).toBe("data_flow");
    }
  });
});
