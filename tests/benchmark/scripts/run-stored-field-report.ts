#!/usr/bin/env node
/**
 * Stored-field census report.
 *
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js <packet> ...
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js --check-only
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js --census <census.yaml or folder> --source <repository dir>
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js --accepted-only --write-report
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js --mismatches
 *   node dist/tests/benchmark/scripts/run-stored-field-report.js --root <benchmark root> --mismatches
 *
 * Every full run (all packets) also writes a record under history/runs. --no-history skips it.
 * --root <dir> scores the packets of another benchmark root. A root inside this repository (a development set,
 * `heldout/<name>`) is recorded as set `<name>-dev`. A root outside this repository is recorded as set `private`, and
 * its run records and mismatch files are written under `<root>/history/`, never into this repository.
 *
 * --apart <packet,...> leaves those packets out of the totals and reports them apart (a repository whose schema is
 * known only in part). --without-type <concept> leaves out the personal fields labelled with that type alone, and the
 * scanner hits of it, to show the rest (--without-type pd:UID); such a run writes no run record.
 *
 * --mismatches writes one file listing every missed personal field, every not-personal field the scanner
 * classified, and the possible fields it classified, with empty root-cause fields, next to the run record
 * (history/README.md).
 *
 * --check-only validates the censuses of every packet against its pinned clone, without scanning: missing
 * required values, duplicates, unknown types, names that are not on their line, and lines nobody accounts for.
 *
 * --census <file or folder> --source <dir> does the same for one census file, or every .yaml file of a folder,
 * against a source directory, with no packet, manifest or clone. It never scans. The source directory may be a bare
 * source tree (no .git folder). The messages hold line numbers and the census's own names, never file text.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import {
  EVAL_SETS,
  type EvalSet,
  historyDisabled,
  historyRunsDir,
  readGitState,
  recordEvalRun,
  runRecordFilename,
  storedFieldMetrics,
} from "../history/record-run";
import { developmentSetName, findPackageRoot } from "../paths";
import type { ReviewState } from "../schema";
import { getReposMetadataRoot } from "../run-benchmark";
import {
  checkCensusAgainstText,
  listCensusFiles,
  parseStoredFieldCensus,
  validateCensusStructure,
} from "../stored-field-census";
import {
  STORED_FIELD_MISMATCH_FILE_SCHEMA,
  buildStoredFieldMismatches,
  writeStoredFieldMismatchFile,
  type StoredFieldMismatchPacket,
} from "../stored-field-mismatches";
import {
  buildStoredFieldReport,
  checkStoredFieldPacket,
  listStoredFieldPackets,
  renderStoredFieldReportMarkdown,
  runStoredFieldPacket,
  writeStoredFieldReport,
  type StoredFieldPacketRow,
} from "../stored-field-report";
import { stridePacketDir } from "../stride-report";

function optionValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--"))
    throw new Error(`${flag} needs a value`);
  return value;
}

function checkOneCensus(censusFile: string, sourceDir: string): number {
  const census = parseStoredFieldCensus(
    YAML.parse(fs.readFileSync(censusFile, "utf8")),
    censusFile,
  );
  const problems = validateCensusStructure(census);
  const full = path.join(sourceDir, census.file_path);
  if (!fs.existsSync(full))
    problems.push(`${census.file_path}: is not in ${sourceDir}`);
  else
    problems.push(
      ...checkCensusAgainstText(census, fs.readFileSync(full, "utf8")),
    );
  console.log(
    problems.length === 0
      ? `${census.file_path}: ${census.fields.length} fields, ${census.completeness}, OK`
      : `${census.file_path}:\n  ${problems.join("\n  ")}`,
  );
  return problems.length === 0 ? 0 : 1;
}

/** One census file, or every .yaml file of a folder. A file that does not parse is reported and fails the check. */
function checkCensusPath(censusPath: string, sourceDir: string): number {
  const files = fs.statSync(censusPath).isDirectory()
    ? fs
        .readdirSync(censusPath)
        .filter((name) => name.endsWith(".yaml"))
        .sort()
        .map((name) => path.join(censusPath, name))
    : [censusPath];
  if (files.length === 0) {
    console.log(`No census files in ${censusPath}`);
    return 1;
  }
  let failed = 0;
  for (const file of files) {
    try {
      failed += checkOneCensus(file, sourceDir);
    } catch (error) {
      console.log(
        `${path.basename(file)}:\n  ${error instanceof Error ? error.message : String(error)}`,
      );
      failed += 1;
    }
  }
  return failed === 0 ? 0 : 1;
}

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
  const packageRoot = findPackageRoot(__dirname);

  const censusFile = optionValue(rawArgs, "--census");
  if (censusFile) {
    const source = optionValue(rawArgs, "--source");
    if (!source) throw new Error("--census needs --source <repository dir>");
    process.exitCode = checkCensusPath(
      path.resolve(censusFile),
      path.resolve(source),
    );
    return;
  }

  const rootArg = optionValue(rawArgs, "--root");
  const benchmarkRoot = rootArg
    ? path.resolve(packageRoot, rootArg)
    : undefined;
  const outside =
    benchmarkRoot !== undefined &&
    path.relative(packageRoot, benchmarkRoot).startsWith("..");
  const setName = outside
    ? "private"
    : developmentSetName(benchmarkRoot, __dirname);
  if (!(EVAL_SETS as readonly string[]).includes(setName)) {
    throw new Error(
      `--root ${rootArg} names no known run-log set (${setName}); add it to EVAL_SETS in history/record-run.ts`,
    );
  }
  const evalSet = setName as EvalSet;
  const runsDir = outside
    ? path.join(benchmarkRoot, "history", "runs")
    : historyRunsDir();
  const mismatchDir = path.join(path.dirname(runsDir), "mismatches");
  const valueFlags = new Set(["--root", "--apart", "--without-type"]);
  const args = rawArgs.filter(
    (arg, index) =>
      !valueFlags.has(arg) && !valueFlags.has(rawArgs[index - 1] ?? ""),
  );
  const named = args.filter((arg) => !arg.startsWith("--"));
  const repoKeys =
    named.length > 0 ? named : listStoredFieldPackets(benchmarkRoot);

  if (args.includes("--check-only")) {
    let failed = false;
    for (const repoKey of repoKeys) {
      try {
        const problems = checkStoredFieldPacket(repoKey, benchmarkRoot);
        const files = listCensusFiles(
          stridePacketDir(repoKey, benchmarkRoot),
        ).length;
        console.log(
          problems.length === 0
            ? `${repoKey}: ${files} census files OK`
            : `${repoKey}:\n  ${problems.join("\n  ")}`,
        );
        failed ||= problems.length > 0;
      } catch (error) {
        console.log(
          `${repoKey}:\n  ${(error instanceof Error ? error.message : String(error)).split("\n").join("\n  ")}`,
        );
        failed = true;
      }
    }
    if (repoKeys.length === 0)
      console.log(
        `No census files under ${getReposMetadataRoot(benchmarkRoot)}`,
      );
    process.exitCode = failed ? 1 : 0;
    return;
  }

  const apart = (optionValue(rawArgs, "--apart") ?? "")
    .split(",")
    .filter(Boolean);
  const withoutType = optionValue(rawArgs, "--without-type");
  const reviewStates: ReviewState[] = args.includes("--accepted-only")
    ? ["accepted"]
    : ["proposed", "accepted"];
  const rows: StoredFieldPacketRow[] = [];
  const mismatchPackets: StoredFieldMismatchPacket[] = [];
  for (const repoKey of repoKeys) {
    const row = await runStoredFieldPacket(repoKey, {
      reviewStates,
      benchmarkRoot,
      withoutType,
    });
    rows.push({
      repoKey: row.repoKey,
      commit: row.commit,
      censusFiles: row.censusFiles,
      score: row.score,
      typeList: row.typeList,
      typeListInCensusFiles: row.typeListInCensusFiles,
      listing: row.listing,
      coverage: row.coverage,
    });
    mismatchPackets.push({
      repoKey: row.repoKey,
      outcomes: row.outcomes,
      hits: row.hits,
      typeList: row.typeList,
      score: row.score,
    });
  }
  const report = buildStoredFieldReport(rows, reviewStates, { apart });
  let runRecordFile: string | null = null;
  if (!historyDisabled(args) && named.length === 0 && !withoutType) {
    runRecordFile = recordEvalRun({
      eval: "stored-fields",
      set: evalSet,
      metrics: storedFieldMetrics(report),
      labelFiles: repoKeys.flatMap((key) =>
        listCensusFiles(stridePacketDir(key, benchmarkRoot)),
      ),
      packets: repoKeys.length,
      startedAtMs,
      note: args.includes("--accepted-only")
        ? "accepted labels only"
        : undefined,
      runsDir,
    });
  }
  if (args.includes("--mismatches")) {
    const git = readGitState();
    const now = new Date();
    const name = runRecordFile
      ? path.basename(runRecordFile)
      : runRecordFilename({
          recorded_at: now.toISOString(),
          eval: "stored-fields",
          set: evalSet,
          scanner_commit: git.commit,
        });
    const { totals } = report;
    const target = writeStoredFieldMismatchFile(
      {
        schema: STORED_FIELD_MISMATCH_FILE_SCHEMA,
        run_record: runRecordFile ? path.basename(runRecordFile) : null,
        eval: "stored-fields",
        set: evalSet,
        generated_at: now.toISOString(),
        scanner_commit: git.commit,
        dirty: git.dirty,
        review_states: reviewStates,
        totals,
        ...buildStoredFieldMismatches(mismatchPackets),
      },
      name,
      mismatchDir,
    );
    console.log(`Wrote ${target}`);
  }
  if (args.includes("--write-report")) {
    const { jsonPath, markdownPath } = writeStoredFieldReport(
      report,
      benchmarkRoot,
    );
    console.log(`Wrote ${jsonPath} and ${markdownPath}`);
  } else {
    process.stdout.write(renderStoredFieldReportMarkdown(report));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
