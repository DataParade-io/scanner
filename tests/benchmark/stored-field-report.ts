/**
 * Stored-field census report: scan each packet that has `annotations/stored-fields/*.yaml` with the scanner's
 * personal-data matching (the one that feeds the data-items layer), attribute its hits to the census fields, and
 * score recall per evidence class, precision on fields marked not personal, and type-list precision.
 * Diagnostic; not part of the four-layer scorecard. Works on any benchmark root (`--root`), including a private
 * one outside this repository.
 */
import fs from "fs";
import path from "path";

import { buildPersonalDataInventory, ensureDeclarationEngine } from "../../src/eval-layers/personal-data-inventory";
import { countsTowardDataItem, type PiiSignalHit } from "../../src/pii-signals/match-pii-signals";
import { normalizeEvalPath } from "../../src/eval/path";
import { loadBenchmarkManifest } from "./manifest";
import { getBenchmarkRoot, getReposMetadataRoot, listBenchmarkRepoKeys } from "./run-benchmark";
import type { ReviewState } from "./schema";
import {
  EVIDENCE_CLASSES,
  type EvidenceClass,
  type LoadedCensus,
  type StoredFieldCensus,
  checkCensusesAgainstClone,
  listCensusFiles,
  loadStoredFieldCensuses,
} from "./stored-field-census";
import {
  type FieldOutcome,
  type ScannerFieldHit,
  type StoredFieldScore,
  type TypeListScore,
  normaliseFieldName,
  scoreStoredFields,
  scoreTypeList,
  summariseOutcomes,
} from "./stored-field-score";
import { isInManifestScope } from "./third-party-labels";
import { strideCloneRoot, stridePacketDir } from "./stride-report";

export const STORED_FIELD_REPORT_VERSION = "stored-field-report/1";

export interface StoredFieldPacketRow {
  repoKey: string;
  commit: string;
  censusFiles: number;
  score: StoredFieldScore;
  /** Types the scanner lists for the whole repository (files in the manifest scope), against the census. */
  typeList: TypeListScore;
  /** The same, for the census files only. */
  typeListInCensusFiles: TypeListScore;
}

/** The last segment of `table.column` and `entity.field` names, normalised. */
function hitNames(hit: PiiSignalHit): string[] {
  const names: string[] = [];
  const last = (key: string): string => key.slice(key.lastIndexOf(".") + 1);
  if (hit.column) names.push(last(hit.column));
  for (const f of hit.fieldKeys ?? []) names.push(last(f.key));
  for (const k of hit.columnHints?.keys ?? []) names.push(last(k));
  for (const w of hit.columnHints?.writes ?? []) names.push(w.name);
  return [...new Set(names.map(normaliseFieldName).filter((n) => n !== ""))];
}

/** The scanner's data-item hits as the census scorer sees them. */
export function toScannerFieldHits(hits: PiiSignalHit[]): ScannerFieldHit[] {
  return hits.filter(countsTowardDataItem).map((hit) => ({
    filePath: normalizeEvalPath(hit.evidence.filePath),
    startLine: hit.evidence.startLine,
    endLine: hit.evidence.endLine,
    type: hit.id,
    names: hitNames(hit),
  }));
}

/** Packets with at least one census file (from `repos/`). */
export function listStoredFieldPackets(benchmarkRoot?: string): string[] {
  const reposRoot = getReposMetadataRoot(benchmarkRoot);
  if (!fs.existsSync(reposRoot)) return [];
  return listBenchmarkRepoKeys(benchmarkRoot).filter((key) => listCensusFiles(path.join(reposRoot, key)).length > 0);
}

export interface StoredFieldPacket {
  repoKey: string;
  commit: string;
  censuses: LoadedCensus[];
}

