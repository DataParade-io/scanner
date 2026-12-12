#!/usr/bin/env node
/**
 * Boundary label report (DATAP-913 step 5).
 *
 *   node dist/tests/benchmark/scripts/run-boundary-report.js
 *   node dist/tests/benchmark/scripts/run-boundary-report.js chatwoot directus
 *   node dist/tests/benchmark/scripts/run-boundary-report.js --check-only
 *   node dist/tests/benchmark/scripts/run-boundary-report.js --accepted-only --write-report
 *
 * Every full run (all packets) also writes a record under tests/benchmark/history/runs. --no-history skips it.
 *
 * --check-only parses the labels and checks every cited file and line against the clone,
 * without scanning. Not invoked by CI or pnpm test.
 */
import path from "path";

import { checkBoundaryLabelsAgainstClone, buildBoundaryReport, listBoundaryPackets, renderBoundaryReportMarkdown, runBoundaryPacket, writeBoundaryReport } from "../boundary-report";
import { boundaryMetrics, historyDisabled, recordEvalRun } from "../history/record-run";
import { loadBoundaryLabels } from "../boundary-labels";
import type { ReviewState } from "../schema";
import { strideCloneRoot, stridePacketDir } from "../stride-report";

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const named = args.filter((arg) => !arg.startsWith("--"));
  const repoKeys = named.length > 0 ? named : listBoundaryPackets();

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      const labels = loadBoundaryLabels(stridePacketDir(repoKey));
      if (!labels) {
        console.log(`${repoKey}: no boundaries.yaml`);
        failed = true;
        continue;
      }
      const problems = checkBoundaryLabelsAgainstClone(labels, strideCloneRoot(repoKey));
      console.log(problems.length === 0 ? `${repoKey}: ${labels.labels.length} labels OK` : `${repoKey}:\n  ${problems.join("\n  ")}`);
      failed ||= problems.length > 0;
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }

  const reviewStates: ReviewState[] = args.includes("--accepted-only") ? ["accepted"] : ["proposed", "accepted"];
  const rows = [];
  let rulesVersion = 0;
  for (const repoKey of repoKeys) {
    const row = await runBoundaryPacket(repoKey, { reviewStates });
    rulesVersion = row.rulesVersion;
    rows.push({ repoKey: row.repoKey, commit: row.commit, score: row.score });
  }
  const report = buildBoundaryReport(rows, reviewStates, rulesVersion);
  if (!historyDisabled(args) && named.length === 0) {
    recordEvalRun({
      eval: "boundaries",
      set: "benchmark",
      metrics: boundaryMetrics(report),
      labelFiles: repoKeys.map((key) => path.join(stridePacketDir(key), "annotations", "boundaries.yaml")),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only") ? "accepted labels only" : undefined,
    });
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeBoundaryReport(report);
    console.log(`Wrote ${jsonPath} and ${markdownPath}`);
  } else {
    process.stdout.write(renderBoundaryReportMarkdown(report));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
