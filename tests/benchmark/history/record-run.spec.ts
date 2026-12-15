import fs from "fs";
import os from "os";
import path from "path";

import { chartableRecords, loadRunRecords, renderCsv } from "./print-history";
import {
  boundaryMetrics,
  buildRunRecord,
  hashFiles,
  historyRunsDir,
  runRecordFilename,
  scorecardMetrics,
  strideMetrics,
  thirdPartyMetrics,
  validateRunRecord,
  writeRunRecord,
} from "./record-run";

const SHA = "a032fe0d0123456789abcdef0123456789abcdef";

const thirdParty = {
  totals: {
    goldVendors: 234,
    predictedVendors: 99,
    recall: 0.38,
    certainRecall: 0.417,
    vendorRecall: 0.393,
    precision: 0.929,
    missesByCause: { no_sdk_mapping: 44, raw_http_missed: 98, provenance_wrong: 3 },
  },
};

function record() {
  return buildRunRecord({
    eval: "third-party",
    set: "benchmark",
    recordedAt: "2026-12-12T15:04:05.678Z",
    scannerCommit: SHA,
    dirty: false,
    source: "run",
    metrics: thirdPartyMetrics(thirdParty),
  });
}

describe("run record", () => {
  it("builds a valid record with flat numeric metrics", () => {
    const r = record();
    expect(validateRunRecord(r)).toEqual([]);
    expect(r.schema).toBe("eval-run/1");
    expect(r.recorded_at).toBe("2026-12-12T15:04:05.678Z");
    expect(Object.keys(r.metrics).sort()).toEqual(
      ["certain_recall", "gold", "no_sdk_mapping", "precision", "predicted", "provenance_wrong", "raw_http_missed", "recall", "vendor_recall"],
    );
    for (const value of Object.values(r.metrics)) expect(typeof value).toBe("number");
  });

  it("drops null and non-finite metrics, and rejects bad records", () => {
    const r = buildRunRecord({ ...{ eval: "stride", set: "benchmark", scannerCommit: SHA, dirty: true, source: "run" }, recordedAt: new Date(0), metrics: { a: 1, b: null, c: NaN, d: undefined } } as never);
    expect(r.metrics).toEqual({ a: 1 });
    expect(validateRunRecord({ ...r, metrics: { a: "1" } })).not.toEqual([]);
    expect(validateRunRecord({ ...r, scanner_commit: "abc" })).not.toEqual([]);
    expect(validateRunRecord({ ...r, extra: 1 })).not.toEqual([]);
  });

  it("names the file from the date, eval, set and short sha", () => {
    expect(runRecordFilename(record())).toBe("20261212T150405Z-third-party-benchmark-a032fe0d.json");
    expect(runRecordFilename(record())).toBe(runRecordFilename(record()));
  });

  it("writes the record and reads it back, and prints it as CSV sorted by date", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-run-"));
    try {
      const later = buildRunRecord({ eval: "third-party", set: "benchmark", recordedAt: "2026-12-13T00:00:00Z", scannerCommit: SHA, dirty: true, source: "reconstructed", metrics: { recall: 0.4, gold: 234 } });
      writeRunRecord(later, dir);
      const first = writeRunRecord(record(), dir);
      expect(path.basename(first)).toBe("20261212T150405Z-third-party-benchmark-a032fe0d.json");
      const loaded = loadRunRecords(dir);
      expect(loaded).toHaveLength(2);
      const lines = renderCsv(loaded).split("\n");
      expect(lines[0].startsWith("recorded_at,commit,dirty,source,")).toBe(true);
      expect(lines[1].startsWith("2026-12-12")).toBe(true);
      expect(lines[2].startsWith("2026-12-13")).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves the new fields null unless given, and checks them", () => {
    const r = record();
    expect(r).toMatchObject({ labels_hash: null, rules_hash: null, packets: null, duration_s: null, failed_packets: null });
    const full = buildRunRecord({ eval: "stride", set: "benchmark", recordedAt: new Date(0), scannerCommit: SHA, dirty: false, source: "run", metrics: { a: 1 }, stats: { labels_hash: "a".repeat(64), rules_hash: "b".repeat(64), packets: 3, duration_s: 1.5, failed_packets: { count: 1, keys: ["x"] } } });
    expect(validateRunRecord(full)).toEqual([]);
    expect(validateRunRecord({ ...full, labels_hash: "abc" })).not.toEqual([]);
    expect(validateRunRecord({ ...full, failed_packets: { count: -1 } })).not.toEqual([]);
    const { packets: _omitted, ...withoutPackets } = full;
    expect(validateRunRecord(withoutPackets)).not.toEqual([]);
  });

  it("hashes files by sorted relative path and content", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-hash-"));
    try {
      fs.writeFileSync(path.join(dir, "a.yaml"), "a");
      fs.writeFileSync(path.join(dir, "b.yaml"), "b");
      const one = hashFiles([path.join(dir, "b.yaml"), path.join(dir, "a.yaml")], dir);
      expect(one).toMatch(/^[0-9a-f]{64}$/);
      expect(hashFiles([path.join(dir, "a.yaml"), path.join(dir, "b.yaml"), path.join(dir, "missing.yaml")], dir)).toBe(one);
      fs.writeFileSync(path.join(dir, "b.yaml"), "changed");
      expect(hashFiles([path.join(dir, "a.yaml"), path.join(dir, "b.yaml")], dir)).not.toBe(one);
      expect(hashFiles([path.join(dir, "missing.yaml")], dir)).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves dirty records out of charts unless asked", () => {
    const clean = record();
    const dirty = { ...record(), dirty: true };
    expect(chartableRecords([clean, dirty], false)).toEqual([clean]);
    expect(chartableRecords([clean, dirty], true)).toHaveLength(2);
  });

  it("extracts headline metrics for the other evals", () => {
    const metric = (value: number | null, denominator: number, state = "computable") => ({ state, value, denominator });
    const sc = scorecardMetrics({
      layers: {
        occurrences: { computability: { metrics: { recall: metric(0.8, 61), precision: metric(0.02, 2968) } } },
        components: { computability: { metrics: { recall: metric(null, 0, "migration_incomplete_or_not_ready"), precision: metric(0.35, 177) } } },
      },
    });
    expect(sc).toEqual({ occurrences_recall: 0.8, occurrences_gold: 61, occurrences_precision: 0.02, occurrences_predicted: 2968, components_precision: 0.35, components_predicted: 177 });
    expect(
      boundaryMetrics({ totals: { elements: { labels: 27, hits: 26, accuracy: 0.96 }, flows: { labels: 23, hits: 20, accuracy: 0.87, falsePositives: 0, falseNegatives: 2, recall: 0.91, precision: 1 } } }),
    ).toMatchObject({ element_labels: 27, flow_precision: 1, flow_false_negatives: 2 });
    expect(strideMetrics({ totals: { labels: 36, hits: 34, decided: 34, recall: 0.94, precision: 1, unlabeledDecisions: 62 } })).toMatchObject({ recall: 0.94, unlabeled_decisions: 62 });
    expect(
      strideMetrics({
        totals: {
          labels: 36, hits: 10, decided: 10, recall: 0.28, precision: 1, unlabeledDecisions: 90,
          decisions: 100, labelledDecisionShare: 0.1, precisionLower: 0.1, precisionUpper: 1,
        },
      }),
    ).toMatchObject({ decisions: 100, labelled_decision_share: 0.1, precision_lower: 0.1, precision_upper: 1 });
  });

  it("has only valid records in the committed history", () => {
    expect(() => loadRunRecords(historyRunsDir(path.resolve(__dirname, ".."))))
      .not.toThrow();
  });
});
