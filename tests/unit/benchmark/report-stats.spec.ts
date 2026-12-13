import { macroAverage, wilsonInterval } from "../../benchmark/report-stats";
import {
  buildThirdPartyReport,
  isFixturePacket,
  renderThirdPartyReportMarkdown,
  type ThirdPartyPacketRow,
} from "../../benchmark/third-party-report";
import { thirdPartyMetrics } from "../../benchmark/history/record-run";
import type { ThirdPartyScore } from "../../benchmark/third-party-labels";

function score(gold: number, hits: number, predicted: number, falsePositives: string[] = []): ThirdPartyScore {
  return {
    goldVendors: gold,
    predictedVendors: predicted,
    vendorHits: hits,
    hits,
    recall: gold === 0 ? null : hits / gold,
    vendorRecall: gold === 0 ? null : hits / gold,
    certainGoldVendors: gold,
    certainHits: hits,
    certainRecall: gold === 0 ? null : hits / gold,
    precision: predicted === 0 ? null : (predicted - falsePositives.length) / predicted,
    misses: [{ subject_key: "third_party:secret_vendor", route: "sdk", cause: "no_sdk_mapping", uncertain: false } as never],
    missesByCause: { no_sdk_mapping: gold - hits, raw_http_missed: 0, provenance_wrong: 0 },
    falsePositives,
    declaredOnly: [],
    declaredOnlyFindings: { matched: [], notInGold: [], sendsDataGold: [] },
    cdn: { predicted: 0, falsePositives: [] },
  };
}

const row = (repoKey: string, s: ThirdPartyScore): ThirdPartyPacketRow => ({ repoKey, commit: "c", score: s });

describe("wilsonInterval", () => {
  it("matches known values", () => {
    const a = wilsonInterval(10, 20)!;
    expect(a.lower).toBeCloseTo(0.2993, 3);
    expect(a.upper).toBeCloseTo(0.7007, 3);
    const b = wilsonInterval(89, 234)!;
    expect(b.lower).toBeCloseTo(0.3200, 2);
    expect(b.upper).toBeCloseTo(0.4447, 2);
  });
  it("stays inside 0 and 1 and is defined at the edges", () => {
    const zero = wilsonInterval(0, 10)!;
    expect(zero.lower).toBe(0);
    expect(zero.upper).toBeCloseTo(0.2775, 3);
    const all = wilsonInterval(10, 10)!;
    expect(all.upper).toBe(1);
    expect(all.lower).toBeCloseTo(0.7225, 3);
  });
  it("is null without trials", () => {
    expect(wilsonInterval(0, 0)).toBeNull();
  });
});

describe("macroAverage", () => {
  it("counts each value once and skips missing ones", () => {
    expect(macroAverage([0.5, 1, null])).toBe(0.75);
    expect(macroAverage([null])).toBeNull();
    expect(macroAverage([])).toBeNull();
  });
});

