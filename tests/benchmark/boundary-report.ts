/**
 * Trust boundary label report (DATAP-913 step 5): scan each STRIDE packet that has
 * `annotations/boundaries.yaml`, infer trust boundaries, and score boundary assignment per
 * element and crossing detection per flow against the labels. Reuses the packets, clones and
 * label checks of the STRIDE report (DATAP-977). Diagnostic only; not part of the four-layer scorecard.
 */
import fs from "fs";
import path from "path";

import { inferTrustBoundaries, trustBoundaryCrossings, type TrustBoundaryKind } from "../../src/boundaries/trust-boundaries";
import type { DetectedComponent } from "../../src/core/types/component";
import type { DetectedDataFlow } from "../../src/core/types/data-flow";
import { createDefaultScanConfiguration, scan } from "../../src/core/pipeline/orchestrator";
import { componentScannerIdentityKey } from "../../src/eval/canonical/scanner/components";
import { dataFlowScannerIdentityKey } from "../../src/eval/canonical/scanner/data-flows";
import { loadBenchmarkManifest } from "./manifest";
import {
  type BoundaryLabelsFile,
  type BoundaryMissCause,
  type BoundaryScore,
  type PredictedBoundaries,
  loadBoundaryLabels,
  scoreBoundaryLabels,
} from "./boundary-labels";
import { getBenchmarkRoot, getReposMetadataRoot, listBenchmarkRepoKeys } from "./run-benchmark";
import type { ReviewState } from "./schema";
import { getStridePacketsRoot, stridePacketDir, strideCloneRoot } from "./stride-report";

export const BOUNDARY_REPORT_VERSION = "boundary-report/1";

export interface BoundaryPacketRow {
  repoKey: string;
  commit: string;
  score: BoundaryScore;
}

export interface BoundaryReport {
  version: string;
  reviewStates: ReviewState[];
  rulesVersion: number;
  packets: BoundaryPacketRow[];
  totals: Omit<BoundaryScore, "outcomes">;
}

/** Innermost boundary kind per component key, and crossing per flow key, of a scan. */
export function predictBoundaries(
  components: DetectedComponent[],
  dataFlows: DetectedDataFlow[],
): { predicted: PredictedBoundaries; rulesVersion: number } {
  const graph = inferTrustBoundaries(components);
  const kindOf = new Map(graph.boundaries.map((b) => [b.id, b.kind]));
  const boundaryOf = new Map(graph.inside.map((e) => [e.source, e.target]));
  const componentsById = new Map(components.map((c) => [c.id, c]));
  const crossing = new Set(trustBoundaryCrossings(dataFlows, graph).map((c) => c.flowId));
  const elements = new Map<string, TrustBoundaryKind[]>();
  for (const c of components) {
    const kind = kindOf.get(boundaryOf.get(c.id) ?? "");
    if (!kind) continue;
    const key = componentScannerIdentityKey(c);
    elements.set(key, [...(elements.get(key) ?? []), kind]);
  }
  const flows = new Map<string, boolean[]>();
  for (const f of dataFlows) {
    const key = dataFlowScannerIdentityKey(f, componentsById);
    const list = flows.get(key) ?? [];
    if (boundaryOf.has(f.sourceComponentId) && boundaryOf.has(f.targetComponentId)) list.push(crossing.has(f.id));
    flows.set(key, list);
  }
  return { predicted: { elements, flows }, rulesVersion: graph.rulesVersion };
}

