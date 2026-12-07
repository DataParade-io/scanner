/**
 * STRIDE label report (DATAP-977): scan each materialized packet that has
 * `annotations/stride.yaml`, compute STRIDE threats the way the CLI does (one set per
 * component from the flows to and from it, one set per flow), and score them against the
 * labels. Diagnostic only; not part of the four-layer scorecard.
 *
 * Packets come from two folders: corpus packets in repos/ that have a stride.yaml, and
 * STRIDE-only packets in stride-packets/ (for example a deliberately vulnerable example app).
 * STRIDE-only packets have no four-layer gold, so they stay out of the corpus, its digests
 * and `materialize --all`.
 */
import fs from "fs";
import path from "path";

import { createDefaultScanConfiguration, scan } from "../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../src/core/types/component";
import type { DetectedDataFlow } from "../../src/core/types/data-flow";
import { componentScannerIdentityKey } from "../../src/eval/canonical/scanner/components";
import { dataFlowScannerIdentityKey } from "../../src/eval/canonical/scanner/data-flows";
import { normalizeEvalPath } from "../../src/eval/path";
import {
  type ElementThreat,
  isStructuralFlowForStride,
  strideComponentKind,
  strideThreatsForComponent,
  strideThreatsForFlow,
} from "../../src/threats/stride";
import { loadBenchmarkManifest } from "./manifest";
import { getBenchmarkRoot, getCacheRoot, getReposMetadataRoot, listBenchmarkRepoKeys } from "./run-benchmark";
import type { ReviewState } from "./schema";
import { validateMaterializedRepo } from "./validate-materialization";
import {
  loadStrideLabels,
  type PredictedStrideElement,
  STRIDE_CATEGORIES,
  type StrideLabelsFile,
  type StrideMissCause,
  type StrideScore,
  scoreStrideLabels,
} from "./stride-labels";

export const STRIDE_REPORT_VERSION = "stride-report/1";

export interface StridePacketRow {
  repoKey: string;
  commit: string;
  score: StrideScore;
}

export interface StrideReport {
  version: string;
  reviewStates: ReviewState[];
  packets: StridePacketRow[];
  totals: Omit<StrideScore, "outcomes" | "unlabeledDecisions"> & { unlabeledDecisions: number };
}

function threatEvidence(threat: ElementThreat) {
  return (threat.evidence ?? []).map((e) => ({ file_path: normalizeEvalPath(e.filePath), line: e.line }));
}

/** Every component and data flow of a scan with its STRIDE threats, keyed like the eval layers. */
export function predictedStrideElements(
  components: DetectedComponent[],
  dataFlows: DetectedDataFlow[],
): PredictedStrideElement[] {
  const componentsById = new Map(components.map((c) => [c.id, c]));
  const out: PredictedStrideElement[] = [];
  for (const component of components) {
    const kind = strideComponentKind(component);
    if (!kind) continue;
    const flows = dataFlows.filter((f) => f.sourceComponentId === component.id || f.targetComponentId === component.id);
    out.push({
      key: componentScannerIdentityKey(component),
      kind,
      threats: strideThreatsForComponent(component, flows).map((t) => ({
        category: t.category,
        status: t.status,
        evidence: threatEvidence(t),
      })),
    });
  }
  for (const flow of dataFlows) {
    if (isStructuralFlowForStride(flow)) continue;
    out.push({
      key: dataFlowScannerIdentityKey(flow, componentsById),
      kind: "data_flow",
      threats: strideThreatsForFlow(flow).map((t) => ({ category: t.category, status: t.status, evidence: threatEvidence(t) })),
    });
  }
  return out;
}

export function getStridePacketsRoot(benchmarkRoot?: string): string {
  return path.join(getBenchmarkRoot(benchmarkRoot), "stride-packets");
}

/** The folder of a packet: a corpus packet in repos/, else a STRIDE-only packet in stride-packets/. */
export function stridePacketDir(repoKey: string, benchmarkRoot?: string): string {
  const corpus = path.join(getReposMetadataRoot(benchmarkRoot), repoKey);
  if (fs.existsSync(corpus)) return corpus;
  const strideOnly = path.join(getStridePacketsRoot(benchmarkRoot), repoKey);
  if (fs.existsSync(strideOnly)) return strideOnly;
  throw new Error(`Unknown packet '${repoKey}' (not in repos/ or stride-packets/)`);
}