/** Parse and structurally validate the censuses of a packet. Throws with every problem. */
export function loadStoredFieldPacket(repoKey: string, benchmarkRoot?: string): StoredFieldPacket {
  const repoDir = stridePacketDir(repoKey, benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  return { repoKey, commit: manifest.commit, censuses: loadStoredFieldCensuses(repoDir) };
}

/** Problems of a packet's censuses against its pinned clone (`--check-only`). */
export function checkStoredFieldPacket(repoKey: string, benchmarkRoot?: string): string[] {
  const packet = loadStoredFieldPacket(repoKey, benchmarkRoot);
  return checkCensusesAgainstClone(packet.censuses, strideCloneRoot(repoKey, benchmarkRoot));
}

/** The scanner's data-item hits for a directory (the personal-data matching that feeds the data-items layer). */
export async function scanStoredFieldHits(cloneRoot: string): Promise<ScannerFieldHit[]> {
  await ensureDeclarationEngine();
  const inventory = await buildPersonalDataInventory(cloneRoot);
  return toScannerFieldHits(inventory.hits);
}

export interface CensusScoring {
  censusFiles: number;
  score: StoredFieldScore;
  typeList: TypeListScore;
  typeListInCensusFiles: TypeListScore;
}

/** Score censuses against hits: the score, and the type list for all hits and for the census files only. */
export function scoreCensusesWithHits(
  censuses: StoredFieldCensus[],
  hits: ScannerFieldHit[],
  reviewStates: ReviewState[] = ["proposed", "accepted"],
): CensusScoring {
  const censusFiles = new Set(censuses.map((c) => c.file_path));
  const counted = censuses.flatMap((c) => c.fields.filter((f) => reviewStates.includes(f.review_state)));
  const typeOf = (list: ScannerFieldHit[]) => list.map((h) => h.type);
  return {
    censusFiles: censuses.length,
    score: scoreStoredFields(censuses, hits, { reviewStates }),
    typeList: scoreTypeList(typeOf(hits), counted),
    typeListInCensusFiles: scoreTypeList(typeOf(hits.filter((h) => censusFiles.has(h.filePath))), counted),
  };
}

export async function runStoredFieldPacket(
  repoKey: string,
  options: { benchmarkRoot?: string; reviewStates?: ReviewState[] } = {},
): Promise<StoredFieldPacketRow & { outcomes: FieldOutcome[]; hits: ScannerFieldHit[]; packet: StoredFieldPacket }> {
  const repoDir = stridePacketDir(repoKey, options.benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  const packet = loadStoredFieldPacket(repoKey, options.benchmarkRoot);
  const cloneRoot = strideCloneRoot(repoKey, options.benchmarkRoot);
  const problems = checkCensusesAgainstClone(packet.censuses, cloneRoot);
  if (problems.length > 0) throw new Error(`${repoKey} censuses do not match the clone:\n  ${problems.join("\n  ")}`);
  const hits = (await scanStoredFieldHits(cloneRoot)).filter((h) => isInManifestScope(h.filePath, manifest));
  const scoring = scoreCensusesWithHits(
    packet.censuses.map((c) => c.census),
    hits,
    options.reviewStates ?? ["proposed", "accepted"],
  );
  return { repoKey, commit: manifest.commit, ...scoring, outcomes: scoring.score.outcomes, hits, packet };
}

export interface StoredFieldReport {
  version: string;
  reviewStates: ReviewState[];
  packets: StoredFieldPacketRow[];
  totals: {
    censusFiles: number;
    censuses: { complete: number; partial: number };
    recall: StoredFieldScore["recall"];
    recallCompleteOnly: StoredFieldScore["recallCompleteOnly"];
    notPersonal: StoredFieldScore["notPersonal"];
    possible: StoredFieldScore["possible"];
    ambiguousHits: number;
    hitsOutsideFields: number;
    /** Type-list precision summed over packets: held over listed, repository-wide. A lower bound when the census covers only part of a repository. */
    typeList: { listed: number; held: number; undetermined: number; precision: number | null; precisionExcludingUndetermined: number | null };
    typeListInCensusFiles: { listed: number; held: number; undetermined: number; precision: number | null; precisionExcludingUndetermined: number | null };
  };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function sumTypeLists(lists: TypeListScore[]) {
  const listed = lists.reduce((n, t) => n + t.listed.length, 0);
  const held = lists.reduce((n, t) => n + t.held.length, 0);
  const undetermined = lists.reduce((n, t) => n + t.undetermined.length, 0);
  return { listed, held, undetermined, precision: rate(held, listed), precisionExcludingUndetermined: rate(held, listed - undetermined) };
}

export function buildStoredFieldReport(rows: StoredFieldPacketRow[], reviewStates: ReviewState[]): StoredFieldReport {
  const outcomes = rows.flatMap((row) => row.score.outcomes.map((o) => ({ ...o, census: `${row.repoKey}:${o.census}` })));
  return {
    version: STORED_FIELD_REPORT_VERSION,
    reviewStates,
    packets: rows,
    totals: {
      censusFiles: rows.reduce((n, r) => n + r.censusFiles, 0),
      censuses: {
        complete: rows.reduce((n, r) => n + r.score.censuses.complete, 0),
        partial: rows.reduce((n, r) => n + r.score.censuses.partial, 0),
      },
      ...summariseOutcomes(outcomes),
      ambiguousHits: rows.reduce((n, r) => n + r.score.ambiguousHits, 0),
      hitsOutsideFields: rows.reduce((n, r) => n + r.score.hitsOutsideFields, 0),
      typeList: sumTypeLists(rows.map((r) => r.typeList)),
      typeListInCensusFiles: sumTypeLists(rows.map((r) => r.typeListInCensusFiles)),
    },
  };
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

export function renderStoredFieldReportMarkdown(report: StoredFieldReport): string {
  const t = report.totals;
  const out: string[] = [];
  out.push("# Stored-field census report");
  out.push("");
  out.push(
    `Version \`${report.version}\`. Review states counted: ${report.reviewStates.join(", ")}. ` +
      `Census files: ${t.censusFiles} (${t.censuses.complete} complete, ${t.censuses.partial} partial). ` +
      "A personal field is found when the scanner gives, at that field, the labelled type or a related type of the taxonomy. " +
      "Fields marked possible are reported apart and never counted as found. Without exposed: labels not marked exposed.",
  );
  out.push("");
  out.push("## Recall of personal fields, per evidence class");
  out.push("");
  out.push("| Evidence class | Fields | Found | Recall | Recall, any type | Fields without exposed | Found without exposed | Recall without exposed |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const classes: Array<EvidenceClass | "all"> = [...EVIDENCE_CLASSES, "all"];
  for (const cls of classes) {
    const r = t.recall[cls];
    out.push(
      `| ${cls === "all" ? "**all**" : cls} | ${r.withExposed.fields} | ${r.withExposed.found} | ${pct(r.withExposed.recall)} | ${pct(r.withExposed.recallAnyType)} | ` +
        `${r.withoutExposed.fields} | ${r.withoutExposed.found} | ${pct(r.withoutExposed.recall)} |`,
    );
  }
  out.push("");
  out.push(`Complete censuses only: ${t.recallCompleteOnly.found} of ${t.recallCompleteOnly.fields} (${pct(t.recallCompleteOnly.recall)}).`);
  out.push("");
  out.push("## Fields marked not personal");
  out.push("");
  out.push("| Fields | With no scanner type | Precision | Without exposed: fields | Without exposed: precision |");
  out.push("| ---: | ---: | ---: | ---: | ---: |");
  const np = t.notPersonal;
  out.push(`| ${np.withExposed.fields} | ${np.withExposed.fields - np.withExposed.flagged} | ${pct(np.withExposed.precision)} | ${np.withoutExposed.fields} | ${pct(np.withoutExposed.precision)} |`);
  out.push("");
  out.push(`## Fields marked possible (apart, never counted as found)`);
  out.push("");
  out.push(`${t.possible.fields} fields; the scanner gave a type at ${t.possible.classifiedByScanner}.`);
  out.push("");
  out.push("## Type list");
  out.push("");
  out.push(
    `Repository-wide: ${t.typeList.held} of ${t.typeList.listed} listed types held (${pct(t.typeList.precision)}; ${pct(t.typeList.precisionExcludingUndetermined)} leaving out ${t.typeList.undetermined} that only a possible field could hold). ` +
      `In the census files only: ${t.typeListInCensusFiles.held} of ${t.typeListInCensusFiles.listed} (${pct(t.typeListInCensusFiles.precision)}).`,
  );
  out.push("");
  out.push(`Hits in census files that overlap several fields and name none: ${t.ambiguousHits}. Hits that overlap no labelled field: ${t.hitsOutsideFields}.`);
  out.push("");
  out.push("## Fields per packet");
  for (const packet of report.packets) {
    out.push("");
    out.push(`### ${packet.repoKey}`);
    out.push("");
    for (const o of packet.score.outcomes) {
      out.push(
        `- ${o.state} \`${o.id}\` ${o.census}:${o.line} ${o.name}` +
          (o.type ? ` (${o.type})` : "") +
          `: ${o.result}` +
          (o.scanner_types.length > 0 ? ` [scanner: ${o.scanner_types.join(", ")}]` : ""),
      );
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function writeStoredFieldReport(report: StoredFieldReport, benchmarkRoot?: string) {
  const dir = path.join(getBenchmarkRoot(benchmarkRoot), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "stored-fields.json");
  const markdownPath = path.join(dir, "stored-fields.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, renderStoredFieldReportMarkdown(report));
  return { jsonPath, markdownPath };
}
