#!/usr/bin/env node
/**
 * STRIDE label report (DATAP-977).
 *
 *   node dist/tests/benchmark/scripts/run-stride-report.js
 *   node dist/tests/benchmark/scripts/run-stride-report.js juice-shop chatwoot
 *   node dist/tests/benchmark/scripts/run-stride-report.js --check-only juice-shop
 *   node dist/tests/benchmark/scripts/run-stride-report.js --elements juice-shop
 *   node dist/tests/benchmark/scripts/run-stride-report.js --accepted-only --write-report
 *   node dist/tests/benchmark/scripts/run-stride-report.js --root tests/benchmark/heldout/stride --mismatches
 *   node dist/tests/benchmark/scripts/run-stride-report.js --decisions
 *
 * Every full run (all packets) also writes a record under tests/benchmark/history/runs. --no-history skips it.
 * --root <dir> (relative to the package root) scores the packets of a separate benchmark root (a development
 * set); the run record's set is `<dir name>-dev`. --mismatches also writes the missed labels and the scanner
 * decisions without a label, and the matched labels (the audit pool), to tests/benchmark/history/mismatches/,
 * named like the run record. --decisions prints the element key and category of every scanner decision that
 * has no label, without its status, for a blind label pass.
 *
 * --check-only parses the labels and checks every cited file and line against the clone,
 * without scanning. --elements prints the scanner's element keys and STRIDE kinds for a
 * packet, without statuses, so labelers use the scanner's keys without seeing its answers.
 * Not invoked by CI or pnpm test.
 */
import path from "path";

import {
  EVAL_SETS,
  type EvalSet,
  historyDisabled,
  historyRunsDir,
  readGitState,
  recordEvalRun,
  runRecordFilename,
  strideMetrics,
} from "../history/record-run";
import { STRIDE_MISMATCH_SCHEMA, strideMismatches, writeStrideMismatchFile } from "../stride-mismatches";
import { developmentSetName, findPackageRoot } from "../paths";
import type { ReviewState } from "../schema";
import { loadStrideLabels, type StrideLabelsFile } from "../stride-labels";
import {
  buildStrideReport,
  checkStrideLabelsAgainstClone,
  listStridePackets,
  renderStrideReportMarkdown,
  runStridePacket,
  scanStrideElements,
  strideCloneRoot,
  stridePacketDir,
  writeStrideReport,
} from "../stride-report";

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
  const rootFlag = rawArgs.indexOf("--root");
  const rootArg = rootFlag >= 0 ? rawArgs[rootFlag + 1] : undefined;
  if (rootFlag >= 0 && !rootArg) throw new Error("--root needs a directory");
  const benchmarkRoot = rootArg ? path.resolve(findPackageRoot(__dirname), rootArg) : undefined;
  const setName = developmentSetName(benchmarkRoot, __dirname);
  if (!(EVAL_SETS as readonly string[]).includes(setName)) {
    throw new Error(`--root ${rootArg} names no known run-log set (${setName}); add it to EVAL_SETS in history/record-run.ts`);
  }
  const evalSet = setName as EvalSet;
  const args = rawArgs.filter((_, index) => rootFlag < 0 || (index !== rootFlag && index !== rootFlag + 1));
  const named = args.filter((arg) => !arg.startsWith("--"));
  if (args.includes("--mismatches") && named.length > 0) {
    throw new Error("--mismatches needs a full run: a subset of packets is not comparable with the report");
  }

  if (args.includes("--elements")) {
    for (const repoKey of named) {
      const elements = await scanStrideElements(repoKey, benchmarkRoot);
      const lines = [...new Set(elements.map((e) => `${e.kind}\t${e.key}`))].sort();
      console.log(`# ${repoKey}: ${lines.length} elements (kind, key)`);
      for (const line of lines) console.log(line);
    }
    return;
  }

  const repoKeys = named.length > 0 ? named : listStridePackets(benchmarkRoot);

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      const labels = loadStrideLabels(stridePacketDir(repoKey, benchmarkRoot));
      if (!labels) {
        console.log(`${repoKey}: no stride.yaml`);
        failed = true;
        continue;
      }
      const problems = checkStrideLabelsAgainstClone(labels, strideCloneRoot(repoKey, benchmarkRoot));
      console.log(problems.length === 0 ? `${repoKey}: ${labels.labels.length} labels OK` : `${repoKey}:\n  ${problems.join("\n  ")}`);
      failed ||= problems.length > 0;
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }

  const reviewStates: ReviewState[] = args.includes("--accepted-only") ? ["accepted"] : ["proposed", "accepted"];
  const rows = [];
  for (const repoKey of repoKeys) {
    rows.push(await runStridePacket(repoKey, { reviewStates, benchmarkRoot }));
  }

  if (args.includes("--decisions")) {
    for (const row of rows) {
      for (const d of row.score.unlabeledDecisions) console.log(`${row.repoKey}\t${d.key}\t${d.category}`);
    }
    return;
  }

  const report = buildStrideReport(rows, reviewStates);
  let runRecordFile: string | null = null;
  if (!historyDisabled(args) && named.length === 0) {
    runRecordFile = recordEvalRun({
      eval: "stride",
      set: evalSet,
      metrics: strideMetrics(report),
      labelFiles: repoKeys.map((key) => path.join(stridePacketDir(key, benchmarkRoot), "annotations", "stride.yaml")),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only") ? "accepted labels only" : undefined,
    });
  }
  if (args.includes("--mismatches")) {
    const git = readGitState();
    const now = new Date();
    const labelsByPacket = new Map<string, StrideLabelsFile>();
    for (const repoKey of repoKeys) {
      const labels = loadStrideLabels(stridePacketDir(repoKey, benchmarkRoot));
      if (labels) labelsByPacket.set(repoKey, labels);
    }
    const { mismatches, matched, totals } = strideMismatches(report, labelsByPacket);
    const target = writeStrideMismatchFile(
      {
        schema: STRIDE_MISMATCH_SCHEMA,
        run_record: runRecordFile ? path.basename(runRecordFile) : null,
        eval: "stride",
        set: evalSet,
        generated_at: now.toISOString(),
        scanner_commit: git.commit,
        dirty: git.dirty,
        review_states: [...reviewStates],
        totals,
        matched,
        mismatches,
      },
      runRecordFile,
      runRecordFilename({ recorded_at: now.toISOString(), eval: "stride", set: evalSet, scanner_commit: git.commit }),
      path.join(path.dirname(historyRunsDir()), "mismatches"),
    );
    console.log(`Wrote ${target} (${mismatches.length} STRIDE mismatches and unlabeled decisions)`);
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeStrideReport(report, benchmarkRoot);
    console.log(`Wrote ${jsonPath} and ${markdownPath}`);
  } else {
    process.stdout.write(renderStrideReportMarkdown(report));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
