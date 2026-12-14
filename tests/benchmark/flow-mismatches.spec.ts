import fs from "fs";
import path from "path";

import { FLOW_MISMATCH_SCHEMA, validateFlowMismatchFile, type FlowMismatch } from "./flow-mismatches";
import { developmentSetName, resolveDefaultBenchmarkRoot } from "./paths";

function mismatch(overrides: Partial<FlowMismatch> = {}): FlowMismatch {
  return {
    id: "saas-starter/saas-starter-checkout/miss",
    packet: "saas-starter",
    kind: "miss",
    cause: "no_flow_at_location",
    label: null,
    scanner: null,
    near: [],
    root_cause: null,
    note: "",
    action: null,
    ...overrides,
  };
}

function file(mismatches: FlowMismatch[]) {
  return { schema: FLOW_MISMATCH_SCHEMA, mismatches };
}

describe("validateFlowMismatchFile", () => {
  it("accepts an unclassified file and a classified mismatch with a note", () => {
    expect(validateFlowMismatchFile(file([mismatch()]))).toEqual([]);
    const classified = mismatch({ root_cause: "scanner_miss", action: "scanner_fix", note: "lib/payments/stripe.ts:40 SDK call not read." });
    expect(validateFlowMismatchFile(file([classified]))).toEqual([]);
  });

  it("rejects a half-filled classification, a missing note, an unknown cause and duplicate ids", () => {
    expect(validateFlowMismatchFile(file([mismatch({ root_cause: "label_wrong" })]))).toHaveLength(2);
    expect(validateFlowMismatchFile(file([mismatch({ root_cause: "label_wrong", action: "label_fix" })]))).toEqual([
      "saas-starter/saas-starter-checkout/miss: a classified mismatch needs a note",
    ]);
    expect(validateFlowMismatchFile(file([mismatch({ root_cause: "nonsense" as never, action: "none", note: "x" })]))).toEqual([
      "saas-starter/saas-starter-checkout/miss: unknown root_cause nonsense",
    ]);
    expect(validateFlowMismatchFile(file([mismatch(), mismatch()]))).toEqual(["saas-starter/saas-starter-checkout/miss: listed twice"]);
  });

  it("rejects another schema", () => {
    expect(validateFlowMismatchFile({ schema: "component-mismatches/1", mismatches: [] })).toEqual([`schema must be ${FLOW_MISMATCH_SCHEMA}`]);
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

describe("committed flow mismatch files", () => {
  const dir = path.join(__dirname, "history/mismatches");

  it("are valid, name an existing run record, and add up to the run's totals", () => {
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f.includes("-scorecard-"))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (content.schema !== FLOW_MISMATCH_SCHEMA) continue;
      expect(validateFlowMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        expect(fs.existsSync(path.join(dir, "..", "runs", content.run_record))).toBe(true);
      }
      const misses = content.mismatches.filter((m: FlowMismatch) => m.kind === "miss").length;
      const falsePositives = content.mismatches.filter((m: FlowMismatch) => m.kind === "false_positive").length;
      expect(misses).toBe(content.totals.gold - content.totals.matched);
      expect(falsePositives).toBe(content.totals.predicted - content.totals.predicted_matched);
      expect(content.matched).toHaveLength(content.totals.matched);
    }
  });
});