/** Packets with an annotations/boundaries.yaml file, from repos/ and stride-packets/. */
export function listBoundaryPackets(benchmarkRoot?: string): string[] {
  const hasLabels = (dir: string) => fs.existsSync(path.join(dir, "annotations", "boundaries.yaml"));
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

/** Problems with a packet's labels against its pinned clone: missing files and lines past the end. */
export function checkBoundaryLabelsAgainstClone(labels: BoundaryLabelsFile, cloneRoot: string): string[] {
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

export async function runBoundaryPacket(
  repoKey: string,
  options: { benchmarkRoot?: string; reviewStates?: ReviewState[] } = {},
): Promise<BoundaryPacketRow & { rulesVersion: number }> {
  const repoDir = stridePacketDir(repoKey, options.benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  const labels = loadBoundaryLabels(repoDir);
  if (!labels) throw new Error(`${repoKey} has no annotations/boundaries.yaml`);
  const cloneRoot = strideCloneRoot(repoKey, options.benchmarkRoot);
  const problems = checkBoundaryLabelsAgainstClone(labels, cloneRoot);
  if (problems.length > 0) throw new Error(`${repoKey} labels do not match the clone:\n  ${problems.join("\n  ")}`);
  const { scanResult } = await scan(cloneRoot, createDefaultScanConfiguration({ enableAiInference: false }));
  const { predicted, rulesVersion } = predictBoundaries(scanResult.components, scanResult.dataFlows);
  return { repoKey, commit: manifest.commit, rulesVersion, score: scoreBoundaryLabels(labels, predicted, { reviewStates: options.reviewStates }) };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export function buildBoundaryReport(rows: BoundaryPacketRow[], reviewStates: ReviewState[], rulesVersion: number): BoundaryReport {
  const sum = (pick: (s: BoundaryScore) => number) => rows.reduce((total, row) => total + pick(row.score), 0);
  const causes: BoundaryMissCause[] = ["element_missing", "no_boundary", "wrong_kind", "wrong_crossing"];
  const byKind: Record<string, { labels: number; hits: number }> = {};
  for (const row of rows) {
    for (const [kind, c] of Object.entries(row.score.elements.byKind)) {
      const t = (byKind[kind] ??= { labels: 0, hits: 0 });
      t.labels += c.labels;
      t.hits += c.hits;
    }
  }
  const tp = sum((s) => s.flows.truePositives);
  const fp = sum((s) => s.flows.falsePositives);
  const fn = sum((s) => s.flows.falseNegatives);
  const elementLabels = sum((s) => s.elements.labels);
  const elementHits = sum((s) => s.elements.hits);
  const flowLabels = sum((s) => s.flows.labels);
  const flowHits = sum((s) => s.flows.hits);
  return {
    version: BOUNDARY_REPORT_VERSION,
    reviewStates,
    rulesVersion,
    packets: rows,
    totals: {
      elements: { labels: elementLabels, hits: elementHits, accuracy: rate(elementHits, elementLabels), byKind },
      flows: {
        labels: flowLabels,
        hits: flowHits,
        accuracy: rate(flowHits, flowLabels),
        truePositives: tp,
        falsePositives: fp,
        falseNegatives: fn,
        trueNegatives: sum((s) => s.flows.trueNegatives),
        recall: rate(tp, tp + fn),
        precision: rate(tp, tp + fp),
      },
      missesByCause: Object.fromEntries(causes.map((c) => [c, sum((s) => s.missesByCause[c])])) as Record<BoundaryMissCause, number>,
    },
  };
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

export function renderBoundaryReportMarkdown(report: BoundaryReport): string {
  const out: string[] = [];
  out.push("# Trust boundary label report");
  out.push("");
  out.push(
    `Version \`${report.version}\`, boundary rules v${report.rulesVersion}. Review states counted: ${report.reviewStates.join(", ")}. ` +
      "Boundary accuracy is the share of labelled elements whose innermost boundary kind is the labelled one. " +
      "Crossing accuracy is the share of labelled flows whose crossing is the labelled one; recall and precision treat crossing as the positive class. " +
      "Labels are definite cases only, not exhaustive.",
  );
  out.push("");
  out.push("| Packet | Element labels | Boundary hits | Boundary accuracy | Flow labels | Crossing hits | Crossing accuracy | Crossing recall | Crossing precision |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const row = (name: string, s: Omit<BoundaryScore, "outcomes">) =>
    `| ${name} | ${s.elements.labels} | ${s.elements.hits} | ${pct(s.elements.accuracy)} | ${s.flows.labels} | ${s.flows.hits} | ${pct(s.flows.accuracy)} | ${pct(s.flows.recall)} | ${pct(s.flows.precision)} |`;
  for (const packet of report.packets) out.push(row(packet.repoKey, packet.score));
  out.push(row("**All**", report.totals));
  out.push("");
  out.push(
    `Misses: element or flow missing ${report.totals.missesByCause.element_missing}, flow end without a boundary ${report.totals.missesByCause.no_boundary}, ` +
      `wrong boundary kind ${report.totals.missesByCause.wrong_kind}, wrong crossing ${report.totals.missesByCause.wrong_crossing}.`,
  );
  out.push("");
  out.push("## By boundary kind");
  out.push("");
  out.push("| Labelled kind | Labels | Hits | Accuracy |");
  out.push("| --- | ---: | ---: | ---: |");
  for (const [kind, c] of Object.entries(report.totals.elements.byKind)) out.push(`| ${kind} | ${c.labels} | ${c.hits} | ${pct(rate(c.hits, c.labels))} |`);
  out.push("");
  out.push("## Labels per packet");
  for (const packet of report.packets) {
    out.push("");
    out.push(`### ${packet.repoKey}`);
    out.push("");
    for (const o of packet.score.outcomes) {
      out.push(
        `- ${o.hit ? "hit" : "miss"} \`${o.id}\` expected ${o.expected}, scanner ${o.predicted ?? "none"}` + (o.cause ? ` (${o.cause})` : ""),
      );
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function writeBoundaryReport(report: BoundaryReport, benchmarkRoot?: string) {
  const dir = path.join(getBenchmarkRoot(benchmarkRoot), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "boundary-labels.json");
  const markdownPath = path.join(dir, "boundary-labels.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, renderBoundaryReportMarkdown(report));
  return { jsonPath, markdownPath };
}
