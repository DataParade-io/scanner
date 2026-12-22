/**
 * Stored-field census report: scan each packet that has `annotations/stored-fields/*.yaml` with the scanner's
 * personal-data matching (the one that feeds the data-items layer), attribute its hits to the census fields, and
 * score recall per evidence class, precision on fields marked not personal, and type-list precision.
 * Diagnostic; not part of the four-layer scorecard. Works on any benchmark root (`--root`), including a private
 * one outside this repository.
 */
import fs from "fs";
import path from "path";

import {
  buildPersonalDataInventory,
  ensureDeclarationEngine,
} from "../../src/eval-layers/personal-data-inventory";
import {
  countsTowardDataItem,
  type PiiSignalHit,
} from "../../src/pii-signals/match-pii-signals";
import { normalizeEvalPath } from "../../src/eval/path";
import { resolveAliasRuleIdsForToken } from "../../src/pii-signals/pii-signal-aliases";
import { loadPiiSignalRules } from "../../src/pii-signals/pii-signal-rules";
import { loadBenchmarkManifest } from "./manifest";
import {
  getBenchmarkRoot,
  getReposMetadataRoot,
  listBenchmarkRepoKeys,
} from "./run-benchmark";
import type { ReviewState } from "./schema";
import {
  type LoadedCensus,
  type StoredFieldCensus,
  expectedTypes,
  checkCensusesAgainstClone,
  listCensusFiles,
  loadStoredFieldCensuses,
} from "./stored-field-census";
import {
  type FieldOutcome,
  type ScannerFieldHit,
  type StoredFieldScore,
  type NotScoredReason,
  type TypeListScore,
  normaliseFieldName,
  scoreStoredFields,
  scoreTypeList,
  summariseOutcomes,
  RECALL_KEYS,
  type RecallKey,
} from "./stored-field-score";
import { scoreListing, sumListings, type ListingScore } from "./stored-field-listing";
import { buildStoredFields } from "../../src/analyze/stored-fields";
import { readSchemaFiles } from "../../src/ingest/schema-files";
import type { StoredField, StoredFieldCoverage } from "../../src/core/types/stored-field";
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
  /** The share of labelled fields that the scanner's stored-field list has. */
  listing?: ListingScore;
  /** The coverage line of the scan result for the whole repository (components are not part of this scan). */
  coverage?: StoredFieldCoverage;
}

/**
 * The names the hit gives for the stored field it matched: the catalogued column and the keys and writes that
 * name the concept, normalised. Not `fieldKeys`: those are the fields the line defines or reads, so a word in a
 * help text on a field's line would give that field's name.
 */
function hitNames(hit: PiiSignalHit): string[] {
  const names: string[] = [];
  const last = (key: string): string => key.slice(key.lastIndexOf(".") + 1);
  if (hit.column) names.push(last(hit.column));
  for (const k of hit.columnHints?.keys ?? []) names.push(last(k));
  for (const w of hit.columnHints?.writes ?? []) names.push(w.name);
  return [...new Set(names.map(normaliseFieldName).filter((n) => n !== ""))];
}

/** The word an alias match fired on: the reason reads `matched pii:<id> alias:<token>`. */
function hitToken(hit: PiiSignalHit): string | undefined {
  const reason = hit.evidence.reason;
  const at = reason.indexOf(" alias:");
  if (at < 0) return undefined;
  const token = reason
    .slice(at + " alias:".length)
    .split(";")[0]!
    .trim();
  return token === "" ? undefined : token;
}

/** The scanner's data-item hits as the census scorer sees them. */
export function toScannerFieldHits(hits: PiiSignalHit[]): ScannerFieldHit[] {
  return hits.filter(countsTowardDataItem).map((hit) => {
    const token = hitToken(hit);
    return {
      filePath: normalizeEvalPath(hit.evidence.filePath),
      startLine: hit.evidence.startLine,
      endLine: hit.evidence.endLine,
      type: hit.id,
      names: hitNames(hit),
      ...(token ? { token } : {}),
    };
  });
}

/**
 * True when the scanner's rule for `type` fires on the field name alone, by its patterns or its name words and
 * aliases. Used to tell a hit that is about the field's own name from a hit on another word of the field's lines.
 */
