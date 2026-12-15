#!/usr/bin/env node
/**
 * LINDDUN label report (DATAP-1070).
 *
 *   node dist/tests/benchmark/scripts/run-linddun-report.js
 *   node dist/tests/benchmark/scripts/run-linddun-report.js juice-shop chatwoot
 *   node dist/tests/benchmark/scripts/run-linddun-report.js --check-only juice-shop
 *   node dist/tests/benchmark/scripts/run-linddun-report.js --elements juice-shop
 *   node dist/tests/benchmark/scripts/run-linddun-report.js --accepted-only --write-report
 *   node dist/tests/benchmark/scripts/run-linddun-report.js --root tests/benchmark/heldout/linddun --mismatches
 *
 * Every full run (all packets) also writes a record under tests/benchmark/history/runs. --no-history skips it.
 * --root <dir> (relative to the package root) scores the packets of a separate benchmark root (a development
 * set); the run record's set is `<dir name>-dev`. --mismatches also writes the wrong labels and the scanner
 * decisions without a label to tests/benchmark/history/mismatches/, named like the run record.
 *
 * --check-only parses the labels and checks every cited file and line against the clone, without scanning.
 * --elements prints the scanner's element keys and kinds for a packet, without categories, so labellers use
 * the scanner's keys without seeing its answers. Not invoked by pnpm test.
 */
import path from "path";

import {
  EVAL_SETS,
  type EvalSet,
  historyDisabled,
  historyRunsDir,
  linddunMetrics,
  readGitState,
  recordEvalRun,
  runRecordFilename,
} from "../history/record-run";
import { loadLinddunLabels } from "../linddun-labels";
import { LINDDUN_MISMATCH_SCHEMA, linddunMismatches, writeLinddunMismatchFile } from "../linddun-mismatches";
import {
  buildLinddunReport,
  checkLinddunLabelsAgainstClone,
  listLinddunPackets,
  renderLinddunReportMarkdown,
  runLinddunPacket,
  scanLinddunElements,
  writeLinddunReport,
} from "../linddun-report";
import { developmentSetName, findPackageRoot } from "../paths";
import type { ReviewState } from "../schema";
import { strideCloneRoot, stridePacketDir } from "../stride-report";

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
      const elements = await scanLinddunElements(repoKey, benchmarkRoot);
      const lines = [...new Set(elements.map((e) => `${e.kind}\t${e.key}`))].sort();
      console.log(`# ${repoKey}: ${lines.length} elements (kind, key)`);
      for (const line of lines) console.log(line);
    }
    return;
  }

  const repoKeys = named.length > 0 ? named : listLinddunPackets(benchmarkRoot);

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      const labels = loadLinddunLabels(stridePacketDir(repoKey, benchmarkRoot));
      if (!labels) {
        console.log(`${repoKey}: no linddun.yaml`);
        failed = true;
        continue;
      }
      const problems = checkLinddunLabelsAgainstClone(labels, strideCloneRoot(repoKey, benchmarkRoot));
      console.log(problems.length === 0 ? `${repoKey}: ${labels.labels.length} labels OK` : `${repoKey}:\n  ${problems.join("\n  ")}`);
      failed ||= problems.length > 0;
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }

  const reviewStates: ReviewState[] = args.includes("--accepted-only") ? ["accepted"] : ["proposed", "accepted"];
  const rows = [];
  for (const repoKey of repoKeys) {
    rows.push(await runLinddunPacket(repoKey, { reviewStates, benchmarkRoot }));
  }
  const report = buildLinddunReport(rows, reviewStates);
  let runRecordFile: string | null = null;
  if (!historyDisabled(args) && named.length === 0) {
    runRecordFile = recordEvalRun({
      eval: "linddun",
      set: evalSet,
      metrics: linddunMetrics(report),
      labelFiles: repoKeys.map((key) => path.join(stridePacketDir(key, benchmarkRoot), "annotations", "linddun.yaml")),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only") ? "accepted labels only" : undefined,
    });
  }
  if (args.includes("--mismatches")) {
    const git = readGitState();
    const now = new Date();
    const { mismatches, totals, matched } = linddunMismatches(report);
    const target = writeLinddunMismatchFile(
      {
        schema: LINDDUN_MISMATCH_SCHEMA,
        run_record: runRecordFile ? path.basename(runRecordFile) : null,
        eval: "linddun",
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
      runRecordFilename({ recorded_at: now.toISOString(), eval: "linddun", set: evalSet, scanner_commit: git.commit }),
      path.join(path.dirname(historyRunsDir()), "mismatches"),
    );
    console.log(`Wrote ${target} (${mismatches.length} LINDDUN mismatches and unlabelled decisions)`);
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeLinddunReport(report, benchmarkRoot);
    console.log(`Wrote ${jsonPath} and ${markdownPath}`);
  } else {
    process.stdout.write(renderLinddunReportMarkdown(report));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
