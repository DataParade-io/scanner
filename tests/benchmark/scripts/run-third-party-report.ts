#!/usr/bin/env node
/**
 * Vendor-level third-party report (DATAP-895).
 *
 *   node dist/tests/benchmark/scripts/run-third-party-report.js
 *   node dist/tests/benchmark/scripts/run-third-party-report.js marketmenow ghost
 *   node dist/tests/benchmark/scripts/run-third-party-report.js --check-only marketmenow
 *   node dist/tests/benchmark/scripts/run-third-party-report.js --accepted-only --write-report
 *   node dist/tests/benchmark/scripts/run-third-party-report.js --root tests/benchmark/heldout/third-party --write-report
 *
 * --root <dir> (relative to the package root) scores the packets of a separate benchmark root,
 * for example the held-out set. Packets, clones (<dir>/.cache/repos) and the report
 * (<dir>/reports) all live under that root, so the normal corpus never sees them.
 *
 * Every full run (all packets) also writes a record under tests/benchmark/history/runs. --no-history skips it.
 *
 * For a root under tests/benchmark/heldout the report prints totals and per-repo counts only, no per-vendor lists.
 *
 * --check-only parses the labels and checks every cited file and line against the clone,
 * without scanning. Not invoked by CI or pnpm test.
 */
import path from "path";

import { historyDisabled, recordEvalRun, thirdPartyMetrics } from "../history/record-run";
import { findPackageRoot, resolveDefaultBenchmarkRoot } from "../paths";

import { assertMaterialized, getReposMetadataRoot } from "../run-benchmark";
import type { ReviewState } from "../schema";
import { loadThirdPartyLabels } from "../third-party-labels";
import {
  buildThirdPartyReport,
  checkLabelsAgainstClone,
  listThirdPartyPackets,
  renderThirdPartyReportMarkdown,
  runThirdPartyPacket,
  writeThirdPartyReport,
} from "../third-party-report";

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
  const rootFlag = rawArgs.indexOf("--root");
  const rootArg = rootFlag >= 0 ? rawArgs[rootFlag + 1] : undefined;
  if (rootFlag >= 0 && !rootArg) {
    throw new Error("--root needs a directory");
  }
  const benchmarkRoot = rootArg ? path.resolve(findPackageRoot(__dirname), rootArg) : undefined;
  const args = rawArgs.filter((_, index) => rootFlag < 0 || (index !== rootFlag && index !== rootFlag + 1));
  const named = args.filter((arg) => !arg.startsWith("--"));
  const repoKeys = named.length > 0 ? named : listThirdPartyPackets(benchmarkRoot);

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      const labels = loadThirdPartyLabels(path.join(getReposMetadataRoot(benchmarkRoot), repoKey));
      if (!labels) {
        console.log(`${repoKey}: no third_parties.yaml`);
        failed = true;
        continue;
      }
      const problems = checkLabelsAgainstClone(labels, assertMaterialized(repoKey, benchmarkRoot));
      console.log(`${repoKey}: ${labels.vendors.length} vendors, ${problems.length} problems`);
      for (const problem of problems) {
        console.log(`  ${problem}`);
      }
      failed ||= problems.length > 0;
    }
    process.exit(failed ? 1 : 0);
  }

  const reviewStates: ReviewState[] = args.includes("--accepted-only")
    ? ["accepted"]
    : ["accepted", "proposed", "needs_adjudication"];
  const rows = [];
  for (const repoKey of repoKeys) {
    rows.push(await runThirdPartyPacket(repoKey, { reviewStates, benchmarkRoot }));
  }
  // The held-out set must not leak per-vendor misses into logs or committed reports.
  const heldoutRoot = path.join(findPackageRoot(__dirname), "tests", "benchmark", "heldout") + path.sep;
  const omitVendorLists = benchmarkRoot !== undefined && (benchmarkRoot + path.sep).startsWith(heldoutRoot);
  const report = buildThirdPartyReport(rows, reviewStates, { omitVendorLists });
  console.log(renderThirdPartyReportMarkdown(report));
  if (!historyDisabled(args) && named.length === 0) {
    const isHeldout = benchmarkRoot !== undefined && path.resolve(benchmarkRoot) !== path.resolve(resolveDefaultBenchmarkRoot(__dirname));
    recordEvalRun({
      eval: "third-party",
      set: isHeldout ? "heldout" : "benchmark",
      metrics: thirdPartyMetrics(report),
      labelFiles: repoKeys.map((key) => path.join(getReposMetadataRoot(benchmarkRoot), key, "annotations", "third_parties.yaml")),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only") ? "accepted labels only" : undefined,
    });
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeThirdPartyReport(report, benchmarkRoot);
    console.log(`Wrote ${jsonPath}`);
    console.log(`Wrote ${markdownPath}`);
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
