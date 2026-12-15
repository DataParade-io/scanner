#!/usr/bin/env node
/**
 * Checks the labels of one layer of a benchmark root against the pinned clones, without running the scanner.
 *
 *   node dist/tests/benchmark/scripts/check-components-labels.js --root tests/benchmark/heldout/components [packet ...]
 *   node dist/tests/benchmark/scripts/check-components-labels.js --root tests/benchmark/heldout/data-flows --layer data_flows
 *
 * `--layer` is `components` (default) or `data_flows`. For every record in annotations/<layer>.yaml it checks that
 * the cited file (evidence and every entry of evidence_locations) exists in the clone, lies inside the manifest
 * scope, and that the cited lines exist (1 <= start <= end <= number of lines). It also checks that every
 * exhaustive-scope file of layer-scopes.yaml exists. Exit code 1 when any problem is found. Needs the root's
 * `benchmark:materialize:*` script first.
 */
import fs from "fs";
import path from "path";

import { loadAnnotations, loadBenchmarkManifest, loadLayerScopes } from "../manifest";
import { findPackageRoot } from "../paths";
import { getReposMetadataRoot, resolveMaterializedRepoPath } from "../run-benchmark";
import type { AnnotationEvidence, BenchmarkLayer } from "../schema";

const CHECKED_LAYERS: readonly BenchmarkLayer[] = ["components", "data_flows"];

export function lineCount(file: string): number {
  const text = fs.readFileSync(file, "utf8");
  if (text.length === 0) return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

function inScope(relPath: string, include: string[]): boolean {
  return include.some((entry) => {
    const normalized = entry.replace(/\/+$/, "");
    return relPath === normalized || relPath.startsWith(`${normalized}/`);
  });
}

export function checkEvidence(clone: string, evidence: AnnotationEvidence, include: string[]): string[] {
  const problems: string[] = [];
  const rel = evidence.file_path;
  if (path.isAbsolute(rel) || rel.split("/").includes("..")) {
    return [`${rel}: path must be relative to the repository root`];
  }
  const abs = path.join(clone, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return [`${rel}: file does not exist in the pinned clone`];
  }
  if (!inScope(rel, include)) problems.push(`${rel}: outside the manifest scope`);
  const total = lineCount(abs);
  if (evidence.start_line < 1 || evidence.end_line < evidence.start_line || evidence.end_line > total) {
    problems.push(`${rel}:${evidence.start_line}-${evidence.end_line}: lines do not exist (file has ${total})`);
  }
  return problems;
}

export function checkPacket(benchmarkRoot: string, repoKey: string, layer: BenchmarkLayer = "components"): string[] {
  const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), repoKey);
  const manifest = loadBenchmarkManifest(repoDir);
  const clone = resolveMaterializedRepoPath(repoKey, benchmarkRoot);
  if (!fs.existsSync(clone)) return [`clone missing at ${clone} (run the root's benchmark:materialize script)`];
  const problems: string[] = [];
  for (const record of loadAnnotations(repoDir, layer)) {
    const places = record.evidence_locations ?? [record.evidence];
    for (const place of places) {
      for (const problem of checkEvidence(clone, place, manifest.scope.include)) {
        problems.push(`${record.id}: ${problem}`);
      }
    }
  }
  const scope = loadLayerScopes(repoDir).get(layer);
  if (!scope) problems.push(`layer-scopes.yaml has no ${layer} entry`);
  for (const file of scope?.exhaustive_scope_files ?? []) {
    const abs = path.join(clone, file);
    if (!fs.existsSync(abs)) problems.push(`layer-scopes: ${file} does not exist in the pinned clone`);
    else if (!inScope(file, manifest.scope.include)) problems.push(`layer-scopes: ${file} is outside the manifest scope`);
  }
  return problems;
}

function main(): void {
  const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
  const rootFlag = rawArgs.indexOf("--root");
  const rootArg = rootFlag >= 0 ? rawArgs[rootFlag + 1] : undefined;
  if (!rootArg) throw new Error("--root <dir> is required");
  const benchmarkRoot = path.resolve(findPackageRoot(__dirname), rootArg);
  const layerFlag = rawArgs.indexOf("--layer");
  const layer = (layerFlag >= 0 ? rawArgs[layerFlag + 1] : "components") as BenchmarkLayer;
  if (!CHECKED_LAYERS.includes(layer)) throw new Error(`--layer must be one of ${CHECKED_LAYERS.join(", ")}`);
  const flagArgs = new Set([rootFlag, rootFlag + 1, ...(layerFlag >= 0 ? [layerFlag, layerFlag + 1] : [])]);
  const named = rawArgs.filter((_, index) => !flagArgs.has(index));
  const reposRoot = getReposMetadataRoot(benchmarkRoot);
  const keys =
    named.length > 0
      ? named
      : fs
          .readdirSync(reposRoot, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .sort();
  let failed = false;
  for (const key of keys) {
    const problems = checkPacket(benchmarkRoot, key, layer);
    const count = loadAnnotations(path.join(reposRoot, key), layer).length;
    console.log(`${key}: ${count} records, ${problems.length} problems`);
    for (const problem of problems) console.log(`  ${problem}`);
    if (problems.length > 0) failed = true;
  }
  if (failed) process.exit(1);
}

if (require.main === module) main();
