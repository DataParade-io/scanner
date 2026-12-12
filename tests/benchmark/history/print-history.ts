#!/usr/bin/env node
/**
 * Prints every run record as CSV, one table per eval and set, sorted by date.
 *
 *   pnpm run benchmark:history
 *   pnpm run benchmark:history third-party         (one eval)
 *   pnpm run benchmark:history third-party heldout (one eval and set)
 *   pnpm run benchmark:history -- --include-dirty (also records written from a modified work tree)
 */
import fs from "fs";
import path from "path";

import { resolveDefaultBenchmarkRoot } from "../paths";
import { EVAL_NAMES, EVAL_SETS, historyRunsDir, validateRunRecord, type RunRecord } from "./record-run";

export function loadRunRecords(runsDir: string = historyRunsDir()): RunRecord[] {
  if (!fs.existsSync(runsDir)) return [];
  return fs
    .readdirSync(runsDir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      const record = JSON.parse(fs.readFileSync(path.join(runsDir, name), "utf8"));
      const problems = validateRunRecord(record);
      if (problems.length > 0) throw new Error(`${name}: ${problems.join("; ")}`);
      return record as RunRecord;
    });
}

function csvCell(value: string | number | boolean): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Records a chart should use: clean ones, plus dirty ones when asked. */
export function chartableRecords(records: RunRecord[], includeDirty: boolean): RunRecord[] {
  return includeDirty ? records : records.filter((r) => !r.dirty);
}

/** One CSV table: recorded_at, commit, dirty, source, then every metric any record of the group has. */
export function renderCsv(records: RunRecord[]): string {
  const metricKeys = [...new Set(records.flatMap((r) => Object.keys(r.metrics)))];
  const header = ["recorded_at", "commit", "dirty", "source", ...metricKeys];
  const rows = [...records]
    .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))
    .map((r) => [r.recorded_at, r.scanner_commit.slice(0, 8), r.dirty, r.source, ...metricKeys.map((k) => r.metrics[k] ?? "")]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

function main(): void {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const evalFilter = args.find((arg) => (EVAL_NAMES as readonly string[]).includes(arg));
  const setFilter = args.find((arg) => (EVAL_SETS as readonly string[]).includes(arg));
  const includeDirty = args.includes("--include-dirty");
  const records = loadRunRecords(historyRunsDir(resolveDefaultBenchmarkRoot(__dirname)));
  for (const evalName of EVAL_NAMES) {
    for (const set of EVAL_SETS) {
      if ((evalFilter && evalFilter !== evalName) || (setFilter && setFilter !== set)) continue;
      const group = chartableRecords(records, includeDirty).filter((r) => r.eval === evalName && r.set === set);
      if (group.length === 0) continue;
      console.log(`# ${evalName} ${set}`);
      console.log(renderCsv(group));
      console.log("");
    }
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
