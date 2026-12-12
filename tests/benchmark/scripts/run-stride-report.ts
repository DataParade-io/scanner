#!/usr/bin/env node
/**
 * STRIDE label report (DATAP-977).
 *
 *   node dist/tests/benchmark/scripts/run-stride-report.js
 *   node dist/tests/benchmark/scripts/run-stride-report.js juice-shop chatwoot
 *   node dist/tests/benchmark/scripts/run-stride-report.js --check-only juice-shop
 *   node dist/tests/benchmark/scripts/run-stride-report.js --elements juice-shop
 *   node dist/tests/benchmark/scripts/run-stride-report.js --accepted-only --write-report
 *
 * Every full run (all packets) also writes a record under tests/benchmark/history/runs. --no-history skips it.
 *
 * --check-only parses the labels and checks every cited file and line against the clone,
 * without scanning. --elements prints the scanner's element keys and STRIDE kinds for a
 * packet, without statuses, so labelers use the scanner's keys without seeing its answers.
 * Not invoked by CI or pnpm test.
 */
import { historyDisabled, recordEvalRun, strideMetrics } from "../history/record-run";
import path from "path";

import type { ReviewState } from "../schema";
import { loadStrideLabels } from "../stride-labels";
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
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const named = args.filter((arg) => !arg.startsWith("--"));

  if (args.includes("--elements")) {
    for (const repoKey of named) {
      const elements = await scanStrideElements(repoKey);
      const lines = [...new Set(elements.map((e) => `${e.kind}\t${e.key}`))].sort();
      console.log(`# ${repoKey}: ${lines.length} elements (kind, key)`);
      for (const line of lines) console.log(line);
    }
    return;
  }

  const repoKeys = named.length > 0 ? named : listStridePackets();

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      const labels = loadStrideLabels(stridePacketDir(repoKey));
      if (!labels) {
        console.log(`${repoKey}: no stride.yaml`);
        failed = true;
        continue;
      }
      const problems = checkStrideLabelsAgainstClone(labels, strideCloneRoot(repoKey));
      console.log(problems.length === 0 ? `${repoKey}: ${labels.labels.length} labels OK` : `${repoKey}:\n  ${problems.join("\n  ")}`);
      failed ||= problems.length > 0;
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }

  const reviewStates: ReviewState[] = args.includes("--accepted-only") ? ["accepted"] : ["proposed", "accepted"];
  const rows = [];
  for (const repoKey of repoKeys) {
    rows.push(await runStridePacket(repoKey, { reviewStates }));
  }
  const report = buildStrideReport(rows, reviewStates);
  if (!historyDisabled(args) && named.length === 0) {
    recordEvalRun({
      eval: "stride",
      set: "benchmark",
      metrics: strideMetrics(report),
      labelFiles: repoKeys.map((key) => path.join(stridePacketDir(key), "annotations", "stride.yaml")),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only") ? "accepted labels only" : undefined,
    });
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeStrideReport(report);
    console.log(`Wrote ${jsonPath} and ${markdownPath}`);
  } else {
    process.stdout.write(renderStrideReportMarkdown(report));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
