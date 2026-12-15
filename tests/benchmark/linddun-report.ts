/**
 * LINDDUN label report (DATAP-1070): scan each materialized packet that has `annotations/linddun.yaml`,
 * run the LINDDUN pass the way the CLI does (components and flows of the scan, plus the inferred boundary
 * graph), and score the categories per element against the labels. Diagnostic only; not part of the
 * four-layer scorecard.
 *
 * Packets come from the folders the STRIDE report reads: corpus packets in repos/ and STRIDE-only packets
 * in stride-packets/ (see stride-report.ts).
 */
import fs from "fs";
import path from "path";

import { inferBoundaries } from "../../src/boundaries/boundaries";
import { createDefaultScanConfiguration, scan } from "../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../src/core/types/component";
import type { DetectedDataFlow } from "../../src/core/types/data-flow";
import { componentScannerIdentityKey } from "../../src/eval/canonical/scanner/components";
import { linddunPass } from "../../src/threats/linddun";
import { boundaryFlowKey } from "./boundary-report";
import {
  DIAGRAM_KEY,
  emptyCategoryScore,
  LINDDUN_CATEGORIES,
  LINDDUN_LABELS_FILE,
  LINDDUN_MISS_CAUSES,
  type LinddunCategoryScore,
  type LinddunLabelsFile,
  type LinddunMissCause,
  type LinddunScore,
  loadLinddunLabels,
  type PredictedLinddunElement,
  rate,
  scoreLinddunLabels,
} from "./linddun-labels";
import { loadBenchmarkManifest } from "./manifest";
import { getBenchmarkRoot, getReposMetadataRoot, listBenchmarkRepoKeys } from "./run-benchmark";
import type { ReviewState } from "./schema";
import { getStridePacketsRoot, strideCloneRoot, stridePacketDir } from "./stride-report";

export const LINDDUN_REPORT_VERSION = "linddun-report/1";

export interface LinddunPacketRow {
  repoKey: string;
  commit: string;
  /** The headline score: labels with `uncertain: true` are left out. */
  score: LinddunScore;
  /** The same packet scored with the uncertain labels too. */
  scoreWithUncertain: LinddunScore;
}

export type LinddunTotals = Omit<LinddunScore, "outcomes" | "unlabeledDecisions"> & { unlabeledDecisions: number };

export interface LinddunReport {
  version: string;
  reviewStates: ReviewState[];
  packets: LinddunPacketRow[];
  /** Headline totals: uncertain labels left out. */
  totals: LinddunTotals;
  /** Totals with the uncertain labels counted too. */
  totalsWithUncertain: LinddunTotals;
}

/** Every element of a scan with the LINDDUN categories the pass puts on it, keyed like the boundary labels. */
export function predictedLinddunElements(components: DetectedComponent[], dataFlows: DetectedDataFlow[]): PredictedLinddunElement[] {
  const componentsById = new Map(components.map((c) => [c.id, c]));
  const flowsById = new Map(dataFlows.map((f) => [f.id, f]));
  const result = linddunPass({ components, dataFlows, boundaries: inferBoundaries(components) });
  const out: PredictedLinddunElement[] = [];
  /** Categories whose every threat on the element is only an interview question. */
  const interviewOnly = (threats: Array<{ category: string; interviewQuestion?: string }>): string[] =>
    [...new Set(threats.map((t) => t.category))].filter((category) =>
      threats.filter((t) => t.category === category).every((t) => t.interviewQuestion !== undefined),
    );
  for (const element of result.elements) {
    const categories = element.threats.map((t) => t.category);
    const interviewCategories = interviewOnly(element.threats);
    if (element.elementKind === "component") {
      const component = componentsById.get(element.elementId);
      if (component) out.push({ key: componentScannerIdentityKey(component), kind: element.frameworkElementKind, categories, interviewCategories });
    } else {
      const flow = flowsById.get(element.elementId);
      if (flow) out.push({ key: boundaryFlowKey(flow, componentsById), kind: "data_flow", categories, interviewCategories });
    }
  }
  if (result.diagramThreats.length > 0) {
    out.push({
      key: DIAGRAM_KEY,
      kind: "diagram",
      categories: result.diagramThreats.map((t) => t.category),
      interviewCategories: interviewOnly(result.diagramThreats),
    });
  }
  return out;
}

/** Packets with an annotations/linddun.yaml file, from repos/ and stride-packets/. */
export function listLinddunPackets(benchmarkRoot?: string): string[] {
  const hasLabels = (dir: string) => fs.existsSync(path.join(dir, "annotations", LINDDUN_LABELS_FILE));
  const corpus = listBenchmarkRepoKeys(benchmarkRoot).filter((key) => hasLabels(path.join(getReposMetadataRoot(benchmarkRoot), key)));
  const strideRoot = getStridePacketsRoot(benchmarkRoot);
  const strideOnly = fs.existsSync(strideRoot)
    ? fs
        .readdirSync(strideRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && hasLabels(path.join(strideRoot, entry.name)))
        .map((entry) => entry.name)
    : [];
  return [...new Set([...corpus, ...strideOnly])].sort();
}

