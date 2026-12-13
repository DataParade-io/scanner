/**
 * Vendor-level third-party report (DATAP-895): scan each materialized packet that has
 * `annotations/third_parties.yaml`, then score the scanner's third-party components
 * against the labels. Diagnostic only; not part of the four-layer scorecard.
 */
import fs from "fs";
import path from "path";

import {
  createDefaultScanConfiguration,
  scan,
} from "../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../src/core/types/component";
import { normalizeEvalPath } from "../../src/eval/path";
import { componentIdentity } from "../eval/layers/components/adapter";
import { loadBenchmarkManifest } from "./manifest";
import {
  assertMaterialized,
  getBenchmarkRoot,
  getReposMetadataRoot,
  listBenchmarkRepoKeys,
} from "./run-benchmark";
import { type Interval, macroAverage, wilsonInterval } from "./report-stats";
import type { BenchmarkManifest, ReviewState } from "./schema";
import {
  isInManifestScope,
  loadThirdPartyLabels,
  type PredictedVendor,
  scoreThirdPartyVendors,
  type ThirdPartyLabelsFile,
  type ThirdPartyScore,
  type ThirdPartyVendorLabel,
  type VendorMissCause,
} from "./third-party-labels";

export const THIRD_PARTY_REPORT_VERSION = "third-party-report/1";

/** Packets whose key starts with this are scanner fixtures, not real repositories. */
export const FIXTURE_PACKET_PREFIX = "scanner-fixtures";

export function isFixturePacket(repoKey: string): boolean {
  return repoKey.startsWith(FIXTURE_PACKET_PREFIX);
}

export interface MismatchEvidence {
  /** Label records of the gold vendors that missed, by subject key. */
  labels: Record<string, ThirdPartyVendorLabel>;
  /** In-scope locations of the scanner's reports, by component key, for every key a mismatch involves. */
  predicted: Record<string, { file_path: string; line: number }[]>;
}

export interface ThirdPartyPacketRow {
  repoKey: string;
  commit: string;
  score: ThirdPartyScore;
  /**
   * The same scan scored with the definition from before declared-only findings: every finding
   * counts as a call. For the before and after comparison only; the report's headline is `score`.
   */
  scoreAsCalled?: ThirdPartyScore;
  /** Where the labels and the scanner point for each mismatch. Used by the mismatch file; left out of the report. */
  mismatchEvidence?: MismatchEvidence;
  /** Set by buildThirdPartyReport, so the counts survive when the vendor lists are left out. */
  counts?: { falsePositives: number; declaredOnly: number; declaredOnlyReported: number; cdnFalsePositives?: number };
}

export interface DeclaredOnlyMetric {
  /** Labels of vendors that are declared only (`sends_data: false`). */
  gold: number;
  /** Of those, the vendors the scanner reports as declared only. */
  matched: number;
  /** Declared-only findings of vendors that have no label. */
  notInGold: number;
  /** Declared-only findings of vendors whose label says they send data: a miss of the sends-data recall, listed apart. */
  sendsDataGold: number;
  /** matched / gold. */
  recall: number | null;
  /** matched / (matched + notInGold). */
  precision: number | null;
  recallInterval: Interval | null;
  precisionInterval: Interval | null;
}

export type ThirdPartyTotals = Omit<ThirdPartyScore, "misses" | "falsePositives" | "declaredOnly" | "declaredOnlyFindings" | "cdn"> & {
  declaredOnly: number;
  declaredOnlyReported: number;
  /** Predicted vendors that are gold, the numerator of precision. */
  truePositives: number;
  /** Public CDN predictions (`cdn: true`), counted in the rows above, and the ones that have no label. */
  cdn: { predicted: number; falsePositives: number };
  /** Declared-only metric: labels of vendors that are declared only, and the scanner's declared-only findings. */
  declaredOnlyMetric: DeclaredOnlyMetric;
  /** The headline rates under the old definition (declared-only findings counted as calls). Null when the rows carry no such score. */
  asCalled: { hits: number; recall: number | null; predictedVendors: number; truePositives: number; precision: number | null; precisionInterval: Interval | null; recallInterval: Interval | null } | null;
  /** Wilson 95% intervals of the pooled rates. */
  recallInterval: Interval | null;
  certainRecallInterval: Interval | null;
  precisionInterval: Interval | null;
  /** Mean of the per-packet recalls, each packet with gold vendors counting once. */
  macroRecall: number | null;
  macroPackets: number;
  packetCount: number;
};

