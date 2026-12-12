#!/usr/bin/env node
/**
 * Materialize a pinned benchmark repository for local development.
 *
 *   node dist/tests/benchmark/scripts/materialize-repo.js vgs-django
 *   node dist/tests/benchmark/scripts/materialize-repo.js easy-school
 *   node dist/tests/benchmark/scripts/materialize-repo.js --all
 *   node dist/tests/benchmark/scripts/materialize-repo.js juice-shop
 *   node dist/tests/benchmark/scripts/materialize-repo.js --root tests/benchmark/heldout/third-party --all
 *
 * --root <dir> (relative to the package root) materializes the packets of a separate benchmark
 * root, for example the held-out third-party set, into <dir>/.cache/repos.
 *
 * --all covers the four-layer corpus in repos/ and the STRIDE-only packets in stride-packets/
 * (DATAP-977). Not invoked by CI or pnpm test.
 */
import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import YAML from "yaml";

import { sparseConeDirectories } from "../materialize-paths";
import {
  createNodeMaterializeDeps,
  runMaterializeOrchestration,
} from "../materialize-orchestrator";
import { findPackageRoot, resolveDefaultBenchmarkRoot } from "../paths";

const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
const rootFlag = rawArgs.indexOf("--root");
const rootArg = rootFlag >= 0 ? rawArgs[rootFlag + 1] : undefined;
if (rootFlag >= 0 && !rootArg) {
  throw new Error("--root needs a directory");
}
const benchmarkRoot = rootArg
  ? path.resolve(findPackageRoot(__dirname), rootArg)
  : resolveDefaultBenchmarkRoot(__dirname);
const reposRoot = path.join(benchmarkRoot, "repos");
const stridePacketsRoot = path.join(benchmarkRoot, "stride-packets");
const cacheRoot = path.join(benchmarkRoot, ".cache", "repos");

function usage(): void {
  console.log(
    "Usage: node dist/tests/benchmark/scripts/materialize-repo.js [--root <dir>] <repo-key> | --all",
  );
  console.log("Example: pnpm run benchmark:materialize vgs-django");
}

function listRepoKeys(): string[] {
  const keys = new Set<string>();
  for (const root of [reposRoot, stridePacketsRoot]) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) keys.add(entry.name);
    }
  }
  return [...keys].sort();
}

/** The packet folder: the four-layer corpus first, then STRIDE-only packets. */
function packetDir(repoKey: string): string | null {
  for (const root of [reposRoot, stridePacketsRoot]) {
    if (fs.existsSync(path.join(root, repoKey))) return path.join(root, repoKey);
  }
  return null;
}

function loadManifest(repoKey: string): Record<string, unknown> {
  const manifestPath = path.join(packetDir(repoKey) ?? path.join(reposRoot, repoKey), "manifest.yaml");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest for repo key '${repoKey}'`);
  }
  const parsed = YAML.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`Invalid manifest YAML at ${manifestPath}`);
  }
  return parsed as Record<string, unknown>;
}

function readHeadFromDir(targetDir: string): string {
  return execSync("git rev-parse HEAD", {
    cwd: targetDir,
    encoding: "utf8",
  });
}

function cloneAndConfigure(
  targetDir: string,
  cloneUrl: string,
  commit: string,
  include: string[],
): void {
  // Fetch only the pinned commit, without history or blobs outside the sparse scope
  // (DATAP-977): the clone holds one tree, not the whole repository.
  execSync(`git init --quiet ${targetDir}`, { stdio: "inherit" });
  execSync(`git remote add origin ${cloneUrl}`, { cwd: targetDir, stdio: "inherit" });
  if (include.length > 0) {
    const sparsePaths = sparseConeDirectories(include);
    execSync("git sparse-checkout init --cone", { cwd: targetDir, stdio: "inherit" });
    execSync(`git sparse-checkout set ${sparsePaths.map((p) => JSON.stringify(p)).join(" ")}`, {
      cwd: targetDir,
      stdio: "inherit",
    });
  }
  execSync(`git fetch --quiet --depth 1 --filter=blob:none origin ${commit}`, {
    cwd: targetDir,
    stdio: "inherit",
  });
  execSync(`git checkout --quiet ${commit}`, { cwd: targetDir, stdio: "inherit" });
}

function materializeRepo(repoKey: string): void {
  const manifest = loadManifest(repoKey);
  const repository = String(manifest.repository ?? "");
  const commit = String(manifest.commit ?? "");
  const scope = manifest.scope as { include?: unknown } | undefined;
  const include = Array.isArray(scope?.include)
    ? scope.include.map((entry) => String(entry))
    : [];

  if (!repository || !/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error(`Manifest for '${repoKey}' must define repository and full commit SHA`);
  }

  const targetDir = path.join(cacheRoot, `${repoKey}@${commit}`);
  const cloneUrl = `https://github.com/${repository}.git`;
  const deps = createNodeMaterializeDeps(readHeadFromDir);

  const result = runMaterializeOrchestration({
    cacheRoot,
    targetDir,
    commit,
    includePaths: include,
    currentPid: process.pid,
    deps,
    materializeToStaging: (stagingDir) => {
      console.log(`Cloning ${repository} at ${commit} ...`);
      cloneAndConfigure(stagingDir, cloneUrl, commit, include);
    },
  });

  if (result.action === "used-existing") {
    console.log(`Already materialized: ${targetDir}`);
  } else {
    console.log(`Materialized ${repoKey} -> ${targetDir}`);
  }

  printInstructions(repoKey, targetDir, manifest);
}

function printInstructions(
  repoKey: string,
  targetDir: string,
  manifest: Record<string, unknown>,
): void {
  const scope = manifest.scope as { include?: unknown } | undefined;
  const include = Array.isArray(scope?.include)
    ? scope.include.map((entry) => String(entry))
    : [];
  console.log("");
  console.log("Local benchmark development:");
  console.log(`  Repo key:     ${repoKey}`);
  console.log(`  Clone path:   ${targetDir}`);
  console.log(`  Pinned commit: ${manifest.commit}`);
  if (include.length > 0) {
    console.log(`  Sparse scope: ${include.join(", ")}`);
  }
  console.log("  Review annotations in " + path.relative(process.cwd(), path.join(reposRoot, repoKey, "annotations")) + "/");
  console.log("  Run unit tests: pnpm test tests/unit/benchmark/");
}

const args = rawArgs.filter((_, index) => rootFlag < 0 || (index !== rootFlag && index !== rootFlag + 1));
if (args.length === 0) {
  usage();
  process.exit(1);
}

if (args[0] === "--all") {
  for (const key of listRepoKeys()) {
    materializeRepo(key);
  }
} else {
  const repoKey = args[0];
  if (!packetDir(repoKey)) {
    throw new Error(`Unknown repo key '${repoKey}'. Known: ${listRepoKeys().join(", ")}`);
  }
  materializeRepo(repoKey);
}