/** Problems with a packet's labels against its pinned clone: missing files, lines past the end, scope files not in the clone. */
export function checkLinddunLabelsAgainstClone(labels: LinddunLabelsFile, cloneRoot: string): string[] {
  const problems: string[] = [];
  const lineCounts = new Map<string, number | null>();
  const count = (file: string) => {
    if (!lineCounts.has(file)) {
      const full = path.join(cloneRoot, file);
      lineCounts.set(file, fs.existsSync(full) ? fs.readFileSync(full, "utf8").split("\n").length : null);
    }
    return lineCounts.get(file)!;
  };
  for (const file of labels.scope_files) {
    if (count(file) === null) problems.push(`scope file ${file} is not in the clone`);
  }
  for (const label of labels.labels) {
    for (const loc of label.evidence) {
      const lines = count(loc.file_path);
      if (lines === null) problems.push(`${label.id}: ${loc.file_path} is not in the clone`);
      else if (loc.line > lines) problems.push(`${label.id}: ${loc.file_path}:${loc.line} is past the end (${lines} lines)`);
    }
  }
  return problems;
}

/** Scan a materialized packet and return its LINDDUN elements. */
export async function scanLinddunElements(repoKey: string, benchmarkRoot?: string): Promise<PredictedLinddunElement[]> {
  const cloneRoot = strideCloneRoot(repoKey, benchmarkRoot);
  const { scanResult } = await scan(cloneRoot, createDefaultScanConfiguration({ enableAiInference: false }));
  return predictedLinddunElements(scanResult.components, scanResult.dataFlows);
}