/** Packets with an annotations/stride.yaml file, from repos/ and stride-packets/. */
export function listStridePackets(benchmarkRoot?: string): string[] {
  const hasLabels = (dir: string) => fs.existsSync(path.join(dir, "annotations", "stride.yaml"));
  const corpus = listBenchmarkRepoKeys(benchmarkRoot).filter((key) =>
    hasLabels(path.join(getReposMetadataRoot(benchmarkRoot), key)),
  );
  const strideRoot = getStridePacketsRoot(benchmarkRoot);
  const strideOnly = fs.existsSync(strideRoot)
    ? fs
        .readdirSync(strideRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && hasLabels(path.join(strideRoot, entry.name)))
        .map((entry) => entry.name)
    : [];
  return [...new Set([...corpus, ...strideOnly])].sort();
}

/** The validated clone of a packet at its pinned commit (`pnpm run benchmark:materialize <key>`). */
export function strideCloneRoot(repoKey: string, benchmarkRoot?: string): string {
  const manifest = loadBenchmarkManifest(stridePacketDir(repoKey, benchmarkRoot));
  const clone = path.join(getCacheRoot(benchmarkRoot), `${repoKey}@${manifest.commit}`);
  if (!fs.existsSync(clone)) {
    throw new Error(`${repoKey} is not materialized at ${clone}; run pnpm run benchmark:materialize -- ${repoKey}`);
  }
  validateMaterializedRepo(repoKey, clone, manifest);
  return clone;
}

/** Problems with a packet's labels against its pinned clone: missing files and lines past the end. */
export function checkStrideLabelsAgainstClone(labels: StrideLabelsFile, cloneRoot: string): string[] {
  const problems: string[] = [];
  const lineCounts = new Map<string, number | null>();
  for (const label of labels.labels) {
    for (const loc of label.evidence) {
      if (!lineCounts.has(loc.file_path)) {
        const full = path.join(cloneRoot, loc.file_path);
        lineCounts.set(loc.file_path, fs.existsSync(full) ? fs.readFileSync(full, "utf8").split("\n").length : null);
      }
      const count = lineCounts.get(loc.file_path)!;
      if (count === null) problems.push(`${label.id}: ${loc.file_path} is not in the clone`);
      else if (loc.line > count) problems.push(`${label.id}: ${loc.file_path}:${loc.line} is past the end (${count} lines)`);
    }
  }
  return problems;
}

/** Scan a materialized packet and return its STRIDE elements (also used to show labelers the scanner's keys). */
export async function scanStrideElements(repoKey: string, benchmarkRoot?: string): Promise<PredictedStrideElement[]> {
  const cloneRoot = strideCloneRoot(repoKey, benchmarkRoot);
  const { scanResult } = await scan(cloneRoot, createDefaultScanConfiguration({ enableAiInference: false }));
  return predictedStrideElements(scanResult.components, scanResult.dataFlows);
}

