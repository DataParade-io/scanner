/**
 * Backward trace of the data-flows layer: scans the packets of a benchmark root, and for every gold
 * flow records which link of the chain (source endpoint, sink endpoint, data, link, match) failed
 * first. Writes `tests/benchmark/history/backtrace/<run>.json` and `<run>.md`.
 *
 * Usage: node dist/tests/benchmark/scripts/flow-backtrace.js [--root <dir>] [--concurrency=N]
 *        [--out-dir <dir>] [--no-write] [<packet> ...]
 *
 * It always scans: a run record holds metrics only, and a mismatch file does not hold the predicted
 * components, data items and occurrences that the earlier links need. All four layers are scanned, also
 * for a root whose packets label only data flows (the data-flows development set).
 */
import fs from "fs";
import path from "path";

import { runBenchmark, type RunBenchmarkOptions } from "../run-benchmark";
import { scanRepoByManifestLayers } from "../scan-repo";
import { developmentSetName, findPackageRoot } from "../paths";
import { readGitState } from "../history/record-run";
import { buildBacktrace } from "../flow-backtrace-inputs";
import { buildBacktraceFile, formatBacktraceMarkdown } from "../flow-backtrace-report";

const TRACE_LAYERS = ["components", "data_flows", "data_items", "occurrences"] as const;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index >= 0) {
    const value = args[index + 1];
    if (!value) throw new Error(`${name} needs a value`);
    return value;
  }
  return args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const packageRoot = findPackageRoot(__dirname);
  const rootArg = option(args, "--root");
  const benchmarkRoot = rootArg ? path.resolve(packageRoot, rootArg) : undefined;
  const set = developmentSetName(benchmarkRoot, __dirname);
  const outDir = path.resolve(packageRoot, option(args, "--out-dir") ?? path.join("tests", "benchmark", "history", "backtrace"));
  const concurrencyArg = option(args, "--concurrency");
  const concurrency = concurrencyArg ? Number.parseInt(concurrencyArg, 10) : undefined;
  if (concurrencyArg && (!Number.isFinite(concurrency) || (concurrency ?? 0) < 1)) throw new Error(`Invalid --concurrency value: ${concurrencyArg}`);

  const valueFlags = new Set(["--root", "--out-dir", "--concurrency"]);
  const repoKeys = args.filter((arg, index) => !arg.startsWith("--") && !valueFlags.has(args[index - 1] ?? ""));

  const options: RunBenchmarkOptions = {
    repoKeys: repoKeys.length > 0 ? repoKeys : undefined,
    benchmarkRoot,
    concurrency,
    scanRepo: (repoKey, repoRoot) => scanRepoByManifestLayers(repoKey, repoRoot, [...TRACE_LAYERS]),
  };
  const results = await runBenchmark(options);
  const trace = buildBacktrace(results, benchmarkRoot);

  const git = readGitState();
  const generatedAt = new Date();
  const file = buildBacktraceFile({
    set: repoKeys.length > 0 ? `${set} (${repoKeys.join(", ")})` : set,
    scannerCommit: git.commit,
    dirty: git.dirty,
    generatedAt: generatedAt.toISOString(),
    records: trace.records,
    falsePositives: trace.falsePositives,
    totals: trace.totals,
    funnel: trace.funnel,
  });
  const markdown = formatBacktraceMarkdown(file);
  console.log(markdown);

  if (!args.includes("--no-write")) {
    // Named like a run record: <UTC stamp>-flow-backtrace-<set>-<short sha>.json
    const stamp = generatedAt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const name = `${stamp}-flow-backtrace-${set}-${git.commit.slice(0, 8)}.json`;
    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, name);
    fs.writeFileSync(jsonPath, `${JSON.stringify(file, null, 2)}\n`, "utf8");
    fs.writeFileSync(jsonPath.replace(/\.json$/, ".md"), markdown, "utf8");
    console.log(`Wrote ${jsonPath} (${file.flows.length} flows) and ${jsonPath.replace(/\.json$/, ".md")}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
