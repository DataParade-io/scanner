/**
 * Precision of each scorecard layer under two scopes, with the closed-world cap of each.
 *
 * Headline precision counts only predictions in fully labelled files: the `exhaustive_scope_files`
 * and `concept_scopes` of layer-scopes.yaml (owner decision 2026-12-14, tests/benchmark/README.md).
 * `partial_scope_files` lists files that were read for a layer and are not fully labelled. The
 * read-scope precision counts predictions in both, which is how precision was counted before the
 * decision, so runs on either side of a scope change can be compared.
 *
 * The cap is the precision the same run would have if every accepted gold record in the scope were
 * matched: min(gold in scope, predicted) / predicted. A cap far below 1 means the scope holds many
 * more predictions than labels: the labels are incomplete, or the scanner reports noise.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import type { EvalCase, EvalLayer } from "../eval/types";
import { evaluateCanonical } from "../eval/canonical/evaluate-fixture";
import { isEvalPathContractValid, normalizeEvalPath } from "../../src/eval/path";
import type { EvidenceLocation } from "../../src/eval/canonical/types";
import { getReposMetadataRoot, type BenchmarkRepoResult } from "./run-benchmark";

export const SCORED_LAYERS: EvalLayer[] = ["occurrences", "data-items", "components", "data-flows"];

export interface ScopeCount {
  predicted: number;
  matched: number;
  /** Accepted, read positive gold records whose evidence lies in the scope. */
  gold: number;
}

export interface LayerPrecisionScopes {
  headline: ScopeCount;
  readScope: ScopeCount;
}

/** Files read for `layer` but not fully labelled (`layer_scopes.<layer>.partial_scope_files`). */
export function loadPartialScopeFiles(repoDir: string, layer: EvalLayer): string[] {
  const scopesPath = path.join(repoDir, "layer-scopes.yaml");
  if (!fs.existsSync(scopesPath)) return [];
  const parsed = YAML.parse(fs.readFileSync(scopesPath, "utf8")) as { layer_scopes?: Record<string, { partial_scope_files?: unknown }> } | null;
  const entry = parsed?.layer_scopes?.[layer.replace(/-/g, "_")] ?? parsed?.layer_scopes?.[layer];
  const files = entry?.partial_scope_files;
  if (files === undefined || files === null) return [];
  if (!Array.isArray(files) || files.some((file) => typeof file !== "string")) {
    throw new Error(`Expected a list of paths in ${scopesPath}:layer_scopes.${layer}.partial_scope_files`);
  }
  return files.filter(isEvalPathContractValid).map(normalizeEvalPath);
}

function touches(locations: readonly EvidenceLocation[], files: ReadonlySet<string>): boolean {
  return locations.some((loc) => isEvalPathContractValid(loc.file_path) && files.has(normalizeEvalPath(loc.file_path)));
}

function emptyCount(): ScopeCount {
  return { predicted: 0, matched: 0, gold: 0 };
}

