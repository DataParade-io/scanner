// Runs one benchmark script in a checkout and writes result.json with the run record it produced.
//
//   node run-layer.mjs --workdir work --script benchmark:stride --side head --sha <sha> --out out
//
// Phases: install, build, materialize (clones for the script's --root), run. The first phase that
// fails ends the run and is reported with the end of its log. Always exits 0 so the other side and
// the comment still run; the result says what failed.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { benchmarkRoot, isSealed } from "./lib.mjs";

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const workdir = path.resolve(arg("workdir") ?? ".");
const script = arg("script");
const side = arg("side");
const sha = arg("sha");
const outDir = path.resolve(arg("out") ?? "out");
if (!script || !side || !sha) {
  console.error("Usage: run-layer.mjs --workdir <dir> --script <name> --side base|head --sha <sha> --out <dir>");
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
const logPath = path.join(outDir, "run.log");
fs.writeFileSync(logPath, "");
const log = { write: (chunk) => fs.appendFileSync(logPath, chunk) };
const TAIL_LINES = 60;
let tail = [];

function remember(chunk) {
  tail = tail.concat(chunk.toString().split("\n")).slice(-TAIL_LINES * 2);
}

function run(command, args) {
  return new Promise((resolve) => {
    const banner = `\n$ ${[command, ...args].join(" ")}\n`;
    process.stdout.write(banner);
    log.write(banner);
    tail = [];
    const child = spawn(command, args, { cwd: workdir, env: process.env });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        process.stdout.write(chunk);
        log.write(chunk);
        remember(chunk);
      });
    }
    child.on("error", (error) => {
      remember(`spawn failed: ${error.message}`);
      resolve(127);
    });
    child.on("close", (code, signal) => {
      if (signal) remember(`killed by ${signal}`);
      resolve(code ?? 1);
    });
  });
}

const runsDir = path.join(workdir, "tests", "benchmark", "history", "runs");
const mismatchesDir = path.join(workdir, "tests", "benchmark", "history", "mismatches");
const listJson = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")) : []);

const result = { script, side, sha, status: "failed", phase: null, exit_code: null, duration_s: null, record: null };

function finish() {
  if (result.status === "failed") {
    result.error_tail = tail.filter((line, i, all) => i < all.length - 1 || line !== "").slice(-TAIL_LINES).join("\n");
  }
  fs.writeFileSync(path.join(outDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(`\nresult: ${result.status}${result.phase ? ` (${result.phase})` : ""}`);
  process.exit(0);
}

const pkg = JSON.parse(fs.readFileSync(path.join(workdir, "package.json"), "utf8"));
const command = pkg.scripts?.[script];
if (isSealed(script, command)) {
  result.phase = "guard";
  tail = ["Refusing to run a script that names the sealed test set."];
  finish();
}
if (!command) {
  result.status = "absent";
  finish();
}

const root = benchmarkRoot(command);
const steps = [
  ["install", "pnpm", ["install", "--frozen-lockfile"]],
  ["build", "pnpm", ["run", "build"]],
  ["materialize", "node", ["dist/tests/benchmark/scripts/materialize-repo.js", ...(root ? ["--root", root] : []), "--all"]],
];
for (const [phase, cmd, args] of steps) {
  const code = await run(cmd, args);
  if (code !== 0) {
    result.phase = phase;
    result.exit_code = code;
    finish();
  }
}

const recordsBefore = new Set(listJson(runsDir));
const mismatchesBefore = new Set(listJson(mismatchesDir));
const started = Date.now();
result.exit_code = await run("pnpm", ["run", script]);
result.duration_s = Math.round((Date.now() - started) / 1000);
result.phase = "run";

const newRecords = listJson(runsDir).filter((f) => !recordsBefore.has(f)).sort();
for (const file of listJson(mismatchesDir).filter((f) => !mismatchesBefore.has(f))) {
  fs.mkdirSync(path.join(outDir, "mismatches"), { recursive: true });
  fs.copyFileSync(path.join(mismatchesDir, file), path.join(outDir, "mismatches", file));
}

if (result.exit_code !== 0) finish();
if (newRecords.length !== 1) {
  tail.push(`Expected one new run record in tests/benchmark/history/runs/, found ${newRecords.length}.`);
  finish();
}
result.record_file = newRecords[0];
result.record = JSON.parse(fs.readFileSync(path.join(runsDir, newRecords[0]), "utf8"));
result.commit_mismatch = result.record.scanner_commit !== sha;
result.status = "ok";
result.phase = null;
finish();
