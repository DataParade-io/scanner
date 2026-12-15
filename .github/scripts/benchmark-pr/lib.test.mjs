// Synthetic-data tests for the benchmark PR helpers: node --test .github/scripts/benchmark-pr/
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { COMMENT_MARKER, discoverLayers, formatDelta, renderComment } from "./lib.mjs";

const scripts = {
  "benchmark:materialize": "pnpm run build && node dist/tests/benchmark/scripts/materialize-repo.js",
  "benchmark:run": "pnpm run build && node dist/tests/benchmark/run-benchmark.js",
  "benchmark:scorecard": "pnpm run build && node dist/tests/benchmark/run-four-layer-scorecard.js",
  "benchmark:scorecard:mismatches": "pnpm run build && node dist/tests/benchmark/run-four-layer-scorecard.js --mismatches",
  "benchmark:scorecard:flows-dev": "pnpm run build && node dist/tests/benchmark/run-four-layer-scorecard.js --root tests/benchmark/heldout/flows",
  "benchmark:third-parties": "pnpm run build && node dist/tests/benchmark/scripts/run-third-party-report.js",
  "benchmark:third-parties:mismatches": "pnpm run build && node dist/tests/benchmark/scripts/run-third-party-report.js --mismatches",
  "benchmark:third-parties:check": "pnpm run build && node dist/tests/benchmark/scripts/run-third-party-report.js --check-only",
  "benchmark:third-parties:sealed": "pnpm run build && node dist/tests/benchmark/scripts/run-third-party-report.js --root ../scanner-testset-sealed",
  "benchmark:check:components-dev": "pnpm run build && node dist/tests/benchmark/scripts/check-components-labels.js --root tests/benchmark/heldout/components",
  "benchmark:boundaries": "pnpm run build && node dist/tests/benchmark/scripts/run-boundary-report.js",
  "benchmark:boundaries:dev": "pnpm run build && node dist/tests/benchmark/scripts/run-boundary-report.js --root tests/benchmark/heldout/boundaries",
};

test("discovers eval scripts, prefers :mismatches, picks up dev sets, skips the sealed set", () => {
  const layers = discoverLayers(scripts);
  assert.deepEqual(
    layers.map((l) => l.script),
    [
      "benchmark:boundaries",
      "benchmark:boundaries:dev",
      "benchmark:scorecard:flows-dev",
      "benchmark:scorecard:mismatches",
      "benchmark:third-parties:mismatches",
    ],
  );
  assert.equal(layers.find((l) => l.script === "benchmark:boundaries:dev").root, "tests/benchmark/heldout/boundaries");
  assert.equal(layers.find((l) => l.script === "benchmark:boundaries").root, null);
  assert.equal(layers.find((l) => l.script === "benchmark:scorecard:mismatches").slug, "scorecard-mismatches");
});

test("the repository's package.json runs the LINDDUN layers on the main and development sets", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  const layers = discoverLayers(pkg.scripts);
  const linddun = layers.filter((l) => l.script.startsWith("benchmark:linddun"));
  assert.deepEqual(
    linddun.map((l) => [l.script, l.root]),
    [
      ["benchmark:linddun-dev:mismatches", "tests/benchmark/heldout/linddun"],
      ["benchmark:linddun:mismatches", null],
    ],
  );
});

test("formats deltas in percentage points for rates and signed counts otherwise", () => {
  assert.equal(formatDelta("recall", 0.5, 0.525), "+2.5 pp");
  assert.equal(formatDelta("components_precision", 0.9, 0.8), "−10.0 pp");
  assert.equal(formatDelta("recall", 0.5, 0.5001), "+<0.1 pp");
  assert.equal(formatDelta("gold", 10, 12), "+2");
  assert.equal(formatDelta("gold", 12, 12), "0");
  assert.equal(formatDelta("gold", undefined, 12), "n/a");
});

const ok = (side, script, metrics, sha) => ({
  script,
  side,
  sha,
  status: "ok",
  phase: null,
  exit_code: 0,
  duration_s: 42,
  record: { scanner_commit: sha, dirty: false, packets: 3, metrics },
  commit_mismatch: false,
});

test("renders base, head and delta, and shows failures with their log tail", () => {
  const results = [
    ok("base", "benchmark:stride", { labels: 10, hits: 5, recall: 0.5, precision: 1, recall_lower: 0.2 }, "aaaa1111"),
    ok("head", "benchmark:stride", { labels: 10, hits: 6, recall: 0.6, precision: 1, recall_lower: 0.3 }, "bbbb2222"),
    ok("base", "benchmark:boundaries", { flow_recall: 0.1 }, "aaaa1111"),
    {
      script: "benchmark:boundaries",
      side: "head",
      sha: "bbbb2222",
      status: "failed",
      phase: "run",
      exit_code: 1,
      error_tail: "TypeError: synthetic failure\n    at scoreFlows",
    },
  ];
  const layers = [{ script: "benchmark:stride" }, { script: "benchmark:boundaries" }, { script: "benchmark:boundaries:dev" }];
  const body = renderComment({
    results,
    layers,
    context: { headSha: "bbbb2222", baseSha: "aaaa1111", baseRef: "develop", runUrl: "https://example.test/run/1", updatedAt: "T" },
  });
  assert.ok(body.startsWith(COMMENT_MARKER));
  assert.match(body, /\| `recall` \| 50\.0% \| 60\.0% \| \+10\.0 pp \|/);
  assert.match(body, /\| `hits` \| 5 \| 6 \| \+1 \|/);
  assert.doesNotMatch(body.split("<details>")[0], /recall_lower/);
  assert.match(body, /\*\*FAILED\*\* \(run, exit 1\)/);
  assert.match(body, /TypeError: synthetic failure/);
  assert.match(body, /\| `benchmark:boundaries:dev` \| not run \| not run \|/);
  assert.match(body, /\| `flow_recall` \| 10\.0% \| – \| n\/a \|/);
});