export function ruleFiresOnName(type: string, fieldName: string): boolean {
  const rule = loadPiiSignalRules().find((r) => r.id === type);
  if (
    rule?.patterns.some((p) =>
      new RegExp(p.source, p.flags.replace("g", "")).test(fieldName),
    )
  )
    return true;
  return resolveAliasRuleIdsForToken(
    fieldName,
    fieldName,
    0,
    "census",
  ).includes(type);
}

/** Packets with at least one census file (from `repos/`). */
export function listStoredFieldPackets(benchmarkRoot?: string): string[] {
  const reposRoot = getReposMetadataRoot(benchmarkRoot);
  if (!fs.existsSync(reposRoot)) return [];
  return listBenchmarkRepoKeys(benchmarkRoot).filter(
    (key) => listCensusFiles(path.join(reposRoot, key)).length > 0,
  );
}

export interface StoredFieldPacket {
  repoKey: string;
  commit: string;
  censuses: LoadedCensus[];
}

/** Parse and structurally validate the censuses of a packet. Throws with every problem. */
export function loadStoredFieldPacket(
  repoKey: string,
  benchmarkRoot?: string,
): StoredFieldPacket {
  const repoDir = stridePacketDir(repoKey, benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  return {
    repoKey,
    commit: manifest.commit,
    censuses: loadStoredFieldCensuses(repoDir),
  };
}

/** Problems of a packet's censuses against its pinned clone (`--check-only`). */
export function checkStoredFieldPacket(
  repoKey: string,
  benchmarkRoot?: string,
): string[] {
  const packet = loadStoredFieldPacket(repoKey, benchmarkRoot);
  return checkCensusesAgainstClone(
    packet.censuses,
    strideCloneRoot(repoKey, benchmarkRoot),
  );
}

export interface StoredFieldScan {
  /** The scanner's stored-field list for the directory (`storedFields` of the scan result). */
  storedFields: StoredField[];
  coverage: StoredFieldCoverage;
  hits: ScannerFieldHit[];
  /** Paths (as the hits name them) of the files the scanner ingested. */
  ingested: Set<string>;
}

/** The scanner's data-item hits for a directory (the personal-data matching that feeds the data-items layer), and the files it ingested. */
export async function scanStoredFields(
  cloneRoot: string,
): Promise<StoredFieldScan> {
  await ensureDeclarationEngine();
  const inventory = await buildPersonalDataInventory(cloneRoot);
  const { storedFields, coverage } = buildStoredFields({
    files: inventory.files,
    schemaFiles: await readSchemaFiles(cloneRoot),
    hits: inventory.hits,
    components: [],
  });
  return {
    storedFields,
    coverage,
    hits: toScannerFieldHits(inventory.hits),
    ingested: new Set(inventory.files.map((f) => normalizeEvalPath(f.path))),
  };
}

/** The hits only. */
export async function scanStoredFieldHits(
  cloneRoot: string,
): Promise<ScannerFieldHit[]> {
  return (await scanStoredFields(cloneRoot)).hits;
}

/**
 * Census files the scanner cannot hit, with the reason: outside the manifest scope, a `.sql` file (read only for the
 * column catalog, so it never has a hit), or a file the scanner did not ingest. Their fields are not scored.
 */
export function unscorableCensusFiles(
  censuses: StoredFieldCensus[],
  scan: Pick<StoredFieldScan, "ingested">,
  inScope: (filePath: string) => boolean = () => true,
): Map<string, NotScoredReason> {
  const out = new Map<string, NotScoredReason>();
  for (const { file_path: file } of censuses) {
    const normalised = normalizeEvalPath(file);
    if (!inScope(normalised)) out.set(file, "outside_manifest_scope");
    else if (normalised.toLowerCase().endsWith(".sql"))
      out.set(file, "sql_catalog_only");
    else if (!scan.ingested.has(normalised)) out.set(file, "not_ingested");
  }
  return out;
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
  options: {
    reviewStates?: ReviewState[];
    notScored?: ReadonlyMap<string, NotScoredReason>;
    nameFires?: (type: string, fieldName: string) => boolean;
  } = {},
): CensusScoring {
  const reviewStates = options.reviewStates ?? ["proposed", "accepted"];
  const censusFiles = new Set(censuses.map((c) => c.file_path));
  const counted = censuses.flatMap((c) =>
    c.fields.filter((f) => reviewStates.includes(f.review_state)),
  );
  const typeOf = (list: ScannerFieldHit[]) => list.map((h) => h.type);
  return {
    censusFiles: censuses.length,
    score: scoreStoredFields(censuses, hits, {
      reviewStates,
      notScored: options.notScored,
      nameFires: options.nameFires ?? ruleFiresOnName,
    }),
    typeList: scoreTypeList(typeOf(hits), counted),
    typeListInCensusFiles: scoreTypeList(
      typeOf(hits.filter((h) => censusFiles.has(h.filePath))),
      counted,
    ),
  };
}

/**
 * Censuses without the personal fields whose only labelled type is `type` (user keys, say), so that a type that is a
 * large share of the fields does not hide the rest. The fields stay in the files; only the score leaves them out.
 */
export function withoutTypeCensuses(
  censuses: StoredFieldCensus[],
  type: string | undefined,
): StoredFieldCensus[] {
  if (type === undefined) return censuses;
  return censuses.map((c) => ({
    ...c,
    fields: c.fields.filter(
      (f) =>
        !(
          f.state === "personal" &&
          expectedTypes(f).length > 0 &&
          expectedTypes(f).every((t) => t === type)
        ),
    ),
  }));
}

export async function runStoredFieldPacket(
  repoKey: string,
  options: {
    benchmarkRoot?: string;
    reviewStates?: ReviewState[];
    /** Leave out the personal fields labelled with this type alone, and every scanner hit of it. */
    withoutType?: string;
  } = {},
): Promise<
  StoredFieldPacketRow & {
    outcomes: FieldOutcome[];
    hits: ScannerFieldHit[];
    packet: StoredFieldPacket;
  }
> {
  const repoDir = stridePacketDir(repoKey, options.benchmarkRoot);
  const manifest = loadBenchmarkManifest(repoDir);
  const packet = loadStoredFieldPacket(repoKey, options.benchmarkRoot);
  const cloneRoot = strideCloneRoot(repoKey, options.benchmarkRoot);
  const problems = checkCensusesAgainstClone(packet.censuses, cloneRoot);
  if (problems.length > 0)
    throw new Error(
      `${repoKey} censuses do not match the clone:\n  ${problems.join("\n  ")}`,
    );
  const scan = await scanStoredFields(cloneRoot);
  const censuses = withoutTypeCensuses(
    packet.censuses.map((c) => c.census),
    options.withoutType,
  );
  const inScope = (filePath: string) => isInManifestScope(filePath, manifest);
  const scoring = scoreCensusesWithHits(
    censuses,
    scan.hits.filter(
      (h) => inScope(h.filePath) && h.type !== options.withoutType,
    ),
    {
      reviewStates: options.reviewStates,
      notScored: unscorableCensusFiles(censuses, scan, inScope),
    },
  );
  const listing = scoreListing(
    packet.censuses.map((c) => c.census),
    scan.storedFields,
    {
      reviewStates: options.reviewStates,
      outcomes: scoring.score.outcomes,
    },
  );
  return {
    repoKey,
    commit: manifest.commit,
    ...scoring,
    listing,
    coverage: scan.coverage,
    outcomes: scoring.score.outcomes,
    hits: scan.hits.filter(
      (h) => inScope(h.filePath) && h.type !== options.withoutType,
    ),
    packet,
  };
}

export interface StoredFieldReport {
  version: string;
  reviewStates: ReviewState[];
  packets: StoredFieldPacketRow[];
  /** Packets reported apart from `totals`, with their own totals. */
  apart?: { packets: string[]; totals: StoredFieldReport["totals"] };
  totals: {
    censusFiles: number;
    censuses: { complete: number; partial: number };
    recall: StoredFieldScore["recall"];
    recallCompleteOnly: StoredFieldScore["recallCompleteOnly"];
    notPersonal: StoredFieldScore["notPersonal"];
    possible: StoredFieldScore["possible"];
    notScored: StoredFieldScore["notScored"];
    nameSays: StoredFieldScore["nameSays"];
    ambiguousHits: number;
    hitsOutsideFields: number;
    /** The share of labelled fields that the stored-field list has, summed over packets. */
    listing?: ReturnType<typeof sumListings>;
    /** Type-list precision summed over packets: held over listed, repository-wide. A lower bound when the census covers only part of a repository. */
    typeList: {
      listed: number;
      held: number;
      undetermined: number;
      precision: number | null;
      precisionExcludingUndetermined: number | null;
    };
    typeListInCensusFiles: {
      listed: number;
      held: number;
      undetermined: number;
      precision: number | null;
      precisionExcludingUndetermined: number | null;
    };
  };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function sumTypeLists(lists: TypeListScore[]) {
  const listed = lists.reduce((n, t) => n + t.listed.length, 0);
  const held = lists.reduce((n, t) => n + t.held.length, 0);
  const undetermined = lists.reduce((n, t) => n + t.undetermined.length, 0);
  return {
    listed,
    held,
    undetermined,
    precision: rate(held, listed),
    precisionExcludingUndetermined: rate(held, listed - undetermined),
  };
}

function totalsOf(rows: StoredFieldPacketRow[]): StoredFieldReport["totals"] {
  const outcomes = rows.flatMap((row) =>
    row.score.outcomes.map((o) => ({
      ...o,
      census: `${row.repoKey}:${o.census}`,
    })),
  );
  return {
    censusFiles: rows.reduce((n, r) => n + r.censusFiles, 0),
    censuses: {
      complete: rows.reduce((n, r) => n + r.score.censuses.complete, 0),
      partial: rows.reduce((n, r) => n + r.score.censuses.partial, 0),
    },
    ...summariseOutcomes(outcomes),
    ambiguousHits: rows.reduce((n, r) => n + r.score.ambiguousHits, 0),
    hitsOutsideFields: rows.reduce((n, r) => n + r.score.hitsOutsideFields, 0),
    ...(rows.every((r) => r.listing !== undefined) && rows.length > 0
      ? { listing: sumListings(rows.map((r) => r.listing as ListingScore)) }
      : {}),
    typeList: sumTypeLists(rows.map((r) => r.typeList)),
    typeListInCensusFiles: sumTypeLists(
      rows.map((r) => r.typeListInCensusFiles),
    ),
  };
}

/**
 * The report. Packets named in `apart` are left out of `totals` (the headline) and reported in `apart.totals`: a
 * repository whose schema is known only in part, say.
 */
export function buildStoredFieldReport(
  rows: StoredFieldPacketRow[],
  reviewStates: ReviewState[],
  options: { apart?: string[] } = {},
): StoredFieldReport {
  const apart = new Set(options.apart ?? []);
  const report: StoredFieldReport = {
    version: STORED_FIELD_REPORT_VERSION,
    reviewStates,
    packets: rows,
    totals: totalsOf(rows.filter((r) => !apart.has(r.repoKey))),
  };
  const apartRows = rows.filter((r) => apart.has(r.repoKey));
  if (apartRows.length > 0)
    report.apart = {
      packets: apartRows.map((r) => r.repoKey),
      totals: totalsOf(apartRows),
    };
  return report;
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

const RECALL_TITLES: Record<RecallKey, string> = {
  all: "**all**",
  "settled_by.name": "settled by: name only",
  "settled_by.reference": "settled by: reference",
  "settled_by.validator_or_type": "settled by: validator or type",
  "settled_by.write_site": "settled by: write site",
  "settled_by.comment": "settled by: comment",
  "settled_by.nothing": "settled by: nothing",
  "name_says_type.true": "the name says the type",
  "name_says_type.false": "the name does not say the type",
  "shape.plain": "plain field",
  "shape.free_text_or_json": "free text or JSON",
  "shape.stored_outside_database": "stored outside a database",
  mixed: "mixed (person or system by row)",
  multi_type: "several known types",
  in_comment: "declared in a comment",
};

export function renderStoredFieldReportMarkdown(
  report: StoredFieldReport,
): string {
  const t = report.totals;
  const out: string[] = [];
  out.push("# Stored-field census report");
  out.push("");
  out.push(
    `Version \`${report.version}\`. Review states counted: ${report.reviewStates.join(", ")}. ` +
      `Census files: ${t.censusFiles} (${t.censuses.complete} complete, ${t.censuses.partial} partial). ` +
      "A personal field is found when a scanner hit that names the field gives every labelled type (or a related type of the taxonomy). " +
      "A hit elsewhere on the field's lines (a help text, a comment, a validator, a type alias) is reported apart and is never found. " +
      "Fields marked possible are reported apart and never counted as found. Without exposed: labels not marked exposed.",
  );
  out.push("");
  out.push("## Recall of personal fields");
  out.push("");
  out.push(
    "| Group | Fields | Found | Recall | Partly found | Wrong type | Found only elsewhere on the lines | Recall with those | Fields without exposed | Found without exposed | Recall without exposed |",
  );
  out.push(
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const key of RECALL_KEYS) {
    const r = t.recall[key];
    out.push(
      `| ${RECALL_TITLES[key]} | ${r.withExposed.fields} | ${r.withExposed.found} | ${pct(r.withExposed.recall)} | ${r.withExposed.partial} | ${r.withExposed.wrongType} | ${r.withExposed.foundElsewhere} | ${pct(r.withExposed.recallIncludingElsewhere)} | ` +
        `${r.withoutExposed.fields} | ${r.withoutExposed.found} | ${pct(r.withoutExposed.recall)} |`,
    );
  }
  out.push("");
  out.push(
    `Complete censuses only: ${t.recallCompleteOnly.found} of ${t.recallCompleteOnly.fields} (${pct(t.recallCompleteOnly.recall)}).`,
  );
  out.push("");
  out.push("## Fields marked not personal");
  out.push("");
  out.push(
    "| Fields | Named by a scanner hit | Only hits elsewhere on the lines | Precision | Without exposed: fields | Without exposed: precision |",
  );
  out.push("| ---: | ---: | ---: | ---: | ---: | ---: |");
  const np = t.notPersonal;
  out.push(
    `| ${np.withExposed.fields} | ${np.withExposed.flagged} | ${np.withExposed.flaggedElsewhere} | ${pct(np.withExposed.precision)} | ${np.withoutExposed.fields} | ${pct(np.withoutExposed.precision)} |`,
  );
  const attribute = np.by.person_attribute;
  if (attribute)
    out.push(
      "",
      `Attributes of a person's row (locale, role, counters): ${attribute.fields} fields, ${attribute.flagged} named by a scanner hit.`,
    );
  out.push("");
  out.push(`## Fields marked possible (apart, never counted as found)`);
  out.push("");
  out.push(
    `${t.possible.fields} fields; a scanner hit names ${t.possible.classifiedByScanner}, and ${t.possible.elsewhereOnly} have only hits elsewhere on their lines.`,
  );
  out.push("");
  out.push("## The name says the type: labeller and scanner rule");
  out.push("");
  const ns = t.nameSays;
  out.push(
    ns.fields === 0
      ? "No scored personal field has both values."
      : `${ns.fields} scored personal fields. Both say the name gives the type: ${ns.bothTrue}. Both say it does not: ${ns.bothFalse}. Labeller yes, scanner rule does not fire on the name: ${ns.labellerOnly}. Labeller no, scanner rule fires on the name: ${ns.ruleOnly}. Agreement: ${pct(ns.agreement)}.`,
  );
  out.push("");
  out.push("## Files not scored");
  out.push("");
  if (t.notScored.files === 0) out.push("None.");
  else {
    out.push(
      `${t.notScored.fields} fields in ${t.notScored.files} census files are in no rate above, because the scanner cannot hit the file:`,
    );
    out.push("");
    for (const [reason, c] of Object.entries(t.notScored.byReason))
      out.push(`- ${reason}: ${c.files} files, ${c.fields} fields`);
  }
  if (t.listing) {
    const l = t.listing;
    out.push("");
    out.push("## Stored-field list");
    out.push("");
    out.push(
      `The scan result lists ${l.listed} of ${l.labelled} labelled fields (${pct(l.share)}). It also lists ${l.unlabelled} fields declared in census files that no label knows. ` +
        `Of ${l.personal.listed} listed personal fields that are scored: ${l.personal.foundAndClassified} found and classified; ${l.personal.foundNotClassified} found, not classified; ${l.personal.classifiedNotFound} classified, not found by the scorer (another type, or a hit elsewhere on the lines). ` +
        "The list measures what the scanner read, not what it found.",
    );
    const missing = report.packets.flatMap((p) => (p.listing?.missing ?? []).map((m) => `${p.repoKey}:${m.census}:${m.line} ${m.name} (${m.state})`));
    out.push("");
    out.push("| Packet | Labelled | Listed | Listed share | Unlabelled | Fields in repository | Classified | Stores with none | Not understood |");
    out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const p of report.packets) {
      if (!p.listing) continue;
      const c = p.coverage;
      out.push(
        `| ${p.repoKey} | ${p.listing.labelled} | ${p.listing.listed} | ${pct(p.listing.labelled === 0 ? null : p.listing.listed / p.listing.labelled)} | ${p.listing.unlabelled} | ${c?.fields ?? "n/a"} | ${c?.classified ?? "n/a"} | ${c?.storesWithNoClassifiedField ?? "n/a"} | ${c?.notUnderstood.length ?? "n/a"} |`,
      );
    }
    if (missing.length > 0) {
      out.push("");
      out.push("Labelled fields the list lacks:");
      out.push("");
      for (const line of missing.slice(0, 40)) out.push(`- ${line}`);
      if (missing.length > 40) out.push(`- and ${missing.length - 40} more (the packet rows of the JSON report list them all)`);
    }
  }
  out.push("");
  out.push("## Type list");
  out.push("");
  out.push(
    `Repository-wide: ${t.typeList.held} of ${t.typeList.listed} listed types held (${pct(t.typeList.precision)}; ${pct(t.typeList.precisionExcludingUndetermined)} leaving out ${t.typeList.undetermined} that only a possible field could hold). ` +
      `In the census files only: ${t.typeListInCensusFiles.held} of ${t.typeListInCensusFiles.listed} (${pct(t.typeListInCensusFiles.precision)}).`,
  );
  out.push("");
  out.push(
    `Hits in census files that overlap several fields and name none: ${t.ambiguousHits}. Hits that overlap no labelled field: ${t.hitsOutsideFields}.`,
  );
  out.push("");
  out.push("## Per packet");
  out.push("");
  out.push(
    "| Packet | Personal | Possible | Not personal | Not scored | Found | Recall | Partly found | Wrong type | Elsewhere only | Not personal flagged | Precision (not personal) | Type list held / listed | Type list precision |",
  );
  out.push(
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const row of report.packets) {
    const sc = row.score;
    const all = sc.recall.all.withExposed;
    const states = (state: string) =>
      sc.outcomes.filter((o) => o.state === state).length;
    out.push(
      `| ${row.repoKey}${report.apart?.packets.includes(row.repoKey) ? " (apart)" : ""} | ${states("personal")} | ${states("possible")} | ${states("not_personal")} | ${sc.notScored.fields} | ${all.found}/${all.fields} | ${pct(all.recall)} | ${all.partial} | ${all.wrongType} | ${all.foundElsewhere} | ${sc.notPersonal.withExposed.flagged}/${sc.notPersonal.withExposed.fields} | ${pct(sc.notPersonal.withExposed.precision)} | ${row.typeList.held.length}/${row.typeList.listed.length} | ${pct(row.typeList.precision)} |`,
    );
  }
  out.push("");
  if (report.apart) {
    const at = report.apart.totals;
    const all = at.recall.all.withExposed;
    out.push(`## Reported apart: ${report.apart.packets.join(", ")}`);
    out.push("");
    out.push(
      `Not in the totals above. Personal fields scored: ${all.fields}; found ${all.found} (${pct(all.recall)}); partly found ${all.partial}; wrong type ${all.wrongType}; elsewhere only ${all.foundElsewhere}. ` +
        `Not personal: ${at.notPersonal.withExposed.flagged} of ${at.notPersonal.withExposed.fields} named by a hit (precision ${pct(at.notPersonal.withExposed.precision)}). ` +
        `Type list: ${at.typeList.held} of ${at.typeList.listed} held (${pct(at.typeList.precision)}).`,
    );
    out.push("");
  }
  out.push("## Fields per packet");
  for (const packet of report.packets) {
    out.push("");
    out.push(`### ${packet.repoKey}`);
    out.push("");
    for (const o of packet.score.outcomes) {
      out.push(
        `- ${o.state} \`${o.id}\` ${o.census}:${o.line} ${o.name}` +
          (o.types.length > 0 ? ` (${o.types.join(", ")})` : "") +
          (o.scored
            ? `: ${o.result}`
            : `: not scored (${o.not_scored_reason})`) +
          (o.scanner_types.length > 0
            ? ` [names the field: ${o.scanner_types.join(", ")}]`
            : "") +
          (o.elsewhere_types.length > 0
            ? ` [elsewhere on its lines: ${o.elsewhere_types.join(", ")}]`
            : ""),
      );
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export function writeStoredFieldReport(
  report: StoredFieldReport,
  benchmarkRoot?: string,
) {
  const dir = path.join(getBenchmarkRoot(benchmarkRoot), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, "stored-fields.json");
  const markdownPath = path.join(dir, "stored-fields.md");
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, renderStoredFieldReportMarkdown(report));
  return { jsonPath, markdownPath };
}
