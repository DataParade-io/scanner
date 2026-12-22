#!/usr/bin/env node
/**
 * Compare two census passes over the same source files.
 *
 *   node dist/tests/benchmark/scripts/compare-stored-field-passes.js --a <census file or folder> --b <census file or folder>
 *   ... --out-dir <dir> [--seed <text>] [--audit <n>]
 *
 * Pairs the fields of the two passes by file, entity and name (a name under `also` pairs with the field that holds
 * it) and prints the agreement rate per attribute, the fields on which the passes disagree, and the fields that only
 * one pass lists. It reads the censuses only: it needs no source tree, no clone and no scan, and it never looks at
 * scanner output. Each census is checked for structure first (its messages hold line numbers and the census's own
 * names); a census that fails is not compared.
 *
 * With --out-dir it writes three files:
 * - adjudication.yaml: for the adjudicator. The fields in dispute, each with two labels A and B in random order,
 *   and a seeded sample of agreed fields to audit (default 25). It does not say which pass wrote which label, and
 *   holds no model name, date, id or provenance.
 * - adjudication-key.yaml: which pass wrote label A of each field, and the list of agreed fields. Keep it away from
 *   the adjudicator.
 * - comparison.md: the report printed here.
 * Order and sample are fixed by --seed, so the list can be rebuilt.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import {
  buildAdjudication,
  comparePasses,
  renderPassComparisonMarkdown,
} from "../stored-field-compare";
import {
  type StoredFieldCensus,
  parseStoredFieldCensus,
  validateCensusStructure,
} from "../stored-field-census";

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function censusFiles(target: string): string[] {
  return fs.statSync(target).isDirectory()
    ? fs
        .readdirSync(target)
        .filter((n) => n.endsWith(".yaml"))
        .sort()
        .map((n) => path.join(target, n))
    : [target];
}

function loadPass(
  label: string,
  target: string,
): { censuses: StoredFieldCensus[]; problems: string[] } {
  const censuses: StoredFieldCensus[] = [];
  const problems: string[] = [];
  for (const file of censusFiles(target)) {
    try {
      const census = parseStoredFieldCensus(
        YAML.parse(fs.readFileSync(file, "utf8")),
        file,
      );
      const found = validateCensusStructure(census);
      if (found.length > 0)
        problems.push(
          `pass ${label} ${path.basename(file)}:`,
          ...found.map((p) => `  ${p}`),
        );
      else censuses.push(census);
    } catch (error) {
      problems.push(
        `pass ${label} ${path.basename(file)}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { censuses, problems };
}

function main(): number {
  const args = process.argv.slice(2);
  const a = argValue(args, "--a");
  const b = argValue(args, "--b");
  if (!a || !b) {
    console.error(
      "Usage: --a <census file or folder> --b <census file or folder> [--out-dir <dir>] [--seed <text>] [--audit <n>]",
    );
    return 2;
  }
  const passA = loadPass("A", path.resolve(a));
  const passB = loadPass("B", path.resolve(b));
  const problems = [...passA.problems, ...passB.problems];
  if (problems.length > 0) {
    console.log(problems.join("\n"));
    return 1;
  }
  const comparison = comparePasses(passA.censuses, passB.censuses);
  const markdown = renderPassComparisonMarkdown(comparison);
  console.log(markdown);
  const outDir = argValue(args, "--out-dir");
  if (outDir) {
    const audit = argValue(args, "--audit");
    const { list, key } = buildAdjudication(comparison, {
      seed: argValue(args, "--seed"),
      auditSize: audit === undefined ? undefined : Number(audit),
    });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, "adjudication.yaml"),
      YAML.stringify(list),
    );
    fs.writeFileSync(
      path.join(outDir, "adjudication-key.yaml"),
      YAML.stringify(key),
    );
    fs.writeFileSync(path.join(outDir, "comparison.md"), markdown);
    console.log(
      `Wrote adjudication.yaml, adjudication-key.yaml and comparison.md to ${outDir}`,
    );
  }
  return 0;
}

process.exitCode = main();
