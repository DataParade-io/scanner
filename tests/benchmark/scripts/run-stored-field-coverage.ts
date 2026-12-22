#!/usr/bin/env node
/**
 * Stored-field coverage of the materialized benchmark clones (KDATAP-ac0e6f).
 *
 *   node dist/tests/benchmark/scripts/run-stored-field-coverage.js --root tests/benchmark/heldout/components
 *   node dist/tests/benchmark/scripts/run-stored-field-coverage.js --root tests/benchmark/heldout/components --digest out.json
 *
 * Scans every clone under `<root>/.cache/repos` (default root: tests/benchmark) and prints one line per
 * repository: fields, classified, stores with no classified field, and what was not understood.
 *
 * --digest <file> also writes the SHA-256 of each scan result with `storedFields` and `storedFieldCoverage`
 * removed and the scan duration zeroed. Run it at two commits and compare the files: the digests are
 * equal when the change added the stored-field keys and altered nothing else.
 */
import { createHash } from "crypto";
import fs from "fs";
import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { findPackageRoot } from "../paths";

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const flag = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const packageRoot = findPackageRoot(__dirname);
  const root = path.resolve(packageRoot, flag("--root") ?? "tests/benchmark");
  const digestFile = flag("--digest");
  const reposDir = path.join(root, ".cache", "repos");
  if (!fs.existsSync(reposDir)) throw new Error(`No clones under ${reposDir}; materialize the set first`);
  const only = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--root" && args[index - 1] !== "--digest");
  const clones = fs
    .readdirSync(reposDir)
    .filter((name) => !name.endsWith(".lock") && (only.length === 0 || only.includes(name.split("@")[0])))
    .sort();
  const digests: Record<string, string> = {};
  console.log("repository\tfields\tclassified\tstores\tstores with none\tnot understood\tseconds");
  for (const clone of clones) {
    const started = Date.now();
    const result = await scan(path.join(reposDir, clone), createDefaultScanConfiguration({ enableAiInference: false }));
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const coverage = result.storedFieldCoverage;
    const key = clone.split("@")[0];
    console.log(
      [key, coverage?.fields, coverage?.classified, coverage?.stores, coverage?.storesWithNoClassifiedField, coverage?.notUnderstood.length, seconds].join("\t"),
    );
    if (digestFile) {
      const { storedFields: _fields, storedFieldCoverage: _coverage, ...rest } = result;
      rest.scanResult = { ...rest.scanResult, scanDurationMs: 0 };
      digests[key] = createHash("sha256").update(JSON.stringify(rest)).digest("hex");
    }
  }
  if (digestFile) fs.writeFileSync(digestFile, `${JSON.stringify(digests, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
