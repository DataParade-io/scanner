import fs from "fs";
import os from "os";
import path from "path";

import { loadConceptScopes, loadLayerScopes } from "./manifest";
import { annotationToEvalCase } from "./to-eval-cases";
import type { AnnotationRecord } from "./schema";
import type { LayerFinding } from "../eval/types";
import type { BenchmarkRepoResult } from "./run-benchmark";
import { formatPrecisionScopes, loadPartialScopeFiles, precisionScopeMetrics, precisionScopes } from "./precision-scopes";

const provenance = { proposed_by: "t", proposed_at: "2026-12-14", review_state: "accepted" as const };

function gold(id: string, file: string, line: number): AnnotationRecord {
  return {
    id,
    layer: "occurrences",
    subject: { key: "occurrence:pd:EmailAddress" },
    evidence: { file_path: file, start_line: line, end_line: line },
    rationale: "r",
    expected: { status: "positive", labels: ["pd:EmailAddress"] },
    provenance,
  };
}

function finding(file: string, line: number): LayerFinding {
  return {
    key: `occurrence:pd:EmailAddress:${file}:${line}`,
    labels: ["pd:EmailAddress"],
    sourceFilePaths: [file],
    sourceLines: [{ file_path: file, start_line: line, end_line: line }],
    layer: "occurrences",
  };
}

describe("precision scopes", () => {
  let root: string;
  let repoDir: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "precision-scopes-"));
    repoDir = path.join(root, "repos", "fx");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, "layer-scopes.yaml"),
      [
        "layer_scopes:",
        "  occurrences:",
        "    exhaustive_scope_files: [full.rb]",
        "    partial_scope_files: [partial.rb]",
        "    provenance: {proposed_by: t, proposed_at: '2026-12-14', review_state: accepted}",
      ].join("\n"),
    );
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  function result(): BenchmarkRepoResult {
    const options = { layerScopes: loadLayerScopes(repoDir), conceptScopes: loadConceptScopes(repoDir) };
    const evalCases = [gold("g1", "full.rb", 3), gold("g2", "partial.rb", 7)]
      .map((record) => annotationToEvalCase(record, "fx", options))
      .filter((evalCase) => evalCase !== null);
    return {
      repoKey: "fx",
      materializedPath: root,
      evalCases,
      scanResult: {
        fixture: "fx",
        findings: [finding("full.rb", 3), finding("full.rb", 9), finding("partial.rb", 7), finding("partial.rb", 8), finding("other.rb", 1)],
        scannedFiles: ["full.rb", "partial.rb", "other.rb"],
        eligibilityLedgers: {
          occurrences: {
            layer: "occurrences",
            outcomes: ["full.rb", "partial.rb", "other.rb"].map((file) => ({ stage: "layer" as const, path: file, reason: "successfully_processed" as const })),
          },
        },
      },
      layerScores: {},
      canonicalRecords: [],
    };
  }

  it("reads partial scope files and rejects a malformed list", () => {
    expect(loadPartialScopeFiles(repoDir, "occurrences")).toEqual(["partial.rb"]);
    expect(loadPartialScopeFiles(repoDir, "data-flows")).toEqual([]);
    fs.writeFileSync(path.join(repoDir, "layer-scopes.yaml"), "layer_scopes:\n  occurrences:\n    partial_scope_files: partial.rb\n");
    expect(() => loadPartialScopeFiles(repoDir, "occurrences")).toThrow(/partial_scope_files/);
  });

  it("counts fully labelled files for the headline and adds partial files for the read scope", () => {
    const scopes = precisionScopes([result()], root);
    expect(scopes.get("occurrences")).toEqual({
      headline: { predicted: 2, matched: 1, gold: 1 },
      readScope: { predicted: 4, matched: 2, gold: 2 },
    });
    expect(precisionScopeMetrics(scopes, { occurrences: "occurrences" })).toEqual({
      occurrences_precision_cap: 0.5,
      occurrences_predicted_read_scope: 4,
      occurrences_precision_read_scope: 0.5,
      occurrences_precision_cap_read_scope: 0.5,
    });
    expect(formatPrecisionScopes(scopes)).toContain("| occurrences | 50.0% (1/2) | 50.0% (1/2) | 50.0% (2/4) | 50.0% (2/4) |");
  });
});
