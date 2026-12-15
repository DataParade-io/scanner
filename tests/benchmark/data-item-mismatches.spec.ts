import fs from "fs";
import path from "path";

import {
  DATA_ITEM_MISMATCH_SCHEMA,
  DATA_ITEM_MISMATCH_SUFFIX,
  dataItemMismatchFileName,
  validateDataItemMismatchFile,
  type DataItemMismatch,
} from "./data-item-mismatches";

function mismatch(overrides: Partial<DataItemMismatch> = {}): DataItemMismatch {
  return {
    id: "spring-petclinic/data_item:pd:Name/false_positive",
    packet: "spring-petclinic",
    kind: "false_positive",
    cause: "negative_gold_at_location",
    identity_key: "data_item:pd:Name",
    label: null,
    scanner: null,
    near: [],
    root_cause: null,
    note: "",
    action: null,
    ...overrides,
  };
}

function file(mismatches: DataItemMismatch[]) {
  return { schema: DATA_ITEM_MISMATCH_SCHEMA, mismatches };
}

describe("validateDataItemMismatchFile", () => {
  it("accepts an unclassified file and a classified mismatch with a note", () => {
    expect(validateDataItemMismatchFile(file([mismatch()]))).toEqual([]);
    const classified = mismatch({
      root_cause: "scanner_false_positive",
      action: "scanner_fix",
      note: "NamedEntity.java:33 is the name of a pet.",
      wrong_category: "scanner",
    });
    expect(validateDataItemMismatchFile(file([classified]))).toEqual([]);
  });

  it("rejects a half-filled classification, a missing note and a scanner cause with a label fix", () => {
    expect(validateDataItemMismatchFile(file([mismatch({ root_cause: "label_missing" })]))).toHaveLength(2);
    expect(validateDataItemMismatchFile(file([mismatch({ root_cause: "label_missing", action: "label_fix" })]))).toEqual([
      "spring-petclinic/data_item:pd:Name/false_positive: a classified mismatch needs a note",
    ]);
    expect(validateDataItemMismatchFile(file([mismatch({ root_cause: "scanner_false_positive", action: "label_fix", note: "x" })]))).toEqual([
      "spring-petclinic/data_item:pd:Name/false_positive: scanner_false_positive cannot take label_fix",
    ]);
  });

  it("ties a wrong category to the side that has it, and rejects duplicate ids", () => {
    const labelSide = mismatch({ root_cause: "label_missing", action: "label_fix", note: "x", wrong_category: "label" });
    expect(validateDataItemMismatchFile(file([labelSide]))).toEqual([
      "spring-petclinic/data_item:pd:Name/false_positive: wrong_category label needs root_cause label_wrong",
    ]);
    const twice = mismatch();
    expect(validateDataItemMismatchFile(file([twice, twice]))).toEqual(["spring-petclinic/data_item:pd:Name/false_positive: listed twice"]);
  });

  it("names the file after the run record with its own suffix", () => {
    expect(dataItemMismatchFileName("/x/runs/20261214T000000Z-scorecard-benchmark-abc.json", "unused.json")).toBe(
      `20261214T000000Z-scorecard-benchmark-abc${DATA_ITEM_MISMATCH_SUFFIX}`,
    );
  });
});

describe("committed data-item mismatch files", () => {
  const dir = path.join(__dirname, "history/mismatches");

  it("are valid, name an existing run record, and add up to the run's totals", () => {
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(DATA_ITEM_MISMATCH_SUFFIX))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      expect(validateDataItemMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        expect(fs.existsSync(path.join(dir, "..", "runs", content.run_record))).toBe(true);
        const run = JSON.parse(fs.readFileSync(path.join(dir, "..", "runs", content.run_record), "utf8"));
        expect(run.metrics.data_items_gold).toBe(content.totals.gold);
        expect(run.metrics.data_items_predicted).toBe(content.totals.predicted);
      }
      const misses = content.mismatches.filter((m: DataItemMismatch) => m.kind === "miss").length;
      const falsePositives = content.mismatches.filter((m: DataItemMismatch) => m.kind === "false_positive").length;
      expect(misses).toBe(content.totals.gold - content.totals.matched);
      expect(falsePositives).toBe(content.totals.predicted - content.totals.predicted_matched);
      expect(content.matched).toHaveLength(content.totals.matched);
    }
  });
});
