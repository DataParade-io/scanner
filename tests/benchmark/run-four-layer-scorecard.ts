import fs from "fs";
import path from "path";
import { execSync } from "child_process";

import type { ReviewState } from "./schema";
import {
  buildScorecardVector,
  formatScorecardVectorMarkdown,
  resolveFlowLayerScoreable,
  type ScorecardVector,
} from "./scorecard-vector";
import {
  getReposMetadataRoot,
  runBenchmark,
  type RunBenchmarkOptions,
} from "./run-benchmark";
import { loadBenchmarkManifest } from "./manifest";
import { developmentSetName, findPackageRoot, resolveDefaultBenchmarkRoot } from "./paths";
import { collectGoldPopulation } from "./baseline";
import {
  EVAL_SETS,
  type EvalSet,
  historyDisabled,
  historyRunsDir,
  readGitState,
  recordEvalRun,
  runRecordFilename,
  SCORECARD_LAYER_KEYS,
  scorecardMetrics,
} from "./history/record-run";
import {
  buildComponentMismatches,
  COMPONENT_MISMATCH_SCHEMA,
  writeComponentMismatchFile,
} from "./component-mismatches";
import {
  buildDataItemMismatches,
  DATA_ITEM_MISMATCH_SCHEMA,
  writeDataItemMismatchFile,
} from "./data-item-mismatches";
import {
  buildOccurrenceMismatches,
  OCCURRENCE_MISMATCH_SCHEMA,
  occurrenceMismatchDir,
  writeOccurrenceMismatchFile,
} from "./occurrence-mismatches";
import { formatPrecisionScopes, precisionScopeMetrics, precisionScopes } from "./precision-scopes";
import { buildFlowMismatches, FLOW_MISMATCH_SCHEMA, flowPrecisionCap, writeFlowMismatchFile } from "./flow-mismatches";
import type { BenchmarkRepoResult } from "./run-benchmark";

export interface RunFourLayerScorecardOptions extends RunBenchmarkOptions {
  writeReportPath?: string;
  /** Called with the per-packet results, for tools that explain the score (component mismatch file). */
  onResults?: (results: BenchmarkRepoResult[]) => void;
}

function scannerGitSha(): string {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** The annotation files runBenchmarkRepo reads for each packet, plus its layer scopes. */
function scorecardLabelFiles(repoKeys: string[], benchmarkRoot?: string): string[] {
  const files: string[] = [];
  for (const repoKey of repoKeys) {
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), repoKey);
    const layers = loadBenchmarkManifest(repoDir).coverage.layers;
    const names = [...layers.flatMap((layer) => [layer, layer.replace(/-/g, "_")]), "mentions", "third_parties"];
    files.push(path.join(repoDir, "layer-scopes.yaml"));
    for (const name of new Set(names)) files.push(path.join(repoDir, "annotations", `${name}.yaml`));
  }
  return files;
}

function resolveReviewStates(options: RunBenchmarkOptions): ReviewState[] {
  if (options.reviewStates) {
    return options.reviewStates;
  }
  if (options.includeProposed) {
    return ["accepted", "proposed", "needs_adjudication"];
  }
  return ["accepted"];
}

export async function runFourLayerScorecard(
  options: RunFourLayerScorecardOptions = {},
): Promise<ScorecardVector> {
  const results = await runBenchmark(options);
  options.onResults?.(results);
  const benchmarkRoot = options.benchmarkRoot ?? resolveDefaultBenchmarkRoot(__dirname);
  const goldPopulation = collectGoldPopulation(benchmarkRoot);
  const flowLayerScoreable = resolveFlowLayerScoreable(goldPopulation);
  return buildScorecardVector({
    scannerGitSha: scannerGitSha(),
    generatedAt: new Date().toISOString(),
    reviewStates: resolveReviewStates(options),
    flowLayerScoreable,
    packets: results.map((result) => ({
      repoKey: result.repoKey,
      evalCases: result.evalCases,
      layerScores: result.layerScores,
      scanResult: result.scanResult,
      canonicalRecords: result.canonicalRecords,
    })),
  });
}

