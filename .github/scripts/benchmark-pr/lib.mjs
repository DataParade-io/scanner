// Shared helpers for the benchmark PR workflow (.github/workflows/benchmark-pr.yml).
// Plain Node, no dependencies, so the comment job needs no install.

export const COMMENT_MARKER = "<!-- benchmark-pr-comment -->";

// The sealed test set lives in a private repository and must never be run or read here.
const SEALED = /sealed|testset/i;

// Scripts whose command runs one of these writes an eval-run/1 record (tests/benchmark/history/README.md).
const REPORTER = /dist\/tests\/benchmark\/(run-four-layer-scorecard|scripts\/run-[a-z0-9-]+-report)\.js/;

// Flags that make a run partial or skip the record.
const PARTIAL = /--(check-only|elements|accepted-only|no-history)\b/;

export function isSealed(name, command = "") {
  return SEALED.test(name) || SEALED.test(command);
}

/**
 * Benchmark scripts to run, from package.json scripts. A script qualifies when its command runs an
 * eval reporter on a full set. When `<name>:mismatches` exists, only that variant is kept: it scores
 * the same run and also writes the mismatch file.
 */
export function discoverLayers(scripts) {
  const names = Object.keys(scripts).filter((name) => {
    const command = scripts[name];
    return (
      name.startsWith("benchmark:") &&
      REPORTER.test(command) &&
      !PARTIAL.test(command) &&
      !isSealed(name, command)
    );
  });
  const kept = names.filter((name) => !names.includes(`${name}:mismatches`));
  return kept.sort().map((script) => ({ script, slug: slugify(script), root: benchmarkRoot(scripts[script]) }));
}