export interface ThirdPartyReport {
  version: string;
  reviewStates: ReviewState[];
  /** True when the per-vendor miss and false positive lists were left out of this report. */
  vendorListsOmitted?: boolean;
  /** Every packet, fixtures included. */
  packets: ThirdPartyPacketRow[];
  /** The "All" row: real repositories only. */
  totals: ThirdPartyTotals;
  /** The "All incl. fixtures" row. */
  totalsInclFixtures: ThirdPartyTotals;
}

export function predictedVendorsFromComponents(components: DetectedComponent[]): PredictedVendor[] {
  return components
    .filter((component) => component.type === "third_party")
    .map((component) => ({
      key: componentIdentity(component),
      locations: component.sourceLocations.map((location) => ({
        file_path: normalizeEvalPath(location.filePath),
        line: location.startLine ?? 1,
      })),
      ...(component.declaredOnly === true ? { declaredOnly: true } : {}),
      ...(component.cdn === true ? { cdn: true } : {}),
    }));
}

/** Packets with a third_parties.yaml file. */
export function listThirdPartyPackets(benchmarkRoot?: string): string[] {
  return listBenchmarkRepoKeys(benchmarkRoot).filter((key) =>
    fs.existsSync(path.join(getReposMetadataRoot(benchmarkRoot), key, "annotations", "third_parties.yaml")),
  );
}

/** Problems with a packet's labels against its pinned clone: missing files and lines past the end. */
export function checkLabelsAgainstClone(labels: ThirdPartyLabelsFile, cloneRoot: string): string[] {
  const problems: string[] = [];
  const lineCounts = new Map<string, number | null>();
  const lines = (file: string) => {
    if (!lineCounts.has(file)) {
      const full = path.join(cloneRoot, file);
      lineCounts.set(file, fs.existsSync(full) ? fs.readFileSync(full, "utf8").split("\n").length : null);
    }
    return lineCounts.get(file)!;
  };
  for (const vendor of labels.vendors) {
    const { manifest, imports, call_sites } = vendor.provenance;
    for (const loc of [...manifest, ...imports, ...call_sites]) {
      const count = lines(loc.file_path);
      if (count === null) {
        problems.push(`${vendor.subject_key}: ${loc.file_path} is not in the clone`);
      } else if (loc.line > count) {
        problems.push(`${vendor.subject_key}: ${loc.file_path}:${loc.line} is past the end (${count} lines)`);
      }
    }
  }
  return problems;
}

function collectMismatchEvidence(
  labels: ThirdPartyLabelsFile,
  predictions: PredictedVendor[],
  manifest: BenchmarkManifest,
  score: ThirdPartyScore,
): MismatchEvidence {
  const byKey = new Map(labels.vendors.map((vendor) => [vendor.subject_key, vendor]));
  const evidence: MismatchEvidence = { labels: {}, predicted: {} };
  const wanted = new Set<string>(score.falsePositives);
  for (const miss of score.misses) {
    const label = byKey.get(miss.subject_key);
    if (!label) continue;
    evidence.labels[miss.subject_key] = label;
    if (miss.cause === "provenance_wrong") {
      for (const key of [label.subject_key, ...(label.aliases ?? [])]) wanted.add(key);
    }
  }
  for (const prediction of predictions) {
    if (!wanted.has(prediction.key)) continue;
    const inScope = prediction.locations.filter((loc) => isInManifestScope(loc.file_path, manifest));
    if (inScope.length === 0) continue;
    const list = (evidence.predicted[prediction.key] ??= []);
    for (const loc of inScope) {
      if (!list.some((known) => known.file_path === loc.file_path && known.line === loc.line)) list.push(loc);
    }
  }
  return evidence;
}

