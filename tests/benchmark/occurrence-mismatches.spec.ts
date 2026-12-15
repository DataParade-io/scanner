import fs from "fs";
import path from "path";

import { OCCURRENCE_MISMATCH_SCHEMA, validateOccurrenceMismatchFile, type OccurrenceMismatch } from "./occurrence-mismatches";

function mismatch(overrides: Partial<OccurrenceMismatch> = {}): OccurrenceMismatch {
  return {
    id: "discourse/pd:EmailAddress#app/models/user.rb:12/false_positive",
    packet: "discourse",
    kind: "false_positive",
    cause: "no_label_at_location",
    concept: "pd:EmailAddress",
    location: { file_path: "app/models/user.rb", start_line: 12, end_line: 12 },
    line_text: "has_many :user_emails",
    match: "signal",
    label: null,
    near: [],
    root_cause: null,
    note: "",
    action: null,
    ...overrides,
  };
}

function file(mismatches: OccurrenceMismatch[]) {
  return { schema: OCCURRENCE_MISMATCH_SCHEMA, mismatches };
}

describe("validateOccurrenceMismatchFile", () => {
  it("accepts an unclassified file and a classified mismatch with a note", () => {
    expect(validateOccurrenceMismatchFile(file([mismatch()]))).toEqual([]);
    const classified = mismatch({ root_cause: "label_missing", action: "label_fix", note: "app/models/user.rb:12 reads the user's emails." });
    expect(validateOccurrenceMismatchFile(file([classified]))).toEqual([]);
  });

  it("rejects another schema, a half-filled classification and a missing note", () => {
    expect(validateOccurrenceMismatchFile({ schema: "component-mismatches/1", mismatches: [] })).toEqual([
      `schema must be ${OCCURRENCE_MISMATCH_SCHEMA}`,
    ]);
    expect(validateOccurrenceMismatchFile(file([mismatch({ root_cause: "label_missing" })]))).toHaveLength(2);
    expect(validateOccurrenceMismatchFile(file([mismatch({ root_cause: "label_missing", action: "label_fix" })]))).toEqual([
      "discourse/pd:EmailAddress#app/models/user.rb:12/false_positive: a classified mismatch needs a note",
    ]);
  });

  it("rejects a scanner-side cause with a label fix and duplicate ids", () => {
    const wrong = mismatch({ root_cause: "scanner_false_positive", action: "label_fix", note: "x" });
    expect(validateOccurrenceMismatchFile(file([wrong, wrong]))).toEqual([
      "discourse/pd:EmailAddress#app/models/user.rb:12/false_positive: scanner_false_positive cannot take label_fix",
      "discourse/pd:EmailAddress#app/models/user.rb:12/false_positive: listed twice",
      "discourse/pd:EmailAddress#app/models/user.rb:12/false_positive: scanner_false_positive cannot take label_fix",
    ]);
  });
});

describe("committed occurrence mismatch files", () => {
  const dir = path.join(__dirname, "history/mismatches/occurrences");

  it("are valid, name an existing run record, and add up to the run's totals", () => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      expect(validateOccurrenceMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        const record = JSON.parse(fs.readFileSync(path.join(dir, "..", "..", "runs", content.run_record), "utf8"));
        expect(record.metrics.occurrences_gold).toBe(content.totals.gold);
        expect(record.metrics.occurrences_predicted).toBe(content.totals.predicted);
      }
      const misses = content.mismatches.filter((m: OccurrenceMismatch) => m.kind === "miss").length;
      const falsePositives = content.mismatches.filter((m: OccurrenceMismatch) => m.kind === "false_positive").length;
      expect(misses).toBe(content.totals.gold - content.totals.matched);
      expect(falsePositives).toBe(content.totals.predicted - content.totals.predicted_matched);
      expect(content.matched).toHaveLength(content.totals.matched);
    }
  });
});