export async function writeScorecardReport(
  vector: ScorecardVector,
  outputPath: string,
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(vector, null, 2)}\n`, "utf8");
  const markdownPath = outputPath.replace(/\.json$/i, ".md");
  fs.writeFileSync(markdownPath, formatScorecardVectorMarkdown(vector), "utf8");
}

function parseCliArgs(args: string[]): {
  repoKeys: string[];
  includeProposed?: boolean;
  reviewStates?: ReviewState[];
  writeReportPath?: string;
  concurrency?: number;
} {
  const reviewStatesArg = args.find((arg) => arg.startsWith("--review-states="));
  let reviewStates: ReviewState[] | undefined;
  if (reviewStatesArg) {
    const value = reviewStatesArg.slice("--review-states=".length);
    const states = value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean) as ReviewState[];
    if (states.length > 0) {
      reviewStates = states;
    }
  }

  const writeReportArg = args.find((arg) => arg.startsWith("--write-report"));
  let writeReportPath: string | undefined;
  if (writeReportArg) {
    if (writeReportArg.includes("=")) {
      writeReportPath = writeReportArg.slice("--write-report=".length);
    } else {
      const index = args.indexOf(writeReportArg);
      writeReportPath = args[index + 1];
    }
  }

  const concurrencyArg = args.find((arg) => arg.startsWith("--concurrency="));
  let concurrency: number | undefined;
  if (concurrencyArg) {
    const value = Number.parseInt(concurrencyArg.slice("--concurrency=".length), 10);
    if (!Number.isFinite(value) || value < 1) {
      throw new Error(`Invalid --concurrency value: ${concurrencyArg}`);
    }
    concurrency = value;
  }

  const repoKeys = args.filter(
    (arg) =>
      !arg.startsWith("--") &&
      arg !== writeReportPath,
  );

  return {
    repoKeys,
    includeProposed: args.includes("--include-proposed"),
    reviewStates,
    writeReportPath,
    concurrency,
  };
}

function isProvisionalRun(options: RunFourLayerScorecardOptions): boolean {
  const states =
    options.reviewStates ??
    (options.includeProposed
      ? (["proposed", "needs_adjudication", "accepted"] as ReviewState[])
      : (["accepted"] as ReviewState[]));
  return !states.every((state) => state === "accepted");
}

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const rawArgs = process.argv.slice(2);
  // --root <dir> (relative to the package root) scores the packets of a separate benchmark root,
  // for example tests/benchmark/heldout/components, with the same rules as the main corpus.
  const rootFlag = rawArgs.indexOf("--root");
  const rootArg = rootFlag >= 0 ? rawArgs[rootFlag + 1] : undefined;
  if (rootFlag >= 0 && !rootArg) {
    throw new Error("--root needs a directory");
  }
  const benchmarkRoot = rootArg ? path.resolve(findPackageRoot(__dirname), rootArg) : undefined;
  const setName = developmentSetName(benchmarkRoot, __dirname);
  if (!(EVAL_SETS as readonly string[]).includes(setName)) {
    throw new Error(`--root ${rootArg} names no known run-log set (${setName}); add it to EVAL_SETS in history/record-run.ts`);
  }
  const evalSet = setName as EvalSet;
  const args = rawArgs.filter((_, index) => rootFlag < 0 || (index !== rootFlag && index !== rootFlag + 1));
  const { repoKeys, includeProposed, reviewStates, writeReportPath, concurrency } =
    parseCliArgs(args);
  if ((args.includes("--mismatches") || args.includes("--flow-mismatches")) && repoKeys.length > 0) {
    throw new Error("--mismatches needs a full run: a subset of packets is not comparable with the scorecard");
  }

  let results: BenchmarkRepoResult[] = [];
  const options: RunFourLayerScorecardOptions = {
    repoKeys: repoKeys.length > 0 ? repoKeys : undefined,
    benchmarkRoot,
    includeProposed,
    reviewStates,
    writeReportPath,
    concurrency,
    onResults: (packetResults) => {
      results = packetResults;
    },
  };

  if (isProvisionalRun(options)) {
    console.log(
      "\n*** PROVISIONAL SCORECARD RUN ***\n" +
        "Metrics include non-accepted annotations. Per-layer gates are provisional.\n" +
        "Accept annotations before citing headline metrics.\n",
    );
  }

  const vector = await runFourLayerScorecard(options);

  console.log(formatScorecardVectorMarkdown(vector));
  const scopes = precisionScopes(results, benchmarkRoot);
  console.log(formatPrecisionScopes(scopes));

  const flows = buildFlowMismatches(results, benchmarkRoot);
  const flowCap = flowPrecisionCap(flows.totals);
  if (flowCap !== null) {
    console.log(
      `\nData-flows precision cap: ${(flowCap * 100).toFixed(1)}% (${flows.totals.precision_cap_matches}/${flows.totals.predicted}). ` +
        "The layer scope counts every flow in a scope file, and a gold flow pairs with one prediction, so even a scanner " +
        "that matched every gold flow could not have a higher precision with this many predictions.",
    );
  }

  let runRecordFile: string | null = null;
  if (!historyDisabled(args) && repoKeys.length === 0) {
    runRecordFile = recordEvalRun({
      eval: "scorecard",
      set: evalSet,
      metrics: { ...scorecardMetrics(vector), ...precisionScopeMetrics(scopes, SCORECARD_LAYER_KEYS) },
      labelFiles: scorecardLabelFiles(vector.packets.map((packet) => packet.repoKey), benchmarkRoot),
      packets: vector.packets.length,
      startedAtMs,
      note: isProvisionalRun(options) ? `review states: ${vector.reviewStates.join(", ")}` : undefined,
    });
  }

  if (args.includes("--mismatches")) {
    const git = readGitState();
    const now = new Date();
    const states = vector.reviewStates;
    const { mismatches, matched, totals } = buildComponentMismatches(results, benchmarkRoot);
    const fallbackName = runRecordFilename({
      recorded_at: now.toISOString(),
      eval: "scorecard",
      set: evalSet,
      scanner_commit: git.commit,
    });
    const target = writeComponentMismatchFile(
      {
        schema: COMPONENT_MISMATCH_SCHEMA,
        run_record: runRecordFile ? path.basename(runRecordFile) : null,
        eval: "scorecard",
        set: evalSet,
        generated_at: now.toISOString(),
        scanner_commit: git.commit,
        dirty: git.dirty,
        review_states: [...states],
        totals,
        mismatches,
        matched,
      },
      runRecordFile,
      fallbackName,
      path.join(path.dirname(historyRunsDir()), "mismatches"),
    );
    console.log(`Wrote ${target} (${mismatches.length} component mismatches)`);

    const occurrences = buildOccurrenceMismatches(results, benchmarkRoot);
    if (occurrences.totals.gold > 0 || occurrences.totals.predicted > 0) {
      const occurrenceTarget = writeOccurrenceMismatchFile(
        {
          schema: OCCURRENCE_MISMATCH_SCHEMA,
          run_record: runRecordFile ? path.basename(runRecordFile) : null,
          eval: "scorecard",
          layer: "occurrences",
          set: evalSet,
          generated_at: now.toISOString(),
          scanner_commit: git.commit,
          dirty: git.dirty,
          review_states: [...states],
          totals: occurrences.totals,
          mismatches: occurrences.mismatches,
          matched: occurrences.matched,
        },
        runRecordFile,
        fallbackName,
        occurrenceMismatchDir(path.join(path.dirname(historyRunsDir()), "mismatches")),
      );
      console.log(`Wrote ${occurrenceTarget} (${occurrences.mismatches.length} occurrence mismatches)`);
    }

    const dataItems = buildDataItemMismatches(results, benchmarkRoot);
    if (dataItems.totals.gold > 0 || dataItems.totals.predicted > 0) {
      const dataItemTarget = writeDataItemMismatchFile(
        {
          schema: DATA_ITEM_MISMATCH_SCHEMA,
          run_record: runRecordFile ? path.basename(runRecordFile) : null,
          eval: "scorecard",
          set: evalSet,
          generated_at: now.toISOString(),
          scanner_commit: git.commit,
          dirty: git.dirty,
          review_states: [...states],
          totals: dataItems.totals,
          mismatches: dataItems.mismatches,
          matched: dataItems.matched,
        },
        runRecordFile,
        fallbackName,
        path.join(path.dirname(historyRunsDir()), "mismatches"),
      );
      console.log(`Wrote ${dataItemTarget} (${dataItems.mismatches.length} data-item mismatches)`);
    }
  }

  if (
    args.includes("--flow-mismatches") ||
    (args.includes("--mismatches") && (flows.totals.gold > 0 || flows.totals.predicted > 0))
  ) {
    const git = readGitState();
    const now = new Date();
    const fallbackName = runRecordFilename({
      recorded_at: now.toISOString(),
      eval: "scorecard",
      set: evalSet,
      scanner_commit: git.commit,
    });
    const target = writeFlowMismatchFile(
      {
        schema: FLOW_MISMATCH_SCHEMA,
        run_record: runRecordFile ? path.basename(runRecordFile) : null,
        eval: "scorecard",
        set: evalSet,
        generated_at: now.toISOString(),
        scanner_commit: git.commit,
        dirty: git.dirty,
        review_states: [...vector.reviewStates],
        totals: flows.totals,
        mismatches: flows.mismatches,
        matched: flows.matched,
      },
      runRecordFile,
      fallbackName,
      path.join(path.dirname(historyRunsDir()), "mismatches"),
    );
    console.log(`Wrote ${target} (${flows.mismatches.length} data-flow mismatches)`);
  }

  if (writeReportPath) {
    const resolvedPath = path.resolve(writeReportPath);
    await writeScorecardReport(vector, resolvedPath);
    console.log(`\nWrote ${resolvedPath}`);
    console.log(`Wrote ${resolvedPath.replace(/\.json$/i, ".md")}`);
  } else {
    console.log("\n--- JSON ---");
    console.log(JSON.stringify(vector, null, 2));
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