export async function runLinddunPacket(
  repoKey: string,
  options: { benchmarkRoot?: string; reviewStates?: ReviewState[] } = {},
): Promise<LinddunPacketRow> {
  const repoDir = stridePacketDir(repoKey, options.benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  const labels = loadLinddunLabels(repoDir);
  if (!labels) throw new Error(`${repoKey} has no annotations/${LINDDUN_LABELS_FILE}`);
  const cloneRoot = strideCloneRoot(repoKey, options.benchmarkRoot);
  const problems = checkLinddunLabelsAgainstClone(labels, cloneRoot);
  if (problems.length > 0) throw new Error(`${repoKey} labels do not match the clone:\n  ${problems.join("\n  ")}`);
  const predicted = await scanLinddunElements(repoKey, options.benchmarkRoot);
  return {
    repoKey,
    commit: manifest.commit,
    score: scoreLinddunLabels(labels, predicted, { reviewStates: options.reviewStates }),
    scoreWithUncertain: scoreLinddunLabels(labels, predicted, { reviewStates: options.reviewStates, includeUncertain: true }),
  };
}

export function categoryRates(c: LinddunCategoryScore) {
  return {
    recall: rate(c.hits, c.positives),
    precision: rate(c.hits, c.hits + c.falsePositives),
    negativePassRate: rate(c.negatives - c.falsePositives, c.negatives),
  };
}

function totalsOf(scores: LinddunScore[]): LinddunTotals {
  const sum = (pick: (s: LinddunScore) => number) => scores.reduce((total, score) => total + pick(score), 0);
  const byCategory: Record<string, LinddunCategoryScore> = {};
  for (const category of LINDDUN_CATEGORIES) {
    const c = emptyCategoryScore();
    for (const score of scores) {
      const p = score.byCategory[category];
      if (!p) continue;
      c.positives += p.positives;
      c.hits += p.hits;
      c.negatives += p.negatives;
      c.falsePositives += p.falsePositives;
      c.hitsEvidenced += p.hitsEvidenced;
      c.falsePositivesEvidenced += p.falsePositivesEvidenced;
    }
    if (c.positives + c.negatives > 0) byCategory[category] = c;
  }
  const positives = sum((s) => s.positives);
  const hits = sum((s) => s.hits);
  const negatives = sum((s) => s.negatives);
  const falsePositives = sum((s) => s.falsePositives);
  const hitsEvidenced = sum((s) => s.hitsEvidenced);
  const falsePositivesEvidenced = sum((s) => s.falsePositivesEvidenced);
  return {
    labels: sum((s) => s.labels),
    positives,
    hits,
    negatives,
    falsePositives,
    hitsEvidenced,
    falsePositivesEvidenced,
    recall: rate(hits, positives),
    precision: rate(hits, hits + falsePositives),
    recallEvidenced: rate(hitsEvidenced, positives),
    precisionEvidenced: rate(hitsEvidenced, hitsEvidenced + falsePositivesEvidenced),
    negativePassRate: rate(negatives - falsePositives, negatives),
    missesByCause: Object.fromEntries(LINDDUN_MISS_CAUSES.map((c) => [c, sum((s) => s.missesByCause[c])])) as Record<LinddunMissCause, number>,
    byCategory,
    unlabeledDecisions: sum((s) => s.unlabeledDecisions.length),
  };
}

export function buildLinddunReport(rows: LinddunPacketRow[], reviewStates: ReviewState[]): LinddunReport {
  return {
    version: LINDDUN_REPORT_VERSION,
    reviewStates,
    packets: rows,
    totals: totalsOf(rows.map((row) => row.score)),
    totalsWithUncertain: totalsOf(rows.map((row) => row.scoreWithUncertain)),
  };
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

export function renderLinddunReportMarkdown(report: LinddunReport): string {
  const out: string[] = [];
  out.push("# LINDDUN label report");
  out.push("");
  out.push(
    `Version \`${report.version}\`. Review states counted: ${report.reviewStates.join(", ")}. ` +
      "A label says one LINDDUN category of one element applies or does not apply. The scanner applies a category when its LINDDUN pass " +
      "puts a threat of that category on an element with the key (evidenced, or with an interview question). " +
      "Recall is hits over `applies` labels; precision is hits over labelled pairs the scanner applies; the negative pass rate is " +
      "`not_applicable` labels the scanner leaves out. Labels are definite cases only, so scanner decisions without a label are counted, not scored.",
  );
  out.push("");
  out.push(
    "| Packet | Labels | Applies | Hits | Recall | Not applicable | Wrongly applied | Precision | Element missing | Category not applied | Unlabelled decisions |",
  );
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const row = (name: string, s: LinddunTotals | LinddunScore, unlabeled: number) =>
    `| ${name} | ${s.labels} | ${s.positives} | ${s.hits} | ${pct(s.recall)} | ${s.negatives} | ${s.falsePositives} | ${pct(s.precision)} | ` +
    `${s.missesByCause.element_missing} | ${s.missesByCause.category_not_applied} | ${unlabeled} |`;
  for (const packet of report.packets) out.push(row(packet.repoKey, packet.score, packet.score.unlabeledDecisions.length));
  out.push(row("**All**", report.totals, report.totals.unlabeledDecisions));
  out.push("");
  out.push("## With and without");
  out.push("");
  out.push(
    "The headline leaves out labels with `uncertain: true`. The rows below show the same totals with them, and without the hits that rest only " +
      "on an interview question (U, Nr and Nc categories the scanner asks about and cannot evidence from code).",
  );
  out.push("");
  out.push("| Numbers | Labels | Applies | Recall | Precision | Not applicable | Negative pass rate |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  const variant = (name: string, t: LinddunTotals, evidenced: boolean) =>
    `| ${name} | ${t.labels} | ${t.positives} | ${pct(evidenced ? t.recallEvidenced : t.recall)} | ${pct(evidenced ? t.precisionEvidenced : t.precision)} | ${t.negatives} | ${pct(t.negativePassRate)} |`;
  out.push(variant("Headline (uncertain left out)", report.totals, false));
  out.push(variant("Headline, evidenced hits only", report.totals, true));
  out.push(variant("With uncertain labels", report.totalsWithUncertain, false));
  out.push(variant("With uncertain labels, evidenced hits only", report.totalsWithUncertain, true));
  out.push("");
  out.push("## By category");
  out.push("");
  out.push("| Category | Applies | Hits | Recall | Not applicable | Wrongly applied | Precision | Negative pass rate |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [category, c] of Object.entries(report.totals.byCategory)) {
    const r = categoryRates(c);
    out.push(
      `| ${category} | ${c.positives} | ${c.hits} | ${pct(r.recall)} | ${c.negatives} | ${c.falsePositives} | ${pct(r.precision)} | ${pct(r.negativePassRate)} |`,
    );
  }
  out.push("");
  out.push("## Labels per packet");
  for (const packet of report.packets) {
    out.push("");
    out.push(`### ${packet.repoKey}`);
    out.push("");
    for (const o of packet.score.outcomes) {
      const got = o.predicted_applies === null ? "no element" : o.predicted_applies ? "applies" : "not applied";
      out.push(`- ${o.outcome} \`${o.id}\` ${o.category} expected ${o.expected}, scanner ${got}`);
    }
    for (const d of packet.score.unlabeledDecisions) {
      out.push(`- unlabelled: scanner applies ${d.category} to \`${d.key}\``);
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function writeLinddunReport(report: LinddunReport, benchmarkRoot?: string) {
  const dir = path.join(getBenchmarkRoot(benchmarkRoot), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "linddun-labels.json");
  const markdownPath = path.join(dir, "linddun-labels.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, renderLinddunReportMarkdown(report));
  return { jsonPath, markdownPath };
}
