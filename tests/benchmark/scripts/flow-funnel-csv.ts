/**
 * Flow funnel over time: reads every backtrace run record under `tests/benchmark/history/backtrace/`
 * that holds a `funnel` block and writes `tests/benchmark/history/flow-funnel.csv`, one row per
 * (run, side, stage), so the stages can be plotted as separate series. Commit labels come from
 * `tests/benchmark/history/flow-funnel-labels.json` (a map from the short commit to a label).
 *
 * Usage: node dist/tests/benchmark/scripts/flow-funnel-csv.js [--out <file>]
 */
import fs from "fs";
import path from "path";

import { findPackageRoot } from "../paths";
import type { BacktraceFile } from "../flow-backtrace-report";

export const FUNNEL_CSV_HEADER = ["generated_at", "commit", "label", "set", "side", "stage", "count", "total", "pct"];

export function funnelRows(file: BacktraceFile, labels: Record<string, string>): string[][] {
  const commit = file.scanner_commit.slice(0, 8);
  const set = file.set.includes("dev") ? "dev" : "main";
  const head = [file.generated_at, commit, labels[commit] ?? commit, set];
  const pct = (value: number | null) => (value === null ? "" : (value * 100).toFixed(2));
  const rows: string[][] = [];
  for (const stage of file.funnel.gold.stages) rows.push([...head, "gold", stage.key, String(stage.count), String(file.funnel.gold.total), pct(stage.share)]);
  rows.push([...head, "gold", "category_recall_all", "", String(file.funnel.gold.total), pct(file.funnel.gold.category_recall_all)]);
  rows.push([...head, "gold", "category_recall_located", "", String(file.funnel.gold.stages[3]?.count ?? 0), pct(file.funnel.gold.category_recall_located)]);
  for (const stage of file.funnel.predicted.stages) rows.push([...head, "predicted", stage.key, String(stage.count), String(file.funnel.predicted.total), pct(stage.share)]);
  rows.push([...head, "predicted", "category_precision_all", "", String(file.funnel.predicted.total), pct(file.funnel.predicted.category_precision_all)]);
  rows.push([...head, "predicted", "category_precision_located", "", String(file.funnel.predicted.stages[1]?.count ?? 0), pct(file.funnel.predicted.category_precision_located)]);
  return rows;
}

function main(): void {
  const args = process.argv.slice(2);
  const packageRoot = findPackageRoot(__dirname);
  const history = path.join(packageRoot, "tests", "benchmark", "history");
  const outIndex = args.indexOf("--out");
  const out = outIndex >= 0 && args[outIndex + 1] ? path.resolve(args[outIndex + 1]!) : path.join(history, "flow-funnel.csv");
  const labelsPath = path.join(history, "flow-funnel-labels.json");
  const labels: Record<string, string> = fs.existsSync(labelsPath) ? (JSON.parse(fs.readFileSync(labelsPath, "utf8")) as Record<string, string>) : {};
  const dir = path.join(history, "backtrace");
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  const rows: string[][] = [];
  for (const name of files) {
    const file = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as BacktraceFile;
    if (file.funnel) rows.push(...funnelRows(file, labels));
  }
  rows.sort((a, b) => a[0]!.localeCompare(b[0]!));
  fs.writeFileSync(out, `${[FUNNEL_CSV_HEADER, ...rows].map((row) => row.join(",")).join("\n")}\n`, "utf8");
  console.log(`Wrote ${out} (${rows.length} rows)`);
}

if (require.main === module) main();
