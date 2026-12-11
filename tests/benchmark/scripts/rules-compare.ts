#!/usr/bin/env node
/**
 * `pnpm run rules:compare [--base <git-ref>] [--targets <glob>] [--exclude <glob>] [--target-timeout <seconds>] [--shards N] [--fail-on-diff]`
 *
 * Shows which scan outputs a change to the code or the rule packs altered (DATAP-1004).
 * Builds the current working tree and the base ref (in a temporary git worktree), scans the
 * same targets with both builds, and prints identical/changed targets with a short structured
 * diff for each changed one. Full normalized outputs stay on disk under tests/.tmp (gitignored).
 *
 * Targets: every repo in tests/benchmark/.cache/repos (pnpm run benchmark:materialize -- --all)
 * plus every directory in tests/fixtures. Both sides scan the working tree's copies.
 */
import { execFileSync, spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";

import { findPackageRoot } from "../paths";
import {
  formatDiffLines,
  parseCompareArgs,
  summarizeDiff,
  type CompareOptions,
  type Json,
} from "../rules-compare";
import { listTargets, type DumpIndexEntry } from "./rules-compare-dump";

const root = findPackageRoot(__dirname);
const cacheDir = path.join(root, "tests", "benchmark", ".cache", "repos");
const fixturesDir = path.join(root, "tests", "fixtures");
const outRoot = path.join(root, "tests", ".tmp", "rules-compare");

function git(args: string[], cwd: string = root): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function run(command: string, args: string[], cwd: string, label: string): void {
  console.error(`[rules:compare] ${label}`);
  execFileSync(command, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
}

function buildIn(dir: string, label: string): void {
  const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
  run(process.execPath, [tsc, "-p", "tsconfig.json"], dir, `building ${label}`);
}

function runDump(distRoot: string, out: string, options: CompareOptions): Promise<void> {
  const worker = path.join(__dirname, "rules-compare-dump.js");
  const runs = Array.from({ length: options.shards }, (_, shard) => {
    const args = [
      "--max-old-space-size=8192",
      worker,
      "--dist-root", distRoot,
      "--out", out,
      "--cache", cacheDir,
      "--fixtures", fixturesDir,
      "--shard", String(shard),
      "--shards", String(options.shards),
      ...(options.targets ? ["--targets", options.targets] : []),
      "--timeout-ms", String(options.targetTimeoutSeconds * 1000),
      ...(options.exclude ? ["--exclude", options.exclude] : []),
    ];
    return new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, args, { stdio: ["ignore", "inherit", "inherit"] });
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`dump shard ${shard} exited with ${code}`))));
    });
  });
  return Promise.all(runs).then(() => undefined);
}

function readIndex(dir: string): Map<string, DumpIndexEntry> {
  const entries = new Map<string, DumpIndexEntry>();
  for (const name of fs.readdirSync(dir).filter((n) => /^index\.\d+\.json$/.test(n))) {
    for (const entry of JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as DumpIndexEntry[]) {
      entries.set(entry.target, entry);
    }
  }
  return entries;
}

function readDump(dir: string, entry: DumpIndexEntry): Json {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, entry.file))).toString("utf8")) as Json;
}