export function slugify(script) {
  return script.replace(/^benchmark:/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
}

/** The `--root <dir>` of a benchmark command, or null for the default root. */
export function benchmarkRoot(command) {
  const match = /--root\s+(\S+)/.exec(command ?? "");
  return match ? match[1] : null;
}

// ---- rendering ----

const RATE = /(recall|precision|accuracy)$/;
// Kept out of the headline table (still listed under "All metrics").
const SECONDARY = /(_lower|_upper|as_called|declared_only|cdn_)/;

export function isRate(key) {
  return RATE.test(key);
}

function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

export function formatValue(key, value) {
  if (value === undefined || value === null) return "–";
  return isRate(key) ? pct(value) : String(value);
}

export function formatDelta(key, base, head) {
  if (typeof base !== "number" || typeof head !== "number") return "n/a";
  const diff = head - base;
  if (isRate(key)) {
    const pp = diff * 100;
    if (pp === 0) return "0.0 pp";
    const text = Math.abs(pp) < 0.05 ? "<0.1" : Math.abs(pp).toFixed(1);
    return `${pp > 0 ? "+" : "−"}${text} pp`;
  }
  if (diff === 0) return "0";
  const rounded = Number.isInteger(diff) ? diff : Number(diff.toFixed(3));
  return rounded > 0 ? `+${rounded}` : `−${Math.abs(rounded)}`;
}

/** Metric keys in record order (head first); `headline` leaves out bounds and diagnostic slices. */
export function metricKeys(baseMetrics, headMetrics) {
  const keys = [];
  for (const metrics of [headMetrics, baseMetrics]) {
    for (const key of Object.keys(metrics ?? {})) if (!keys.includes(key)) keys.push(key);
  }
  return {
    headline: keys.filter((key) => !SECONDARY.test(key)),
    all: keys,
  };
}

function shortSha(sha) {
  return sha ? sha.slice(0, 8) : "?";
}

function statusCell(result) {
  if (!result) return "not run";
  if (result.status === "ok") {
    const notes = [`ok, ${result.duration_s}s`];
    if (result.record?.dirty) notes.push("dirty tree");
    if (result.commit_mismatch) notes.push(`record names ${shortSha(result.record?.scanner_commit)}`);
    return notes.join(", ");
  }
  if (result.status === "absent") return "script not in this commit";
  return `**FAILED** (${result.phase}, exit ${result.exit_code ?? "?"})`;
}

function fence(text) {
  const body = (text ?? "").replace(/```/g, "ʼʼʼ");
  return "```text\n" + body + "\n```";
}

function renderLayer(script, base, head) {
  const lines = [];
  lines.push(`### \`${script}\``);
  lines.push("");
  lines.push(`Base: ${statusCell(base)}. Head: ${statusCell(head)}.`);
  lines.push("");
  const baseMetrics = base?.status === "ok" ? base.record.metrics : null;
  const headMetrics = head?.status === "ok" ? head.record.metrics : null;
  if (baseMetrics || headMetrics) {
    const { headline, all } = metricKeys(baseMetrics, headMetrics);
    lines.push("| Metric | Base | Head | Delta |");
    lines.push("| --- | ---: | ---: | ---: |");
    for (const key of headline) {
      lines.push(
        `| \`${key}\` | ${formatValue(key, baseMetrics?.[key])} | ${formatValue(key, headMetrics?.[key])} | ${formatDelta(key, baseMetrics?.[key], headMetrics?.[key])} |`,
      );
    }
    const packets = [base?.record?.packets, head?.record?.packets];
    lines.push(`| packets | ${packets[0] ?? "–"} | ${packets[1] ?? "–"} | ${formatDelta("packets", packets[0], packets[1])} |`);
    lines.push("");
    const secondary = all.filter((key) => !headline.includes(key));
    if (secondary.length > 0) {
      lines.push("<details><summary>All metrics</summary>");
      lines.push("");
      lines.push("| Metric | Base | Head | Delta |");
      lines.push("| --- | ---: | ---: | ---: |");
      for (const key of all) {
        lines.push(
          `| \`${key}\` | ${formatValue(key, baseMetrics?.[key])} | ${formatValue(key, headMetrics?.[key])} | ${formatDelta(key, baseMetrics?.[key], headMetrics?.[key])} |`,
        );
      }
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }
  }
  for (const [side, result] of [["Base", base], ["Head", head]]) {
    if (result && result.status === "failed") {
      lines.push(`<details><summary>${side} error tail (${result.phase})</summary>`);
      lines.push("");
      lines.push(fence(result.error_tail));
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }
  }
  return lines.join("\n");
}

/**
 * The comment body. `results` are result.json objects from run-layer.mjs; `layers` is the
 * discovered layer list, so a layer whose job never reported still shows up.
 */
export function renderComment({ results, layers, context }) {
  const bySide = { base: new Map(), head: new Map() };
  for (const result of results) bySide[result.side]?.set(result.script, result);
  const scripts = [...new Set([...layers.map((layer) => layer.script), ...results.map((r) => r.script)])].sort();

  const lines = [COMMENT_MARKER, "## Benchmark numbers (CI)", ""];
  lines.push(
    `Head \`${shortSha(context.headSha)}\` against base \`${shortSha(context.baseSha)}\` (merge-base with \`${context.baseRef}\`).` +
      (context.runUrl ? ` [Workflow run](${context.runUrl}).` : ""),
  );
  lines.push("");
  lines.push(
    "Every number below is read from the `eval-run/1` record that the benchmark script wrote in this run. A script that fails is shown as FAILED with the end of its log; nothing is estimated. These numbers are the source of truth for merging (docs/eval-improvement-loop.md).",
  );
  lines.push("");

  const failedHead = scripts.filter((script) => bySide.head.get(script)?.status !== "ok");
  lines.push("| Layer | Base | Head |");
  lines.push("| --- | --- | --- |");
  for (const script of scripts) {
    lines.push(`| \`${script}\` | ${statusCell(bySide.base.get(script))} | ${statusCell(bySide.head.get(script))} |`);
  }
  lines.push("");
  for (const script of scripts) {
    lines.push(renderLayer(script, bySide.base.get(script), bySide.head.get(script)));
  }
  lines.push(
    `<sub>Updated ${context.updatedAt ?? new Date().toISOString()}. Mismatch files and full logs are in the run's artifacts.${
      failedHead.length > 0 ? ` ${failedHead.length} head layer(s) did not produce numbers.` : ""
    }</sub>`,
  );
  return truncate(lines.join("\n"));
}

// GitHub rejects comment bodies over 65,536 characters.
const MAX_BODY = 65000;

function truncate(body) {
  if (body.length <= MAX_BODY) return body;
  const note = "\n\n_Comment truncated; see the workflow run summary for the full text._";
  return body.slice(0, MAX_BODY - note.length) + note;
}