/** Pooled counts per layer over the packets of one run, from the scorer's own assignment. */
export function precisionScopes(results: BenchmarkRepoResult[], benchmarkRoot?: string): Map<EvalLayer, LayerPrecisionScopes> {
  const out = new Map<EvalLayer, LayerPrecisionScopes>();
  for (const result of results) {
    const repoDir = path.join(getReposMetadataRoot(benchmarkRoot), result.repoKey);
    for (const layer of SCORED_LAYERS) {
      const cases: EvalCase[] = result.evalCases.filter((evalCase) => evalCase.layer === layer);
      if (cases.length === 0) continue;
      const partial = new Set(loadPartialScopeFiles(repoDir, layer));
      const totals = out.get(layer) ?? { headline: emptyCount(), readScope: emptyCount() };
      out.set(layer, totals);
      evaluateCanonical(cases, [result.scanResult], (bucket) => {
        if (bucket.layer !== layer) return;
        const scopeFiles = new Set(bucket.scopeFiles.filter(isEvalPathContractValid).map(normalizeEvalPath));
        const conceptScopes = bucket.conceptScopes.map((scope) => ({
          keys: new Set(scope.subjectKeys),
          files: new Set(scope.files.filter(isEvalPathContractValid).map(normalizeEvalPath)),
        }));
        const inHeadline = (identityKey: string, locations: readonly EvidenceLocation[]) =>
          touches(locations, scopeFiles) || conceptScopes.some((scope) => scope.keys.has(identityKey) && touches(locations, scope.files));
        const inRead = (identityKey: string, locations: readonly EvidenceLocation[]) =>
          inHeadline(identityKey, locations) || touches(locations, partial);

        const matched = new Set(bucket.report.assignment.pairs.map((pair) => pair.findingId));
        for (const finding of bucket.findings) {
          if (finding.evidenceLocations.length === 0) continue;
          const key = finding.identity.identityKey;
          for (const [count, test] of [[totals.headline, inHeadline], [totals.readScope, inRead]] as const) {
            if (!test(key, finding.evidenceLocations)) continue;
            count.predicted += 1;
            if (matched.has(finding.id)) count.matched += 1;
          }
        }
        const metaById = new Map(bucket.expectationMeta.map((meta) => [meta.id, meta]));
        for (const gold of bucket.expectations) {
          const meta = metaById.get(gold.id);
          if (!meta?.isRecallEvaluable || meta.unread) continue;
          const key = gold.identity.identityKey;
          if (inHeadline(key, gold.evidenceLocations)) totals.headline.gold += 1;
          if (inRead(key, gold.evidenceLocations)) totals.readScope.gold += 1;
        }
      });
    }
  }
  return out;
}

function cap(count: ScopeCount): number | null {
  return count.predicted === 0 ? null : Math.min(count.gold, count.predicted) / count.predicted;
}

/**
 * Run-record metrics: `<prefix>_precision_cap` for the headline scope, and
 * `<prefix>_predicted_read_scope`, `<prefix>_precision_read_scope` and
 * `<prefix>_precision_cap_read_scope` for the read scope. Absent when nothing is predicted in scope.
 */
export function precisionScopeMetrics(
  scopes: Map<EvalLayer, LayerPrecisionScopes>,
  prefixes: Record<string, string>,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [layer, counts] of scopes) {
    const prefix = prefixes[layer];
    if (!prefix) continue;
    out[`${prefix}_precision_cap`] = cap(counts.headline);
    if (counts.readScope.predicted > 0) {
      out[`${prefix}_predicted_read_scope`] = counts.readScope.predicted;
      out[`${prefix}_precision_read_scope`] = counts.readScope.matched / counts.readScope.predicted;
      out[`${prefix}_precision_cap_read_scope`] = cap(counts.readScope);
    }
  }
  return out;
}

function percent(numerator: number, denominator: number): string {
  return denominator === 0 ? "n/a" : `${((numerator / denominator) * 100).toFixed(1)}% (${numerator}/${denominator})`;
}

/** Markdown table printed after the scorecard. */
export function formatPrecisionScopes(scopes: Map<EvalLayer, LayerPrecisionScopes>): string {
  const lines = [
    "## Precision scopes",
    "",
    "Headline: fully labelled files only. Read scope: also files that were read and are not fully labelled. Cap: the precision if every gold record in the scope were matched.",
    "",
    "| Layer | Precision | Cap | Read-scope precision | Read-scope cap |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const layer of SCORED_LAYERS) {
    const counts = scopes.get(layer);
    if (!counts) continue;
    const { headline, readScope } = counts;
    lines.push(
      `| ${layer} | ${percent(headline.matched, headline.predicted)} | ${percent(Math.min(headline.gold, headline.predicted), headline.predicted)} | ${percent(readScope.matched, readScope.predicted)} | ${percent(Math.min(readScope.gold, readScope.predicted), readScope.predicted)} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}