/** Create the worktree for the base ref and give it dependencies. Returns its path. */
function createBaseWorktree(ref: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-compare-base-"));
  fs.rmSync(dir, { recursive: true });
  git(["worktree", "add", "--detach", dir, ref]);
  const sameLock = (() => {
    try {
      return fs.readFileSync(path.join(dir, "pnpm-lock.yaml"), "utf8") === fs.readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8");
    } catch {
      return false;
    }
  })();
  if (sameLock) {
    fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir");
  } else {
    run("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], dir, "base ref has a different lockfile: installing its dependencies");
  }
  return dir;
}

function removeWorktree(dir: string | undefined): void {
  if (!dir) return;
  try {
    // Unlink the shared node_modules first so nothing can follow the link into the real one.
    const modules = path.join(dir, "node_modules");
    if (fs.existsSync(modules) && fs.lstatSync(modules).isSymbolicLink()) fs.unlinkSync(modules);
    git(["worktree", "remove", "--force", dir]);
  } catch (error) {
    console.error(`[rules:compare] could not remove temporary worktree ${dir}: ${String(error)}`);
  }
}

async function main(): Promise<number> {
  const options = parseCompareArgs(process.argv.slice(2));

  const targets = fs.existsSync(cacheDir) || fs.existsSync(fixturesDir) ? listTargets(cacheDir, fixturesDir, options.targets, options.exclude) : [];
  const hasRepos = fs.existsSync(cacheDir) && fs.readdirSync(cacheDir).length > 0;
  if (!hasRepos) {
    console.error(
      `Corpus cache not found or empty: ${cacheDir}\n` +
        "Materialize it first (clones the pinned benchmark repos):\n" +
        "  pnpm run benchmark:materialize -- --all",
    );
    if (!options.targets) return 1;
    console.error("Continuing with fixtures only because --targets was given.");
  }
  if (targets.length === 0) {
    console.error(`No targets match${options.targets ? ` '${options.targets}'` : ""}.`);
    return 1;
  }

  const baseSha = git(["rev-parse", "--verify", `${options.base}^{commit}`]);
  const headSha = git(["rev-parse", "HEAD"]);
  const dirty = git(["status", "--porcelain", "--untracked-files=no"]) !== "";
  console.error(`[rules:compare] base ${options.base} (${baseSha.slice(0, 9)}), head ${headSha.slice(0, 9)}${dirty ? " + uncommitted changes" : ""}, ${targets.length} targets, ${options.shards} shard(s)`);

  fs.rmSync(outRoot, { recursive: true, force: true });
  const baseOut = path.join(outRoot, "base");
  const headOut = path.join(outRoot, "head");

  let baseDir: string | undefined;
  const cleanup = (): void => removeWorktree(baseDir);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      cleanup();
      process.exit(130);
    });
  }
  try {
    // HEAD (the working tree) is built by the pnpm script before this file runs.
    baseDir = createBaseWorktree(baseSha);
    buildIn(baseDir, `base ${options.base}`);
    await runDump(baseDir, baseOut, options);
    await runDump(root, headOut, options);
  } finally {
    cleanup();
  }

  const baseIndex = readIndex(baseOut);
  const headIndex = readIndex(headOut);
  const names = [...new Set([...baseIndex.keys(), ...headIndex.keys()])].sort();
  const changed: Array<{ target: string; lines: string[] }> = [];
  let identical = 0;
  for (const target of names) {
    const b = baseIndex.get(target);
    const h = headIndex.get(target);
    if (b && h && b.sha === h.sha) {
      identical += 1;
      continue;
    }
    if (!b || !h) {
      changed.push({ target, lines: [`missing in ${b ? "head" : "base"} dump`] });
      continue;
    }
    changed.push({ target, lines: formatDiffLines(summarizeDiff(readDump(baseOut, b), readDump(headOut, h))) });
  }

  const timeouts = names.flatMap((n) =>
    (["base", "head"] as const)
      .filter((side) => (side === "base" ? baseIndex : headIndex).get(n)?.error?.startsWith("TIMEOUT"))
      .map((side) => `TIMEOUT ${n} (${side})`),
  );
  const errored = names.filter((n) => {
    const errors = [baseIndex.get(n)?.error, headIndex.get(n)?.error];
    return errors.some((e) => e && !e.startsWith("TIMEOUT"));
  });
  console.log(`rules:compare  base=${options.base} (${baseSha.slice(0, 9)})  head=${headSha.slice(0, 9)}${dirty ? "+dirty" : ""}`);
  console.log(`targets: ${names.length}  identical: ${identical}  changed: ${changed.length}${errored.length ? `  scan errors: ${errored.length}` : ""}${timeouts.length ? `  timeouts: ${timeouts.length}` : ""}`);
  for (const line of timeouts) console.log(line);
  if (errored.length > 0) console.log(`scan errors in: ${errored.join(", ")}`);
  if (changed.length > 0) {
    console.log("\nchanged targets:");
    for (const { target } of changed) console.log(`  ${target}`);
    for (const { target, lines } of changed) {
      console.log(`\n${target}`);
      for (const line of lines) console.log(`  ${line}`);
    }
  }
  console.log(`\nfull outputs: ${outRoot}  (base/ and head/, gzipped JSON per target)`);
  return options.failOnDiff && changed.length > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  },
);
