import fs from "fs";
import path from "path";

import type { BoundaryReport } from "./boundary-report";
import {
  BOUNDARY_MISMATCH_SCHEMA,
  boundaryMismatches,
  STRIDE_MISMATCH_SCHEMA,
  strideMismatches,
  validateLabelReportMismatchFile,
  type LabelReportMismatch,
} from "./label-report-mismatches";
import type { StrideReport } from "./stride-report";

const boundaryReport = {
  packets: [
    {
      repoKey: "ntfy",
      commit: "c",
      score: {
        outcomes: [
          { id: "ntfy-db", type: "element_boundary", subject_key: "asset:database", expected: "data_store", predicted: "data_store", hit: true },
          { id: "ntfy-stripe", type: "element_boundary", subject_key: "third_party:stripe", expected: "third_party", predicted: null, hit: false, cause: "element_missing" },
        ],
      },
    },
  ],
} as unknown as BoundaryReport;

const strideReport = {
  packets: [
    {
      repoKey: "ntfy",
      commit: "c",
      score: {
        outcomes: [
          { id: "ntfy-api-d", subject_key: "asset:api", category: "D", expected_status: "mitigated", predicted_status: "unknown", hit: false, cause: "left_unknown" },
        ],
        unlabeledDecisions: [{ key: "asset:database", category: "T", status: "mitigated" }],
      },
    },
  ],
} as unknown as StrideReport;

describe("label report mismatches", () => {
  it("lists missed boundary labels with the report's cause", () => {
    const { mismatches, totals } = boundaryMismatches(boundaryReport);
    expect(totals).toEqual({ labels: 2, hits: 1, misses: 1, unlabeled_decisions: 0 });
    expect(mismatches).toEqual([
      expect.objectContaining({ id: "ntfy/ntfy-stripe/miss", cause: "element_missing", expected: "third_party", predicted: null, root_cause: null }),
    ]);
  });

  it("lists missed STRIDE labels and scanner decisions without a label", () => {
    const { mismatches, totals } = strideMismatches(strideReport);
    expect(totals).toEqual({ labels: 1, hits: 0, misses: 1, unlabeled_decisions: 1 });
    expect(mismatches.map((m) => [m.id, m.kind, m.cause])).toEqual([
      ["ntfy/ntfy-api-d/miss", "miss", "left_unknown"],
      ["ntfy/asset:database#T/unlabeled", "unlabeled_decision", "no_label"],
    ]);
  });

  it("validates a filled-in file", () => {
    const entry: LabelReportMismatch = {
      id: "ntfy/ntfy-stripe/miss",
      packet: "ntfy",
      kind: "miss",
      cause: "element_missing",
      label_id: "ntfy-stripe",
      subject_key: "third_party:stripe",
      category: null,
      expected: "third_party",
      predicted: null,
      root_cause: null,
      note: "",
      action: null,
    };
    const file = { schema: BOUNDARY_MISMATCH_SCHEMA, mismatches: [entry] };
    expect(validateLabelReportMismatchFile(file)).toEqual([]);
    expect(validateLabelReportMismatchFile({ ...file, mismatches: [{ ...entry, root_cause: "scanner_miss" }] })).toEqual([
      "ntfy/ntfy-stripe/miss: root_cause and action must be set together",
      "ntfy/ntfy-stripe/miss: a classified mismatch needs a note",
    ]);
    expect(validateLabelReportMismatchFile({ schema: "x", mismatches: [] })).toHaveLength(1);
  });
});

describe("committed boundary and STRIDE mismatch files", () => {
  const dir = path.join(__dirname, "history/mismatches");

  it("are valid and name an existing run record", () => {
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && (f.includes("-boundaries-") || f.includes("-stride-")))) {
      const content = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (content.schema !== BOUNDARY_MISMATCH_SCHEMA && content.schema !== STRIDE_MISMATCH_SCHEMA) continue;
      expect(validateLabelReportMismatchFile(content)).toEqual([]);
      if (content.run_record) {
        expect(fs.existsSync(path.join(dir, "..", "runs", content.run_record))).toBe(true);
      }
      expect(content.mismatches.filter((m: LabelReportMismatch) => m.kind === "miss")).toHaveLength(content.totals.misses);
    }
  });
});