export async function runStridePacket(
  repoKey: string,
  options: { benchmarkRoot?: string; reviewStates?: ReviewState[] } = {},
): Promise<StridePacketRow> {
  const repoDir = stridePacketDir(repoKey, options.benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  const labels = loadStrideLabels(repoDir);
  if (!labels) throw new Error(`${repoKey} has no annotations/stride.yaml`);
  const cloneRoot = strideCloneRoot(repoKey, options.benchmarkRoot);
  const problems = checkStrideLabelsAgainstClone(labels, cloneRoot);
  if (problems.length > 0) throw new Error(`${repoKey} labels do not match the clone:\n  ${problems.join("\n  ")}`);
  const predicted = await scanStrideElements(repoKey, options.benchmarkRoot);
  return { repoKey, commit: manifest.commit, score: scoreStrideLabels(labels, predicted, { reviewStates: options.reviewStates }) };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export function buildStrideReport(rows: StridePacketRow[], reviewStates: ReviewState[]): StrideReport {
  const sum = (pick: (s: StrideScore) => number) => rows.reduce((total, row) => total + pick(row.score), 0);
  const causes: StrideMissCause[] = ["element_missing", "category_not_applied", "left_unknown", "wrong_status"];
  const byCategory: Record<string, { labels: number; hits: number }> = {};
  for (const category of STRIDE_CATEGORIES) {
    const labels = sum((s) => s.byCategory[category]?.labels ?? 0);
    if (labels > 0) byCategory[category] = { labels, hits: sum((s) => s.byCategory[category]?.hits ?? 0) };
  }
  const labels = sum((s) => s.labels);
  const hits = sum((s) => s.hits);
  const decided = sum((s) => s.decided);
  return {
    version: STRIDE_REPORT_VERSION,
    reviewStates,
    packets: rows,
    totals: {
      labels,
      hits,
      decided,
      recall: rate(hits, labels),
      precision: rate(hits, decided),
      missesByCause: Object.fromEntries(causes.map((c) => [c, sum((s) => s.missesByCause[c])])) as Record<StrideMissCause, number>,
      byCategory,
      unlabeledDecisions: sum((s) => s.unlabeledDecisions.length),
    },
  };
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

export function renderStrideReportMarkdown(report: StrideReport): string {
  const out: string[] = [];
  out.push("# STRIDE label report");
  out.push("");
  out.push(
    `Version \`${report.version}\`. Review states counted: ${report.reviewStates.join(", ")}. ` +
      "A label is a hit when the scanner gives the element and category the labelled status. " +
      "Recall is hits over labels; precision is hits over labels where the scanner decided a status. " +
      "Labels are definite cases only, not exhaustive, so scanner decisions without a label are listed, not scored.",
  );
  out.push("");
  out.push("| Packet | Labels | Hits | Recall | Decided | Precision | Element missing | Category not applied | Left unknown | Wrong status | Unlabeled decisions |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const row = (name: string, s: Omit<StrideScore, "outcomes" | "unlabeledDecisions">, unlabeled: number) =>
    `| ${name} | ${s.labels} | ${s.hits} | ${pct(s.recall)} | ${s.decided} | ${pct(s.precision)} | ` +
    `${s.missesByCause.element_missing} | ${s.missesByCause.category_not_applied} | ${s.missesByCause.left_unknown} | ` +
    `${s.missesByCause.wrong_status} | ${unlabeled} |`;
  for (const packet of report.packets) out.push(row(packet.repoKey, packet.score, packet.score.unlabeledDecisions.length));
  out.push(row("**All**", report.totals, report.totals.unlabeledDecisions));
  out.push("");
  out.push("## By category");
  out.push("");
  out.push("| Category | Labels | Hits | Recall |");
  out.push("| --- | ---: | ---: | ---: |");
  for (const [category, c] of Object.entries(report.totals.byCategory)) {
    out.push(`| ${category} | ${c.labels} | ${c.hits} | ${pct(rate(c.hits, c.labels))} |`);
  }
  out.push("");
  out.push("## Labels per packet");
  for (const packet of report.packets) {
    out.push("");
    out.push(`### ${packet.repoKey}`);
    out.push("");
    for (const o of packet.score.outcomes) {
      const got = o.predicted_status ?? "no element/category";
      out.push(
        `- ${o.hit ? "hit" : "miss"} \`${o.id}\` ${o.category} expected ${o.expected_status}, scanner ${got}` +
          (o.cause ? ` (${o.cause})` : "") +
          (o.hit && o.evidence_file_match === false ? " (scanner evidence in another file)" : ""),
      );
    }
    for (const d of packet.score.unlabeledDecisions) {
      out.push(`- unlabeled: scanner says \`${d.key}\` ${d.category} ${d.status}`);
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function writeStrideReport(report: StrideReport, benchmarkRoot?: string) {
  const dir = path.join(getBenchmarkRoot(benchmarkRoot), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "stride-labels.json");
  const markdownPath = path.join(dir, "stride-labels.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, renderStrideReportMarkdown(report));
  return { jsonPath, markdownPath };
}
