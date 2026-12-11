#!/usr/bin/env node
/**
 * Worker for `pnpm run rules:compare` (DATAP-1004). Scans a shard of the targets with the
 * build found under --dist-root and writes one normalized, gzipped JSON file per target plus
 * an index. The same worker (from HEAD) dumps both sides, so the dump logic cannot differ.
 *
 *   node dist/tests/benchmark/scripts/rules-compare-dump.js --dist-root <worktree> --out <dir>
 *     --cache <repos dir> --fixtures <fixtures dir> --shard 0 --shards 1 [--targets <glob>] [--timeout-ms 600000] [--exclude <glob>]
 */
import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";

import {
  belongsToShard,
  matchesTargets,
  normalizeScanOutput,
  safeTargetName,
  stableStringify,
} from "../rules-compare";

export interface DumpIndexEntry {
  target: string;
  file: string;
  sha: string;
  /** Set when the scan threw; the dump then holds `{ error }`. */
  error?: string;
}

interface ScannerModule {
  scan: (root: string, config: unknown) => Promise<Record<string, unknown>>;
  createDefaultScanConfiguration: (overrides: Record<string, unknown>) => unknown;
}

/** Sections of the scan return value that rule packs can change. File contents and the ingest ledger are left out. */
const DUMPED_SECTIONS = ["scanResult", "findings", "occurrences", "dataItems"] as const;

export function listTargets(cacheDir: string, fixturesDir: string, glob: string | undefined, exclude?: string): Array<[string, string]> {
  const dirsIn = (root: string): string[] =>
    fs.existsSync(root)
      ? fs
          .readdirSync(root)
          .filter((name) => fs.statSync(path.join(root, name)).isDirectory())
      : [];
  const targets: Array<[string, string]> = [
    ...dirsIn(cacheDir)
      // Skip in-progress materialization leftovers (<key>@<sha>.staging-*).
      .filter((name) => !/\.(staging-.*|lock)$/.test(name))
      .map((name): [string, string] => [name, path.join(cacheDir, name)]),
    ...dirsIn(fixturesDir).map((name): [string, string] => [`fixture:${name}`, path.join(fixturesDir, name)]),
  ];
  return targets
    .filter(([key]) => matchesTargets(key, glob) && (exclude === undefined || !matchesTargets(key, exclude))).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function writeEntry(out: string, key: string, payload: unknown, error?: string): DumpIndexEntry {
  const file = `${safeTargetName(key)}.json.gz`;
  const text = stableStringify(normalizeScanOutput(payload));
  fs.writeFileSync(path.join(out, file), zlib.gzipSync(text));
  const sha = crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
  return { target: key, file, sha, ...(error ? { error } : {}) };
}

/** Child mode: scan one target and leave its index entry next to the dump. */
async function scanOne(distRoot: string, out: string, key: string, dir: string): Promise<void> {
  // Load the scanner of the ref under test; this file itself always comes from HEAD.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const scanner = require(path.join(distRoot, "dist", "src", "index.js")) as ScannerModule;
  let payload: unknown;
  let error: string | undefined;
  try {
    const config = scanner.createDefaultScanConfiguration({ enableAiInference: false });
    const result = await scanner.scan(dir, config);
    payload = Object.fromEntries(DUMPED_SECTIONS.map((section) => [section, result[section]]));
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    payload = { error };
  }
  const entry = writeEntry(out, key, payload, error);
  fs.writeFileSync(path.join(out, `${entry.file}.entry`), JSON.stringify(entry));
}

/** Run one target in its own process so a hang can be killed after timeoutMs. */
function scanInChild(
  distRoot: string,
  out: string,
  key: string,
  dir: string,
  timeoutMs: number,
): Promise<DumpIndexEntry> {
  const entryPath = path.join(out, `${safeTargetName(key)}.json.gz.entry`);
  fs.rmSync(entryPath, { force: true });
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--max-old-space-size=8192", __filename, "--single", key, "--dir", dir, "--dist-root", distRoot, "--out", out],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (!timedOut && code === 0 && fs.existsSync(entryPath)) {
        const entry = JSON.parse(fs.readFileSync(entryPath, "utf8")) as DumpIndexEntry;
        fs.rmSync(entryPath, { force: true });
        resolve(entry);
        return;
      }
      const error = timedOut
        ? `TIMEOUT after ${Math.round(timeoutMs / 1000)}s`
        : `scan process died (${signal ?? `exit ${code}`})`;
      resolve(writeEntry(out, key, { error }, error));
    });
  });
}

async function main(): Promise<void> {
  const args = new Map<string, string>();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args.set(argv[i], argv[i + 1]);
  const need = (flag: string): string => {
    const value = args.get(flag);
    if (value === undefined) throw new Error(`Missing ${flag}`);
    return value;
  };
  const out = need("--out");
  fs.mkdirSync(out, { recursive: true });
  if (args.has("--single")) {
    await scanOne(need("--dist-root"), out, need("--single"), need("--dir"));
    return;
  }
  const shard = Number(args.get("--shard") ?? 0);
  const shards = Number(args.get("--shards") ?? 1);
  const timeoutMs = Number(args.get("--timeout-ms") ?? 600_000);
  const targets = listTargets(need("--cache"), need("--fixtures"), args.get("--targets"), args.get("--exclude")).filter((_, i) =>
    belongsToShard(i, shard, shards),
  );
  const index: DumpIndexEntry[] = [];
  for (const [key, dir] of targets) {
    const entry = await scanInChild(need("--dist-root"), out, key, dir, timeoutMs);
    index.push(entry);
    console.error(`[shard ${shard}] ${key} ${entry.sha}${entry.error ? ` ERROR ${entry.error.slice(0, 80)}` : ""}`);
  }
  fs.writeFileSync(path.join(out, `index.${shard}.json`), JSON.stringify(index));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