export async function runThirdPartyPacket(
  repoKey: string,
  options: { benchmarkRoot?: string; reviewStates?: ReviewState[] } = {},
): Promise<ThirdPartyPacketRow> {
  const repoDir = path.join(getReposMetadataRoot(options.benchmarkRoot), repoKey);
  const manifest = loadBenchmarkManifest(repoDir);
  const labels = loadThirdPartyLabels(repoDir);
  if (!labels) {
    throw new Error(`${repoKey} has no annotations/third_parties.yaml`);
  }
  const cloneRoot = assertMaterialized(repoKey, options.benchmarkRoot);
  const problems = checkLabelsAgainstClone(labels, cloneRoot);
  if (problems.length > 0) {
    throw new Error(`${repoKey} labels do not match the clone:\n  ${problems.join("\n  ")}`);
  }
  const { scanResult } = await scan(cloneRoot, createDefaultScanConfiguration({ enableAiInference: false }));
  const predictions = predictedVendorsFromComponents(scanResult.components);
  const score = scoreThirdPartyVendors(labels, predictions, manifest, {
    reviewStates: options.reviewStates,
  });
  const scoreAsCalled = scoreThirdPartyVendors(labels, predictions, manifest, {
    reviewStates: options.reviewStates,
    declaredOnlyAsCalled: true,
  });
  return { repoKey, commit: manifest.commit, score, scoreAsCalled, mismatchEvidence: collectMismatchEvidence(labels, predictions, manifest, score) };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function buildTotals(rows: ThirdPartyPacketRow[]): ThirdPartyTotals {
  const sum = (pick: (score: ThirdPartyScore) => number) => rows.reduce((total, row) => total + pick(row.score), 0);
  const goldVendors = sum((s) => s.goldVendors);
  const predictedVendors = sum((s) => s.predictedVendors);
  const hits = sum((s) => s.hits);
  const vendorHits = sum((s) => s.vendorHits);
  const certainGoldVendors = sum((s) => s.certainGoldVendors);
  const certainHits = sum((s) => s.certainHits);
  const truePositives = sum((s) => s.predictedVendors - s.falsePositives.length);
  const causes: VendorMissCause[] = ["no_sdk_mapping", "raw_http_missed", "provenance_wrong"];
  const missesByCause = Object.fromEntries(
    causes.map((cause) => [cause, sum((s) => s.missesByCause[cause])]),
  ) as Record<VendorMissCause, number>;
  const macroRows = rows.filter((row) => row.score.goldVendors > 0);
  const declaredGold = sum((s) => s.declaredOnly.length);
  const declaredMatched = sum((s) => s.declaredOnlyFindings.matched.length);
  const declaredNotInGold = sum((s) => s.declaredOnlyFindings.notInGold.length);
  const declaredOnlyMetric: DeclaredOnlyMetric = {
    gold: declaredGold,
    matched: declaredMatched,
    notInGold: declaredNotInGold,
    sendsDataGold: sum((s) => s.declaredOnlyFindings.sendsDataGold.length),
    recall: rate(declaredMatched, declaredGold),
    precision: rate(declaredMatched, declaredMatched + declaredNotInGold),
    recallInterval: wilsonInterval(declaredMatched, declaredGold),
    precisionInterval: wilsonInterval(declaredMatched, declaredMatched + declaredNotInGold),
  };
  let asCalled: ThirdPartyTotals["asCalled"] = null;
  if (rows.length > 0 && rows.every((row) => row.scoreAsCalled)) {
    const sumOld = (pick: (score: ThirdPartyScore) => number) => rows.reduce((total, row) => total + pick(row.scoreAsCalled!), 0);
    const oldHits = sumOld((s) => s.hits);
    const oldPredicted = sumOld((s) => s.predictedVendors);
    const oldTruePositives = sumOld((s) => s.predictedVendors - s.falsePositives.length);
    asCalled = {
      hits: oldHits,
      recall: rate(oldHits, goldVendors),
      recallInterval: wilsonInterval(oldHits, goldVendors),
      predictedVendors: oldPredicted,
      truePositives: oldTruePositives,
      precision: rate(oldTruePositives, oldPredicted),
      precisionInterval: wilsonInterval(oldTruePositives, oldPredicted),
    };
  }
  return {
    goldVendors,
    predictedVendors,
    hits,
    vendorHits,
    recall: rate(hits, goldVendors),
    certainGoldVendors,
    certainHits,
    certainRecall: rate(certainHits, certainGoldVendors),
    vendorRecall: rate(vendorHits, goldVendors),
    precision: rate(truePositives, predictedVendors),
    missesByCause,
    declaredOnly: sum((s) => s.declaredOnly.length),
    declaredOnlyReported: sum((s) => s.declaredOnly.filter((d) => d.reported).length),
    truePositives,
    cdn: { predicted: sum((s) => s.cdn.predicted), falsePositives: rows.reduce((total, row) => total + (row.counts?.cdnFalsePositives ?? row.score.cdn.falsePositives.length), 0) },
    declaredOnlyMetric,
    asCalled,
    recallInterval: wilsonInterval(hits, goldVendors),
    certainRecallInterval: wilsonInterval(certainHits, certainGoldVendors),
    precisionInterval: wilsonInterval(truePositives, predictedVendors),
    macroRecall: macroAverage(macroRows.map((row) => row.score.recall)),
    macroPackets: macroRows.length,
    packetCount: rows.length,
  };
}

export function buildThirdPartyReport(
  rows: ThirdPartyPacketRow[],
  reviewStates: ReviewState[],
  options: { omitVendorLists?: boolean } = {},
): ThirdPartyReport {
  const totals = buildTotals(rows.filter((row) => !isFixturePacket(row.repoKey)));
  const totalsInclFixtures = buildTotals(rows);
  const packets = rows.map(({ mismatchEvidence: _evidence, scoreAsCalled: _asCalled, ...row }) => {
    const counts = {
      falsePositives: row.score.falsePositives.length,
      declaredOnly: row.score.declaredOnly.length,
      declaredOnlyReported: row.score.declaredOnly.filter((d) => d.reported).length,
      cdnFalsePositives: row.score.cdn.falsePositives.length,
    };
    if (!options.omitVendorLists) return { ...row, counts };
    return {
      ...row,
      counts,
      score: {
        ...row.score,
        misses: [],
        falsePositives: [],
        declaredOnly: [],
        declaredOnlyFindings: { matched: [], notInGold: [], sendsDataGold: [] },
        cdn: { predicted: row.score.cdn.predicted, falsePositives: [] },
      },
    };
  });
  return {
    version: THIRD_PARTY_REPORT_VERSION,
    reviewStates,
    ...(options.omitVendorLists ? { vendorListsOmitted: true } : {}),
    packets,
    totals,
    totalsInclFixtures,
  };
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function pctInterval(interval: Interval | null): string {
  return interval === null ? "" : ` [${(interval.lower * 100).toFixed(1)}-${(interval.upper * 100).toFixed(1)}]`;
}

/** A rate with its count, and the Wilson interval when asked: `38.0% (89/234) [32.0-44.4]`. */
function rateCell(value: number | null, numerator: number, denominator: number, interval?: Interval | null): string {
  return value === null ? "n/a" : `${pct(value)} (${numerator}/${denominator})${interval ? pctInterval(interval) : ""}`;
}

const TABLE_HEADER = [
  "| Packet | Gold | Predicted | Recall | Certain recall | Vendor recall | Precision | No SDK mapping | Raw HTTP missed | Provenance wrong | Declared only (reported) |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
];

function packetRow(row: ThirdPartyPacketRow): string {
  const s = row.score;
  const declaredOnly = row.counts?.declaredOnly ?? s.declaredOnly.length;
  const declaredOnlyReported = row.counts?.declaredOnlyReported ?? s.declaredOnly.filter((d) => d.reported).length;
  return (
    `| ${row.repoKey} | ${s.goldVendors} | ${s.predictedVendors} | ${rateCell(s.recall, s.hits, s.goldVendors)} | ` +
    `${rateCell(s.certainRecall, s.certainHits, s.certainGoldVendors)} | ${rateCell(s.vendorRecall, s.vendorHits, s.goldVendors)} | ` +
    `${rateCell(s.precision, s.predictedVendors - (row.counts?.falsePositives ?? s.falsePositives.length), s.predictedVendors)} | ` +
    `${s.missesByCause.no_sdk_mapping} | ${s.missesByCause.raw_http_missed} | ${s.missesByCause.provenance_wrong} | ` +
    `${declaredOnly} (${declaredOnlyReported}) |`
  );
}

function totalsRow(label: string, t: ThirdPartyTotals): string {
  return (
    `| **${label}** | ${t.goldVendors} | ${t.predictedVendors} | ${rateCell(t.recall, t.hits, t.goldVendors, t.recallInterval)} | ` +
    `${rateCell(t.certainRecall, t.certainHits, t.certainGoldVendors, t.certainRecallInterval)} | ${rateCell(t.vendorRecall, t.vendorHits, t.goldVendors)} | ` +
    `${rateCell(t.precision, t.truePositives, t.predictedVendors, t.precisionInterval)} | ` +
    `${t.missesByCause.no_sdk_mapping} | ${t.missesByCause.raw_http_missed} | ${t.missesByCause.provenance_wrong} | ` +
    `${t.declaredOnly} (${t.declaredOnlyReported}) |`
  );
}

function declaredOnlyLines(t: ThirdPartyTotals): string[] {
  const d = t.declaredOnlyMetric;
  const lines = [
    `Public CDNs (\`cdn: true\`, counted in Predicted and Precision like any vendor): ${t.cdn.predicted} predicted, ${t.cdn.falsePositives} with no label. ` +
      `Precision without the unlabelled CDN predictions: ${rateCell(rate(t.truePositives, t.predictedVendors - t.cdn.falsePositives), t.truePositives, t.predictedVendors - t.cdn.falsePositives)}.`,
    "",
    `Declared-only metric: ${d.gold} labels say a vendor is declared only; the scanner reports ${rateCell(d.recall, d.matched, d.gold, d.recallInterval)} of them as declared only. ` +
      `${d.notInGold} declared-only findings have no label (precision ${rateCell(d.precision, d.matched, d.matched + d.notInGold, d.precisionInterval)}). ` +
      `${d.sendsDataGold} declared-only findings are vendors whose label says they send data: they stay misses above, and are not predictions.`,
  ];
  if (t.asCalled) {
    lines.push(
      `Old definition (declared-only findings counted as calls): recall ${rateCell(t.asCalled.recall, t.asCalled.hits, t.goldVendors, t.asCalled.recallInterval)}, ` +
        `precision ${rateCell(t.asCalled.precision, t.asCalled.truePositives, t.asCalled.predictedVendors, t.asCalled.precisionInterval)}.`,
    );
  }
  lines.push("");
  return lines;
}

export function renderThirdPartyReportMarkdown(report: ThirdPartyReport): string {
  const out: string[] = [];
  const real = report.packets.filter((row) => !isFixturePacket(row.repoKey));
  const fixtures = report.packets.filter((row) => isFixturePacket(row.repoKey));
  out.push("# Third-party vendor report");
  out.push("");
  out.push(
    `Version \`${report.version}\`. Review states counted: ${report.reviewStates.join(", ")}. ` +
      "Recall counts a vendor only when the scanner reports it at a labelled manifest entry, import or call site; " +
      "vendor recall counts it wherever it is reported; certain recall leaves out labels marked uncertain. Precision is vendor level, over in-scope predictions. " +
      "Declared-only findings (a manifest names the vendor, no call was found) are not predictions: they are left out of precision and scored apart, in the declared-only metric below the table. A declared-only finding of a vendor whose label says it sends data stays a miss. " +
      "Rates show their counts. On the All rows, recall, certain recall and precision also show the Wilson 95% interval in square brackets, in percent. " +
      `The All row counts real repositories only; packets whose key starts with \`${FIXTURE_PACKET_PREFIX}\` are scanner fixtures and are listed apart.`,
  );
  out.push("");
  out.push(...TABLE_HEADER);
  for (const row of real) out.push(packetRow(row));
  out.push(totalsRow("All", report.totals));
  out.push("");
  const t = report.totals;
  out.push(...declaredOnlyLines(t));
  out.push(
    `Macro recall (mean of the per-repo recalls, ${t.macroPackets} repos with gold vendors, each counted once): ${pct(t.macroRecall)}. ` +
      `Pooled recall over the same repos: ${pct(t.recall)}.`,
  );
  out.push("");
  if (fixtures.length > 0) {
    out.push("## Scanner fixtures");
    out.push("");
    out.push(...TABLE_HEADER);
    for (const row of fixtures) out.push(packetRow(row));
    out.push(totalsRow("All incl. fixtures", report.totalsInclFixtures));
    out.push("");
    out.push(...declaredOnlyLines(report.totalsInclFixtures));
    out.push(`Macro recall including fixtures (${report.totalsInclFixtures.macroPackets} packets): ${pct(report.totalsInclFixtures.macroRecall)}.`);
    out.push("");
  }
  if (report.vendorListsOmitted) {
    out.push("Per-vendor miss and false positive lists are left out of this report.");
    out.push("");
    return `${out.join("\n").trimEnd()}\n`;
  }
  out.push("## Misses and false positives");
  out.push("");
  for (const row of report.packets) {
    const s = row.score;
    if (s.misses.length === 0 && s.falsePositives.length === 0) {
      continue;
    }
    out.push(`### ${row.repoKey}`);
    out.push("");
    for (const miss of s.misses) {
      out.push(`- miss \`${miss.subject_key}\` (${miss.route}): ${miss.cause}${miss.uncertain ? ", label uncertain" : ""}`);
    }
    for (const key of s.falsePositives) {
      out.push(`- false positive \`${key}\``);
    }
    out.push("");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function writeThirdPartyReport(report: ThirdPartyReport, benchmarkRoot?: string) {
  const dir = path.join(getBenchmarkRoot(benchmarkRoot), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "third-party-vendors.json");
  const markdownPath = path.join(dir, "third-party-vendors.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, renderThirdPartyReportMarkdown(report));
  return { jsonPath, markdownPath };
}
