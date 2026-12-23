#!/usr/bin/env node
/**
 * Join the partial censuses of chunks into one complete census per file.
 *
 *   node dist/tests/benchmark/scripts/join-stored-field-chunks.js --chunks <file or folder> [--chunks ...] \
 *     --out-dir <dir> [--source <source tree>]
 *
 * Every census of the given files and folders is grouped by its `file_path`. A group of one census is checked and
 * written as it is (made complete when it accounts for the whole file). With --source the joined census is also
 * checked against the file text, which is how a gap (a non-blank line that no chunk accounts for) is found.
 * Fails with the problems, and writes nothing for that file, on an overlap between chunks, a gap or a duplicate id.
 * The messages hold line numbers, entity names and ids, never file text.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import {
  type StoredFieldCensus,
  parseStoredFieldCensus,
} from "../stored-field-census";
import {
  censusFileName,
  censusToYaml,
  joinChunkCensuses,
} from "../stored-field-join";

function values(args: string[], name: string): string[] {
  const out: string[] = [];
  args.forEach((a, i) => {
    if (a === name && args[i + 1] !== undefined) out.push(args[i + 1]!);
  });
  return out;
}

function files(target: string): string[] {
  return fs.statSync(target).isDirectory()
    ? fs
        .readdirSync(target)
        .filter((n) => n.endsWith(".yaml"))
        .sort()
        .map((n) => path.join(target, n))
    : [target];
}

function main(): number {
  const args = process.argv.slice(2);
  const targets = values(args, "--chunks");
  const outDir = values(args, "--out-dir")[0];
  const source = values(args, "--source")[0];
  if (targets.length === 0 || !outDir) {
    console.error(
      "Usage: --chunks <file or folder> [--chunks ...] --out-dir <dir> [--source <source tree>]",
    );
    return 2;
  }
  const groups = new Map<string, StoredFieldCensus[]>();
  const problems: string[] = [];
  for (const target of targets)
    for (const file of files(path.resolve(target))) {
      try {
        const census = parseStoredFieldCensus(
          YAML.parse(fs.readFileSync(file, "utf8")),
          file,
        );
        groups.set(census.file_path, [
          ...(groups.get(census.file_path) ?? []),
          census,
        ]);
      } catch (error) {
        problems.push(
          `${path.basename(file)}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  fs.mkdirSync(outDir, { recursive: true });
  const written = new Map<string, string>();
  for (const [filePath, chunks] of [...groups].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    let text: string | undefined;
    if (source) {
      const full = path.join(source, filePath);
      if (fs.existsSync(full)) text = fs.readFileSync(full, "utf8");
      else problems.push(`${filePath}: is not in ${source}`);
    }
    const result = joinChunkCensuses(chunks, { text });
    if (!result.census) {
      problems.push(...result.problems);
      continue;
    }
    const target = path.join(outDir, censusFileName(filePath));
    const clash = written.get(target);
    if (clash) {
      problems.push(
        `${filePath}: would overwrite the census of ${clash} (same file name); join them in separate folders`,
      );
      continue;
    }
    written.set(target, filePath);
    fs.writeFileSync(target, censusToYaml(result.census));
    console.log(
      `${filePath}: ${chunks.length} chunk(s), ${result.census.fields.length} fields, joined into ${target}`,
    );
  }
  if (problems.length > 0) console.log(problems.join("\n"));
  return problems.length === 0 ? 0 : 1;
}

process.exitCode = main();
