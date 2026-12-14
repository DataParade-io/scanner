import fs from "fs";
import path from "path";

import { STRIDE_MISMATCH_SCHEMA, strideMismatches, validateStrideMismatchFile, type StrideMismatch } from "./stride-mismatches";
import type { StrideReport } from "./stride-report";

const report = {
  packets: [
    {
      repoKey: "ntfy",
      commit: "c",
      score: {
        outcomes: [
          { id: "ntfy-api-d", subject_key: "asset:api", category: "D", expected_status: "mitigated", predicted_status: "unknown", hit: false, cause: "left_unknown" },
          { id: "ntfy-api-s", subject_key: "asset:api", category: "S", expected_status: "mitigated", predicted_status: "mitigated", hit: true },
        ],
        unlabeledDecisions: [{ key: "asset:database", category: "T", status: "mitigated" }],
      },
    },
  ],
} as unknown as StrideReport;

function entry(overrides: Partial<StrideMismatch> = {}): StrideMismatch {
  return {
    id: "ntfy/ntfy-api-d/miss",
    packet: "ntfy",
    kind: "miss",
    cause: "left_unknown",
    label_id: "ntfy-api-d",
    subject_key: "asset:api",
    category: "D",
    expected: "mitigated",
    predicted: "unknown",
    root_cause: null,
    note: "",
    action: null,
    ...overrides,
  };
}

describe("strideMismatches", () => {
  it("lists missed labels and scanner decisions without a label", () => {
    const { mismatches, totals } = strideMismatches(report);
    expect(totals).toEqual({ labels: 2, hits: 1, misses: 1, unlabeled_decisions: 1 });
    expect(mismatches.map((m) => [m.id, m.kind, m.cause])).toEqual([
      ["ntfy/ntfy-api-d/miss", "miss", "left_unknown"],
      ["ntfy/asset:database#T/unlabeled", "unlabeled_decision", "no_label"],
    ]);
  });
});

describe("validateStrideMismatchFile", () => {
  it("accepts an unclassified file and rejects a half-filled classification", () => {
    const file = { schema: STRIDE_MISMATCH_SCHEMA, mismatches: [entry()] };
    expect(validateStrideMismatchFile(file)).toEqual([]);
    expect(validateStrideMismatchFile({ ...file, mismatches: [entry({ root_cause: "scanner_miss" })] })).toEqual([
      "ntfy/ntfy-api-d/miss: root_cause and action must be set together",
      "ntfy/ntfy-api-d/miss: a classified mismatch needs a note",
    ]);
    expect(validateStrideMismatchFile({ schema: "x", mismatches: [] })).toEqual([`schema must be ${STRIDE_MISMATCH_SCHEMA}`]);
  });
});

describe("committed STRIDE mismatch files", () => {
  const dir = path.join(__dirname, "history/mismatches");

  it("are valid, name an existing run record, and add up to the run's totals", () => {
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f.includes("-stride-"))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (content.schema !== STRIDE_MISMATCH_SCHEMA) continue;
      expect(validateStrideMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        expect(fs.existsSync(path.join(dir, "..", "runs", content.run_record))).toBe(true);
      }
      expect(content.mismatches.filter((m: StrideMismatch) => m.kind === "miss")).toHaveLength(content.totals.misses);
      expect(content.mismatches.filter((m: StrideMismatch) => m.kind === "unlabeled_decision")).toHaveLength(content.totals.unlabeled_decisions);
    }
  });
});

describe("strideMismatches with the matched labels", () => {
  it("lists hits as matched, and a scanner-side root cause cannot take label_fix", () => {
    const { matched } = strideMismatches(report);
    expect(matched).toEqual([
      { packet: "ntfy", label_id: "ntfy-api-s", subject_key: "asset:api", category: "S", status: "mitigated", evidence_file_match: false },
    ]);
    const file = { schema: STRIDE_MISMATCH_SCHEMA, mismatches: [entry({ root_cause: "scanner_miss", action: "label_fix", note: "n" })] };
    expect(validateStrideMismatchFile(file)).toEqual(["ntfy/ntfy-api-d/miss: scanner_miss cannot take label_fix"]);
  });
});