describe("third-party report totals", () => {
  const rows = [
    row("big-repo", score(100, 10, 20, ["a"])),
    row("small-repo", score(4, 4, 4)),
    row("scanner-fixtures-x", score(10, 10, 10)),
  ];

  it("keeps fixtures out of All and adds an All incl. fixtures row", () => {
    expect(isFixturePacket("scanner-fixtures-x")).toBe(true);
    const report = buildThirdPartyReport(rows, ["accepted"]);
    expect(report.totals.goldVendors).toBe(104);
    expect(report.totalsInclFixtures.goldVendors).toBe(114);
    expect(report.totals.recall).toBeCloseTo(14 / 104, 10);
    expect(report.totals.precision).toBeCloseTo(23 / 24, 10);
    const md = renderThirdPartyReportMarkdown(report);
    expect(md).toContain("| **All** | 104 |");
    expect(md).toContain("| **All incl. fixtures** | 114 |");
    expect(md.indexOf("## Scanner fixtures")).toBeLessThan(md.indexOf("| **All incl. fixtures**"));
    expect(md.indexOf("| **All** |")).toBeLessThan(md.indexOf("## Scanner fixtures"));
  });

  it("macro recall averages per-repo recalls, not pooled counts", () => {
    const report = buildThirdPartyReport(rows, ["accepted"]);
    expect(report.totals.macroRecall).toBeCloseTo((0.1 + 1) / 2, 10);
    expect(report.totals.macroPackets).toBe(2);
    expect(report.totalsInclFixtures.macroRecall).toBeCloseTo((0.1 + 1 + 1) / 3, 10);
  });

  it("shows intervals in the All row", () => {
    const md = renderThirdPartyReportMarkdown(buildThirdPartyReport(rows, ["accepted"]));
    const all = md.split("\n").find((l) => l.startsWith("| **All** |"))!;
    expect(all).toMatch(/13\.5% \(14\/104\) \[\d+\.\d-\d+\.\d\]/);
  });

  it("leaves out vendor lists when asked, keeping counts", () => {
    const report = buildThirdPartyReport(rows, ["accepted"], { omitVendorLists: true });
    const md = renderThirdPartyReportMarkdown(report);
    expect(md).not.toContain("secret_vendor");
    expect(md).not.toContain("## Misses and false positives");
    expect(JSON.stringify(report)).not.toContain("secret_vendor");
    expect(report.packets[0].counts?.falsePositives).toBe(1);
    expect(md).toContain("| big-repo | 100 | 20 |");
    expect(md).toContain("95.0% (19/20)");
    expect(renderThirdPartyReportMarkdown(buildThirdPartyReport(rows, ["accepted"]))).toContain("secret_vendor");
  });

  it("stores intervals, macro recall and fixtures-excluded numbers in the run metrics", () => {
    const m = thirdPartyMetrics(buildThirdPartyReport(rows, ["accepted"]));
    expect(m.gold).toBe(114);
    expect(m.real_gold).toBe(104);
    expect(m.real_recall).toBeCloseTo(14 / 104, 10);
    expect(m.real_recall_lower).toBeLessThan(m.real_recall);
    expect(m.real_recall_upper).toBeGreaterThan(m.real_recall);
    expect(m.real_macro_recall).toBeCloseTo(0.55, 10);
    expect(m.real_precision_lower).toBeDefined();
    expect(m.real_certain_recall_upper).toBeDefined();
  });

  it("scores declared-only findings apart, with the old definition beside the headline", () => {
    const withDeclared = (base: ThirdPartyScore): ThirdPartyPacketRow => ({
      repoKey: "declared-repo",
      commit: "c",
      score: {
        ...base,
        declaredOnly: [
          { subject_key: "third_party:mailgun", reported: true, declaredOnlyFound: true },
          { subject_key: "third_party:segment", reported: false, declaredOnlyFound: false },
        ],
        declaredOnlyFindings: { matched: ["third_party:mailgun"], notInGold: ["third_party:twilio", "third_party:aws"], sendsDataGold: ["third_party:sentry"] },
      },
      // under the old definition the three declared-only findings counted as predictions, and the two without a label as false positives
      scoreAsCalled: score(10, 9, 12, ["third_party:twilio", "third_party:aws"]),
    });
    const report = buildThirdPartyReport([withDeclared(score(10, 8, 10))], ["accepted"]);
    const d = report.totals.declaredOnlyMetric;
    expect(d).toMatchObject({ gold: 2, matched: 1, notInGold: 2, sendsDataGold: 1 });
    expect(d.recall).toBeCloseTo(0.5, 10);
    expect(d.precision).toBeCloseTo(1 / 3, 10);
    expect(report.totals.precision).toBeCloseTo(1, 10);
    expect(report.totals.asCalled).toMatchObject({ hits: 9, predictedVendors: 12, truePositives: 10 });
    expect(report.totals.asCalled!.precision).toBeCloseTo(10 / 12, 10);

    const md = renderThirdPartyReportMarkdown(report);
    expect(md).toContain("Declared-only metric: 2 labels");
    expect(md).toContain("Old definition (declared-only findings counted as calls)");

    const m = thirdPartyMetrics(report);
    expect(m.real_declared_only_gold).toBe(2);
    expect(m.real_declared_only_matched).toBe(1);
    expect(m.real_declared_only_not_in_gold).toBe(2);
    expect(m.real_declared_only_sends_data_gold).toBe(1);
    expect(m.real_declared_only_recall).toBeCloseTo(0.5, 10);
    expect(m.real_precision_as_called).toBeCloseTo(10 / 12, 10);
    expect(m.real_precision).toBeCloseTo(1, 10);
  });

  it("does not leak vendor names of declared-only findings when lists are left out", () => {
    const rowWithFindings: ThirdPartyPacketRow = {
      repoKey: "r",
      commit: "c",
      score: { ...score(2, 1, 1), declaredOnlyFindings: { matched: [], notInGold: ["third_party:secret_decl"], sendsDataGold: [] } },
    };
    const report = buildThirdPartyReport([rowWithFindings], ["accepted"], { omitVendorLists: true });
    expect(JSON.stringify(report)).not.toContain("secret_decl");
    expect(report.totals.declaredOnlyMetric.notInGold).toBe(1);
  });
});
