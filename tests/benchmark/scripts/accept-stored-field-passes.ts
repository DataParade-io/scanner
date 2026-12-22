#!/usr/bin/env node
/**
 * Write the accepted census from two passes and the adjudicator's decisions.
 *
 *   node dist/tests/benchmark/scripts/accept-stored-field-passes.js --a <census file or folder> --b <census file or folder> \
 *     --key <adjudication-key.yaml> --decisions <decisions.yaml> --out-dir <dir> [--source <source tree>] [--partial-reason <text>]
 *
 * The key is the file that compare-stored-field-passes wrote beside the adjudication list. The decisions file format
 * is in tests/benchmark/stored-field-accept.ts. Fields on which the passes agree are accepted with
 * `review_method: two_pass_agreement` and both model names; fields with a decision with `two_pass_adjudication`; a
 * field left open stays proposed with its question. With --source each census is also checked against the file
 * text. --partial-reason writes every census as partial for that reason (a schema known only in part). A decision
 * `{ file, omit_file: <reason> }` leaves the whole file out. Output files are named by the whole path of the source
 * file, with `__` for `/`. Nothing is written when any problem is found. It reads censuses and decisions only, never scanner output.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import { acceptPasses, parseDecisions } from "../stored-field-accept";
import {
  type StoredFieldCensus,
  parseStoredFieldCensus,
} from "../stored-field-census";
import { comparePasses } from "../stored-field-compare";
import { censusFileName, censusToYaml } from "../stored-field-join";

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function load(target: string): StoredFieldCensus[] {
  const files = fs.statSync(target).isDirectory()
    ? fs
        .readdirSync(target)
        .filter((n) => n.endsWith(".yaml"))
        .sort()
        .map((n) => path.join(target, n))
    : [target];
  return files.map((file) =>
    parseStoredFieldCensus(YAML.parse(fs.readFileSync(file, "utf8")), file),
  );
}

function main(): number {
  const args = process.argv.slice(2);
  const [a, b, keyFile, decisionsFile, outDir] = [
    "--a",
    "--b",
    "--key",
    "--decisions",
    "--out-dir",
  ].map((n) => arg(args, n));
  if (!a || !b || !keyFile || !decisionsFile || !outDir) {
    console.error(
      "Usage: --a <census file or folder> --b <census file or folder> --key <adjudication-key.yaml> --decisions <decisions.yaml> --out-dir <dir> [--source <source tree>]",
    );
    return 2;
  }
  const source = arg(args, "--source");
  try {
    const passA = load(path.resolve(a));
    const passB = load(path.resolve(b));
    const comparison = comparePasses(passA, passB);
    const key = YAML.parse(fs.readFileSync(keyFile, "utf8"));
    const decisions = parseDecisions(
      YAML.parse(fs.readFileSync(decisionsFile, "utf8")),
    );
    const result = acceptPasses(passA, passB, comparison, key, decisions, {
      sourceText: source
        ? (file) => {
            const full = path.join(source, file);
            return fs.existsSync(full)
              ? fs.readFileSync(full, "utf8")
              : undefined;
          }
        : undefined,
      partialReason: arg(args, "--partial-reason"),
    });
    const s = result.summary;
    for (const o of s.omitted) console.log(`Left out ${o.file}: ${o.reason}`);
    console.log(
      `${s.files} files: ${s.agreed} agreed, ${s.adjudicated} adjudicated, ${s.open} open, ${s.added} added, ${s.dropped} dropped.`,
    );
    if (result.problems.length > 0) {
      console.log(result.problems.join("\n"));
      return 1;
    }
    fs.mkdirSync(outDir, { recursive: true });
    for (const census of result.censuses) {
      const target = path.join(outDir, censusFileName(census.file_path));
      fs.writeFileSync(target, censusToYaml(census));
      console.log(`Wrote ${target}`);
    }
    return 0;
  } catch (error) {
    console.log(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

process.exitCode = main();
