import fs from "fs";
import os from "os";
import path from "path";

import { computeDfd3KindMetric } from "../../../src/eval/canonical/dfd3-kind-metrics";
import { layerOutcome } from "../../../src/ingest/eligibility";
import { evaluateCanonical } from "../../eval/canonical/evaluate-fixture";
import { createLayerLedger } from "../../eval/eligibility/types";
import type { EvalCase, FixtureScanResult, LayerFinding } from "../../eval/types";
import { mergeAttributeScores } from "../../benchmark/scorecard-vector";
import { parseAnnotationRecords } from "../../benchmark/manifest";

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
    expect(score).toEqual({ state: "computable", value: 1 / 3, numerator: 1, denominator: 3 });
  });

  it("is not asserted when no gold asserts a kind, and not declared when the scanner gives none", () => {
    expect(computeDfd3KindMetric([{ finding: "process" }], true).state).toBe("not_asserted_by_gold");
    expect(computeDfd3KindMetric([{ gold: "data_flow" }], false)).toEqual({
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
    expect(report.scores.dfd3Kind).toEqual({ state: "computable", value: 0.5, numerator: 1, denominator: 2 });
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
  });

  it("rejects a kind from the other layer, unknown fields and other layers", () => {
    expect(load("components", "{ dfd3_kind: data_flow }")).toThrow(/not a components kind/);
    expect(load("data_flows", "{ dfd3_kind: process }")).toThrow(/not a data_flows kind/);
    expect(load("components", "{ dfd3_kind: process, other: 1 }")).toThrow(/Unknown field/);
    expect(load("occurrences", "{ dfd3_kind: process }")).toThrow(/only supported on the components and data_flows/);
  });
});
