import fs from "fs";
import path from "path";

import { COMPONENT_MISMATCH_SCHEMA, validateComponentMismatchFile, type ComponentMismatch } from "./component-mismatches";
import { DATA_ITEM_MISMATCH_SUFFIX } from "./data-item-mismatches";

function mismatch(overrides: Partial<ComponentMismatch> = {}): ComponentMismatch {
  return {
    id: "vgs-django/vgs-django-database-pii/miss",
    packet: "vgs-django",
    kind: "miss",
    cause: "no_finding_at_location",
    identity_key: "asset:database",
    label: null,
    scanner: null,
    near: [],
    root_cause: null,
    note: "",
    action: null,
    ...overrides,
  };
}

function file(mismatches: ComponentMismatch[]) {
  return { schema: COMPONENT_MISMATCH_SCHEMA, mismatches };
}

describe("validateComponentMismatchFile", () => {
  it("accepts an unclassified file", () => {
    expect(validateComponentMismatchFile(file([mismatch()]))).toEqual([]);
  });

  it("accepts a classified mismatch with a note", () => {
    const classified = mismatch({ root_cause: "identity_model", action: "scorer_fix", note: "app/models.py:4 same vendor, other subtype." });
    expect(validateComponentMismatchFile(file([classified]))).toEqual([]);
  });

  it("rejects a half-filled classification, a missing note and an unknown cause", () => {
    expect(validateComponentMismatchFile(file([mismatch({ root_cause: "label_wrong" })]))).toHaveLength(2);
    expect(validateComponentMismatchFile(file([mismatch({ root_cause: "label_wrong", action: "label_fix" })]))).toEqual([
      "vgs-django/vgs-django-database-pii/miss: a classified mismatch needs a note",
    ]);
    expect(
      validateComponentMismatchFile(file([mismatch({ root_cause: "nonsense" as never, action: "none", note: "x" })])),
    ).toEqual(["vgs-django/vgs-django-database-pii/miss: unknown root_cause nonsense"]);
  });

  it("rejects a scanner-side cause with a label fix and duplicate ids", () => {
    const wrong = mismatch({ root_cause: "scanner_miss", action: "label_fix", note: "x" });
    expect(validateComponentMismatchFile(file([wrong, wrong]))).toEqual([
      "vgs-django/vgs-django-database-pii/miss: scanner_miss cannot take label_fix",
      "vgs-django/vgs-django-database-pii/miss: listed twice",
      "vgs-django/vgs-django-database-pii/miss: scanner_miss cannot take label_fix",
    ]);
  });
});

describe("committed component mismatch files", () => {
  const dir = path.join(__dirname, "history/mismatches");

  it("are valid, name an existing run record, and add up to the run's totals", () => {
    for (const name of fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json") && f.includes("-scorecard-") && !f.endsWith(DATA_ITEM_MISMATCH_SUFFIX))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (content.schema !== COMPONENT_MISMATCH_SCHEMA) continue;
      expect(validateComponentMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        expect(fs.existsSync(path.join(dir, "..", "runs", content.run_record))).toBe(true);
      }
      const misses = content.mismatches.filter((m: ComponentMismatch) => m.kind === "miss").length;
      const falsePositives = content.mismatches.filter((m: ComponentMismatch) => m.kind === "false_positive").length;
      expect(misses).toBe(content.totals.gold - content.totals.matched);
      expect(falsePositives).toBe(content.totals.predicted - content.totals.predicted_matched);
      expect(content.matched).toHaveLength(content.totals.matched);
    }
  });
});
