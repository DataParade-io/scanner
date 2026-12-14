#!/usr/bin/env node
/**
 * Boundary label report (DATAP-913 step 5).
 *
 *   node dist/tests/benchmark/scripts/run-boundary-report.js
 *   node dist/tests/benchmark/scripts/run-boundary-report.js chatwoot directus
 *   node dist/tests/benchmark/scripts/run-boundary-report.js --check-only
 *   node dist/tests/benchmark/scripts/run-boundary-report.js --accepted-only --write-report
 *   node dist/tests/benchmark/scripts/run-boundary-report.js --mismatches
 *   node dist/tests/benchmark/scripts/run-boundary-report.js --root tests/benchmark/heldout/boundaries --mismatches
 *
 * Every full run (all packets) also writes a record under tests/benchmark/history/runs. --no-history skips it.
 * --root <dir> (relative to the package root) scores the packets of a separate benchmark root (a development
 * set); the run record's set is `<dir name>-dev`.
 *
 * --mismatches writes one file listing every missed label with the scanner elements and flows near it,
 * and empty root-cause fields, to tests/benchmark/history/mismatches/ under the same name as the run
 * record (see history/README.md).
 *
 * --check-only parses the labels and checks every cited file and line against the clone,
 * without scanning. Not invoked by CI or pnpm test.
 */
import path from "path";

import { checkBoundaryLabelsAgainstClone, buildBoundaryReport, listBoundaryPackets, renderBoundaryReportMarkdown, runBoundaryPacket, writeBoundaryReport } from "../boundary-report";
import { BOUNDARY_MISMATCH_FILE_SCHEMA, buildBoundaryMismatches, writeBoundaryMismatchFile, type BoundaryMismatchPacket } from "../boundary-mismatches";
import {
  boundaryMetrics,
  EVAL_SETS,
  type EvalSet,
  historyDisabled,
  historyRunsDir,
  readGitState,
  recordEvalRun,
  runRecordFilename,
} from "../history/record-run";
import { loadBoundaryLabels } from "../boundary-labels";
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
  const repoKeys = named.length > 0 ? named : listBoundaryPackets(benchmarkRoot);

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      const labels = loadBoundaryLabels(stridePacketDir(repoKey, benchmarkRoot));
      if (!labels) {
        console.log(`${repoKey}: no boundaries.yaml`);
        failed = true;
        continue;
      }
      const problems = checkBoundaryLabelsAgainstClone(labels, strideCloneRoot(repoKey, benchmarkRoot));
      console.log(problems.length === 0 ? `${repoKey}: ${labels.labels.length} labels OK` : `${repoKey}:\n  ${problems.join("\n  ")}`);
      failed ||= problems.length > 0;
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }

  const reviewStates: ReviewState[] = args.includes("--accepted-only") ? ["accepted"] : ["proposed", "accepted"];
  const rows = [];
  const mismatchPackets: BoundaryMismatchPacket[] = [];
  let rulesVersion = 0;
  for (const repoKey of repoKeys) {
    const row = await runBoundaryPacket(repoKey, { reviewStates, benchmarkRoot });
    rulesVersion = row.rulesVersion;
    rows.push({ repoKey: row.repoKey, commit: row.commit, score: row.score });
    mismatchPackets.push({ repoKey: row.repoKey, labels: row.labels, score: row.score, detail: row.detail });
  }
  const report = buildBoundaryReport(rows, reviewStates, rulesVersion);
  let runRecordFile: string | null = null;
  if (!historyDisabled(args) && named.length === 0) {
    runRecordFile = recordEvalRun({
      eval: "boundaries",
      set: evalSet,
      metrics: boundaryMetrics(report),
      labelFiles: repoKeys.map((key) => path.join(stridePacketDir(key, benchmarkRoot), "annotations", "boundaries.yaml")),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only") ? "accepted labels only" : undefined,
    });
  }
  if (args.includes("--mismatches")) {
    const git = readGitState();
    const now = new Date();
    const name = runRecordFile
      ? path.basename(runRecordFile)
      : runRecordFilename({ recorded_at: now.toISOString(), eval: "boundaries", set: evalSet, scanner_commit: git.commit });
    const { totals } = report;
    const target = writeBoundaryMismatchFile(
      {
        schema: BOUNDARY_MISMATCH_FILE_SCHEMA,
        run_record: runRecordFile ? path.basename(runRecordFile) : null,
        eval: "boundaries",
        set: evalSet,
        generated_at: now.toISOString(),
        scanner_commit: git.commit,
        dirty: git.dirty,
        review_states: reviewStates,
        totals,
        ...buildBoundaryMismatches(mismatchPackets),
      },
      name,
      path.join(path.dirname(historyRunsDir()), "mismatches"),
    );
    console.log(`Wrote ${target}`);
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeBoundaryReport(report, benchmarkRoot);
    console.log(`Wrote ${jsonPath} and ${markdownPath}`);
  } else {
    process.stdout.write(renderBoundaryReportMarkdown(report));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
