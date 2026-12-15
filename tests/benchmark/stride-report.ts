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
import { isInManifestScope } from "./third-party-labels";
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

/**
 * Precision with the decisions that no label covers counted as unknown: all scanner decisions, the
 * share of them that a counted label covers, and the precision of all decisions when every unknown
 * decision is wrong (lower) or right (upper).
 */
export interface PrecisionWithUnknown {
  decisions: number;
  labelledDecisionShare: number | null;
  precisionLower: number | null;
  precisionUpper: number | null;
}

export interface StrideReport {
  version: string;
  reviewStates: ReviewState[];
  packets: StridePacketRow[];
  totals: Omit<StrideScore, "outcomes" | "unlabeledDecisions"> & { unlabeledDecisions: number } & PrecisionWithUnknown;
}

export function precisionWithUnknown(hits: number, decided: number, unlabeled: number): PrecisionWithUnknown {
  const decisions = decided + unlabeled;
  return {
    decisions,
    labelledDecisionShare: rate(decided, decisions),
    precisionLower: rate(hits, decisions),
    precisionUpper: rate(hits + unlabeled, decisions),
  };
}

function threatEvidence(threat: ElementThreat) {
  return (threat.evidence ?? []).map((e) => ({ file_path: normalizeEvalPath(e.filePath), line: e.line }));
}

/**
 * The key of a STRIDE flow element: the components at its two ends, keyed as the component layer keys
 * them (`flow:asset:application->third_party:stripe`), which is the identity the label format defines.
 * The data-flows layer names a third party by its subtype instead, which would fold the flows to every
 * vendor of one subtype into a single element; a threat model draws one flow per pair of elements.
 */
export function strideFlowKey(flow: DetectedDataFlow, componentsById: Map<string, DetectedComponent>): string {
  const end = (id: string) => {
    const component = componentsById.get(id);
    return component ? componentScannerIdentityKey(component) : id;
  };
  return `flow:${end(flow.sourceComponentId)}->${end(flow.targetComponentId)}`;
}

/**
 * A flow between two processes of the same section of the scanned system: the application's own
 * routing to its parts. Internal hub flows are structure, not data movement (owner decision,
 * tests/benchmark/README.md, "Data-flow and occurrence conventions"), so they are not scored.
 */
export function isInternalHubFlow(flow: DetectedDataFlow, componentsById: Map<string, DetectedComponent>): boolean {
  if (flow.targetScopeReason !== "same-section-id") return false;
  const source = componentsById.get(flow.sourceComponentId);
  const target = componentsById.get(flow.targetComponentId);
  return source !== undefined && target !== undefined && strideComponentKind(source) === "process" && strideComponentKind(target) === "process";
}

function flowFiles(flow: DetectedDataFlow): string[] {
  const locations = flow.sourceLocations?.length ? flow.sourceLocations : flow.sourceLocation ? [flow.sourceLocation] : [];
  return locations.map((l) => normalizeEvalPath(l.filePath));
}

/**
 * Every component and data flow of a scan with its STRIDE threats, keyed like the label format.
 * With `inScope`, only flows with a location in scope are read, and only components that in-scope
 * code defines, reaches by such a flow or shows a code control on. A component or flow with no
 * location at all (an inferred actor) cannot be out of scope and is kept. A process or data store reads only
 * the code evidence in scope. The third-party report counts predictions in the manifest scope the same way.
 */
export function predictedStrideElements(
  allComponents: DetectedComponent[],
  allFlows: DetectedDataFlow[],
  options: { inScope?: (filePath: string) => boolean } = {},
): PredictedStrideElement[] {
  const inScope = options.inScope ?? (() => true);
  const componentsById = new Map(allComponents.map((c) => [c.id, c]));
  const dataFlows = allFlows.filter((f) => {
    if (isInternalHubFlow(f, componentsById)) return false;
    const files = flowFiles(f);
    return !options.inScope || files.length === 0 || files.some(inScope);
  });
  const reached = new Set(dataFlows.flatMap((f) => [f.sourceComponentId, f.targetComponentId]));
  const components = allComponents
    .map((c) => (c.controls ? { ...c, controls: c.controls.filter((e) => inScope(normalizeEvalPath(e.filePath))) } : c))
    .filter(
      (c) =>
        !options.inScope ||
        reached.has(c.id) ||
        (c.controls?.length ?? 0) > 0 ||
        c.sourceLocations.length === 0 ||
        c.sourceLocations.some((l) => inScope(normalizeEvalPath(l.filePath))),
    );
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
      key: strideFlowKey(flow, componentsById),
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

/** Scan a materialized packet and return its STRIDE elements in the manifest scope (also used to show labelers the scanner's keys). */
export async function scanStrideElements(repoKey: string, benchmarkRoot?: string): Promise<PredictedStrideElement[]> {
  const manifest = loadBenchmarkManifest(stridePacketDir(repoKey, benchmarkRoot));
  const cloneRoot = strideCloneRoot(repoKey, benchmarkRoot);
  const { scanResult } = await scan(cloneRoot, createDefaultScanConfiguration({ enableAiInference: false }));
  return predictedStrideElements(scanResult.components, scanResult.dataFlows, {
    inScope: (filePath) => isInManifestScope(filePath, manifest),
  });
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
  const unlabeledDecisions = sum((s) => s.unlabeledDecisions.length);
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
      unlabeledDecisions,
      ...precisionWithUnknown(hits, decided, unlabeledDecisions),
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
      "Recall is hits over labels. Precision (labelled) is hits over labels where the scanner decided a status. " +
      "Labels are definite cases only, not exhaustive, so a scanner decision without a label is unknown: " +
      "the precision of all decisions lies between the bounds, where every unknown decision is wrong or right. " +
      "Only components and flows with a location in the manifest scope are read, and internal hub flows are not scored.",
  );
  out.push("");
  out.push(
    "| Packet | Labels | Hits | Recall | Decided | Precision (labelled) | Unlabeled decisions | Labelled share of decisions | Precision bounds | " +
      "Element missing | Category not applied | Left unknown | Wrong status |",
  );
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const row = (name: string, s: Omit<StrideScore, "outcomes" | "unlabeledDecisions">, unlabeled: number) => {
    const p = precisionWithUnknown(s.hits, s.decided, unlabeled);
    return (
      `| ${name} | ${s.labels} | ${s.hits} | ${pct(s.recall)} | ${s.decided} | ${pct(s.precision)} | ${unlabeled} | ` +
      `${pct(p.labelledDecisionShare)} | ${pct(p.precisionLower)} to ${pct(p.precisionUpper)} | ` +
      `${s.missesByCause.element_missing} | ${s.missesByCause.category_not_applied} | ${s.missesByCause.left_unknown} | ` +
      `${s.missesByCause.wrong_status} |`
    );
  };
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
