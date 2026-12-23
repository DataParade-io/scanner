/**
 * Run log: one small JSON record per evaluation run (schema eval-run/1).
 * Format and metric meanings: tests/benchmark/history/README.md.
 */
import { createHash } from "crypto";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import { resolveDefaultBenchmarkRoot } from "../paths";

export const RUN_RECORD_SCHEMA = "eval-run/1";
export const EVAL_NAMES = [
  "third-party",
  "scorecard",
  "boundaries",
  "stride",
  "linddun",
  "stored-fields",
] as const;
export const EVAL_SETS = [
  "benchmark",
  "heldout",
  "components-dev",
  "data-flows-dev",
  "boundaries-dev",
  "stride-dev",
  "linddun-dev",
  "stored-fields-dev",
  "private",
] as const;
export const RECORD_SOURCES = ["run", "reconstructed"] as const;

export type EvalName = (typeof EVAL_NAMES)[number];
export type EvalSet = (typeof EVAL_SETS)[number];
export type RecordSource = (typeof RECORD_SOURCES)[number];

export interface RunRecord {
  schema: typeof RUN_RECORD_SCHEMA;
  eval: EvalName;
  set: EvalSet;
  recorded_at: string;
  scanner_commit: string;
  dirty: boolean;
  source: RecordSource;
  metrics: Record<string, number>;
  /** sha256 over the sorted label files the run read. Null when not known (reconstructed records). */
  labels_hash: string | null;
  /** sha256 over patterns/**\/*.yaml. Null when not known. */
  rules_hash: string | null;
  /** Number of packets scored. Null when not known. */
  packets: number | null;
  /** Wall time of the run in seconds. Null when not known. */
  duration_s: number | null;
  /** Packets that failed. A packet failure aborts the run today, so a written record has count 0. Null when not known. */
  failed_packets: { count: number; keys?: string[] } | null;
  note?: string;
}

export interface RunStats {
  labels_hash: string | null;
  rules_hash: string | null;
  packets: number | null;
  duration_s: number | null;
  failed_packets: { count: number; keys?: string[] } | null;
}

const NULL_STATS: RunStats = {
  labels_hash: null,
  rules_hash: null,
  packets: null,
  duration_s: null,
  failed_packets: null,
};

function packageRoot(): string {
  return path.resolve(resolveDefaultBenchmarkRoot(__dirname), "..", "..");
}

/** sha256 over the sorted relative paths and contents of the files that exist. Null when none do. */
export function hashFiles(
  files: string[],
  baseDir: string = packageRoot(),
): string | null {
  const existing = [...new Set(files)]
    .filter((f) => fs.existsSync(f))
    .map((f) => ({
      rel: path.relative(baseDir, f).split(path.sep).join("/"),
      file: f,
    }));
  if (existing.length === 0) return null;
  existing.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const hash = createHash("sha256");
  for (const { rel, file } of existing) {
    hash.update(rel).update("\0").update(fs.readFileSync(file)).update("\0");
  }
  return hash.digest("hex");
}

function listYaml(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listYaml(full);
    return entry.name.endsWith(".yaml") ? [full] : [];
  });
}

/** sha256 over every patterns/**\/*.yaml. */
export function rulesHash(root: string = packageRoot()): string | null {
  return hashFiles(listYaml(path.join(root, "patterns")), root);
}

export function historyRunsDir(
  benchmarkRoot: string = resolveDefaultBenchmarkRoot(__dirname),
): string {
  return path.join(benchmarkRoot, "history", "runs");
}

/** Keeps finite numbers only, so the metrics object stays flat and numeric. */
export function flatMetrics(
  raw: Record<string, number | null | undefined>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

export function buildRunRecord(input: {
  eval: EvalName;
  set: EvalSet;
  recordedAt: Date | string;
  scannerCommit: string;
  dirty: boolean;
  source: RecordSource;
  metrics: Record<string, number | null | undefined>;
  note?: string;
  stats?: Partial<RunStats>;
}): RunRecord {
  const recordedAt =
    typeof input.recordedAt === "string"
      ? new Date(input.recordedAt)
      : input.recordedAt;
  const record: RunRecord = {
    schema: RUN_RECORD_SCHEMA,
    eval: input.eval,
    set: input.set,
    recorded_at: recordedAt.toISOString(),
    scanner_commit: input.scannerCommit,
    dirty: input.dirty,
    source: input.source,
    metrics: flatMetrics(input.metrics),
    ...NULL_STATS,
    ...input.stats,
  };
  if (input.note) record.note = input.note;
  return record;
}

/** Problems with a record, empty when it is valid. */
export function validateRunRecord(value: unknown): string[] {
  const problems: string[] = [];
  const r = value as Partial<RunRecord> | null;
  if (!r || typeof r !== "object") return ["record is not an object"];
  if (r.schema !== RUN_RECORD_SCHEMA)
    problems.push(`schema must be ${RUN_RECORD_SCHEMA}`);
  if (!EVAL_NAMES.includes(r.eval as EvalName))
    problems.push("eval is not a known eval");
  if (!EVAL_SETS.includes(r.set as EvalSet))
    problems.push("set is not a known set");
  if (!RECORD_SOURCES.includes(r.source as RecordSource))
    problems.push("source must be run or reconstructed");
  if (
    typeof r.recorded_at !== "string" ||
    Number.isNaN(Date.parse(r.recorded_at)) ||
    new Date(r.recorded_at).toISOString() !== r.recorded_at
  ) {
    problems.push("recorded_at must be an ISO UTC timestamp");
  }
  if (
    typeof r.scanner_commit !== "string" ||
    !/^[0-9a-f]{40}$/.test(r.scanner_commit)
  )
    problems.push("scanner_commit must be a full sha");
  if (typeof r.dirty !== "boolean") problems.push("dirty must be a boolean");
  if (!r.metrics || typeof r.metrics !== "object" || Array.isArray(r.metrics)) {
    problems.push("metrics must be an object");
  } else {
    for (const [key, v] of Object.entries(r.metrics)) {
      if (typeof v !== "number" || !Number.isFinite(v))
        problems.push(`metric ${key} is not a finite number`);
    }
    if (Object.keys(r.metrics).length === 0) problems.push("metrics is empty");
  }
  for (const key of ["labels_hash", "rules_hash"] as const) {
    const v = r[key];
    if (
      v === undefined ||
      (v !== null && !(typeof v === "string" && /^[0-9a-f]{64}$/.test(v)))
    )
      problems.push(`${key} must be a sha256 hex string or null`);
  }
  for (const key of ["packets", "duration_s"] as const) {
    const v = r[key];
    if (
      v === undefined ||
      (v !== null && !(typeof v === "number" && Number.isFinite(v) && v >= 0))
    )
      problems.push(`${key} must be a number or null`);
  }
  const fp = r.failed_packets;
  if (
    fp === undefined ||
    (fp !== null &&
      !(
        typeof fp === "object" &&
        Number.isInteger(fp.count) &&
        fp.count >= 0 &&
        (fp.keys === undefined || Array.isArray(fp.keys))
      ))
  ) {
    problems.push("failed_packets must be {count, keys?} or null");
  }
  if (r.note !== undefined && typeof r.note !== "string")
    problems.push("note must be a string");
  const extra = Object.keys(r).filter(
    (k) =>
      ![
        "schema",
        "eval",
        "set",
        "recorded_at",
        "scanner_commit",
        "dirty",
        "source",
        "metrics",
        "labels_hash",
        "rules_hash",
        "packets",
        "duration_s",
        "failed_packets",
        "note",
      ].includes(k),
  );
  if (extra.length > 0) problems.push(`unknown fields: ${extra.join(", ")}`);
  return problems;
}

/** `<yyyymmddThhmmssZ>-<eval>-<set>-<short sha>.json` */
export function runRecordFilename(
  record: Pick<RunRecord, "recorded_at" | "eval" | "set" | "scanner_commit">,
): string {
  const stamp = new Date(record.recorded_at)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return `${stamp}-${record.eval}-${record.set}-${record.scanner_commit.slice(0, 8)}.json`;
}

export function writeRunRecord(
  record: RunRecord,
  runsDir: string = historyRunsDir(),
): string {
  const problems = validateRunRecord(record);
  if (problems.length > 0)
    throw new Error(`Invalid run record: ${problems.join("; ")}`);
  fs.mkdirSync(runsDir, { recursive: true });
  const filePath = path.join(runsDir, runRecordFilename(record));
  fs.writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return filePath;
}

/** HEAD sha, and whether the work tree differs from it, not counting the history folder. */
export function readGitState(
  cwd: string = path.resolve(
    resolveDefaultBenchmarkRoot(__dirname),
    "..",
    "..",
  ),
): { commit: string; dirty: boolean } {
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" });
  const commit = git(["rev-parse", "HEAD"]).trim();
  const dirty =
    git([
      "status",
      "--porcelain",
      "--",
      ".",
      ":(exclude)tests/benchmark/history",
    ]).trim().length > 0;
  return { commit, dirty };
}

/** True when the command line asks for no record. */
export function historyDisabled(args: string[]): boolean {
  return args.includes("--no-history");
}

/** Writes one record for the current run and logs where. Never fails the run. */
export function recordEvalRun(input: {
  eval: EvalName;
  set: EvalSet;
  metrics: Record<string, number | null | undefined>;
  note?: string;
  /** Label files the run read. */
  labelFiles: string[];
  packets: number;
  /** Date.now() at the start of the run. */
  startedAtMs: number;
  failedPackets?: string[];
  /** Where to write the record. Default: this repository's history folder. A benchmark root outside it keeps its own. */
  runsDir?: string;
}): string | null {
  try {
    const git = readGitState();
    const failed = input.failedPackets ?? [];
    const record = buildRunRecord({
      eval: input.eval,
      set: input.set,
      metrics: input.metrics,
      note: input.note,
      stats: {
        labels_hash: hashFiles(input.labelFiles),
        rules_hash: rulesHash(),
        packets: input.packets,
        duration_s: Math.round((Date.now() - input.startedAtMs) / 100) / 10,
        failed_packets:
          failed.length > 0
            ? { count: failed.length, keys: failed }
            : { count: 0 },
      },
      recordedAt: new Date(),
      scannerCommit: git.commit,
      dirty: git.dirty,
      source: "run",
    });
    const filePath = writeRunRecord(record, input.runsDir);
    console.log(
      `Recorded run in ${path.relative(process.cwd(), filePath)} (use --no-history to skip)`,
    );
    return filePath;
  } catch (error) {
    console.warn(
      `History record not written: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

// ---- headline metrics per eval ----

type Rate = number | null;

interface ThirdPartyTotalsLike {
  goldVendors: number;
  predictedVendors: number;
  recall: Rate;
  certainRecall: Rate;
  vendorRecall: Rate;
  precision: Rate;
  missesByCause: Record<string, number>;
}

interface ThirdPartyStatsLike extends ThirdPartyTotalsLike {
  recallInterval?: { lower: number; upper: number } | null;
  certainRecallInterval?: { lower: number; upper: number } | null;
  precisionInterval?: { lower: number; upper: number } | null;
  macroRecall?: Rate;
  /** Declared-only metric and the old-definition rates. Absent in reports from before declared-only findings. */
  declaredOnlyMetric?: {
    gold: number;
    matched: number;
    notInGold: number;
    sendsDataGold: number;
    recall: Rate;
    precision: Rate;
  };
  asCalled?: { recall: Rate; precision: Rate } | null;
  /** Public CDN predictions and the ones with no label. Absent in reports from before CDNs counted. */
  cdn?: { predicted: number; falsePositives: number };
}

/** The declared-only metric and the old-definition rates of one totals row, under `prefix`. Empty for reports that have neither. */
function declaredOnlyMetrics(
  prefix: string,
  totals: ThirdPartyStatsLike,
): Record<string, number | null | undefined> {
  const out: Record<string, number | null | undefined> = {};
  const d = totals.declaredOnlyMetric;
  if (d) {
    out[`${prefix}declared_only_gold`] = d.gold;
    out[`${prefix}declared_only_matched`] = d.matched;
    out[`${prefix}declared_only_not_in_gold`] = d.notInGold;
    out[`${prefix}declared_only_sends_data_gold`] = d.sendsDataGold;
    out[`${prefix}declared_only_recall`] = d.recall;
    out[`${prefix}declared_only_precision`] = d.precision;
  }
  if (totals.cdn) {
    out[`${prefix}cdn_predicted`] = totals.cdn.predicted;
    out[`${prefix}cdn_false_positives`] = totals.cdn.falsePositives;
  }
  if (totals.asCalled) {
    out[`${prefix}recall_as_called`] = totals.asCalled.recall;
    out[`${prefix}precision_as_called`] = totals.asCalled.precision;
  }
  return out;
}

/**
 * Third-party metrics. The unprefixed keys cover every packet, fixtures included, as the series always did.
 * The `real_` keys cover real repositories only (the report's "All" row), with Wilson 95% bounds and the macro recall.
 * Reports from before the fixtures split have only `totals`; they give the unprefixed keys alone.
 */
export function thirdPartyMetrics(report: {
  totals: ThirdPartyStatsLike;
  totalsInclFixtures?: ThirdPartyStatsLike;
}): Record<string, number> {
  const all = report.totalsInclFixtures ?? report.totals;
  const out: Record<string, number | null | undefined> = {
    gold: all.goldVendors,
    predicted: all.predictedVendors,
    recall: all.recall,
    certain_recall: all.certainRecall,
    vendor_recall: all.vendorRecall,
    precision: all.precision,
    no_sdk_mapping: all.missesByCause.no_sdk_mapping,
    raw_http_missed: all.missesByCause.raw_http_missed,
    provenance_wrong: all.missesByCause.provenance_wrong,
    ...declaredOnlyMetrics("", all),
  };
  if (report.totalsInclFixtures) {
    const r = report.totals;
    Object.assign(out, {
      real_gold: r.goldVendors,
      real_predicted: r.predictedVendors,
      real_recall: r.recall,
      real_recall_lower: r.recallInterval?.lower,
      real_recall_upper: r.recallInterval?.upper,
      real_certain_recall: r.certainRecall,
      real_certain_recall_lower: r.certainRecallInterval?.lower,
      real_certain_recall_upper: r.certainRecallInterval?.upper,
      real_precision: r.precision,
      real_precision_lower: r.precisionInterval?.lower,
      real_precision_upper: r.precisionInterval?.upper,
      real_macro_recall: r.macroRecall,
      ...declaredOnlyMetrics("real_", r),
    });
  }
  return flatMetrics(out);
}

interface MetricLike {
  state: string;
  value: number | null;
  denominator: number;
}

export const SCORECARD_LAYER_KEYS: Record<string, string> = {
  occurrences: "occurrences",
  "data-items": "data_items",
  components: "components",
  "data-flows": "data_flows",
};

/** Recall, precision and the two denominators for each headline layer. Layers that cannot be computed are left out. */
export function scorecardMetrics(vector: {
  layers: Record<
    string,
    { computability: { metrics: Record<string, MetricLike | undefined> } }
  >;
}): Record<string, number> {
  const out: Record<string, number | null> = {};
  for (const [layer, prefix] of Object.entries(SCORECARD_LAYER_KEYS)) {
    const metrics = vector.layers[layer]?.computability?.metrics;
    const recall = metrics?.recall;
    const precision = metrics?.precision;
    if (recall?.state === "computable") {
      out[`${prefix}_recall`] = recall.value;
      out[`${prefix}_gold`] = recall.denominator;
    }
    if (precision?.state === "computable") {
      out[`${prefix}_precision`] = precision.value;
      out[`${prefix}_predicted`] = precision.denominator;
    }
  }
  return flatMetrics(out);
}

export function boundaryMetrics(report: {
  totals: {
    elements: { labels: number; hits: number; accuracy: Rate };
    flows: {
      labels: number;
      hits: number;
      accuracy: Rate;
      falsePositives: number;
      falseNegatives: number;
      recall: Rate;
      precision: Rate;
    };
  };
}): Record<string, number> {
  const { elements, flows } = report.totals;
  return flatMetrics({
    element_labels: elements.labels,
    element_hits: elements.hits,
    element_accuracy: elements.accuracy,
    flow_labels: flows.labels,
    flow_hits: flows.hits,
    flow_accuracy: flows.accuracy,
    flow_recall: flows.recall,
    flow_precision: flows.precision,
    flow_false_positives: flows.falsePositives,
    flow_false_negatives: flows.falseNegatives,
  });
}

export function strideMetrics(report: {
  totals: {
    labels: number;
    hits: number;
    decided: number;
    recall: Rate;
    precision: Rate;
    unlabeledDecisions: number;
    decisions?: number;
    labelledDecisionShare?: Rate;
    precisionLower?: Rate;
    precisionUpper?: Rate;
  };
}): Record<string, number> {
  const t = report.totals;
  return flatMetrics({
    labels: t.labels,
    hits: t.hits,
    decided: t.decided,
    recall: t.recall,
    precision: t.precision,
    unlabeled_decisions: t.unlabeledDecisions,
    decisions: t.decisions,
    labelled_decision_share: t.labelledDecisionShare,
    precision_lower: t.precisionLower,
    precision_upper: t.precisionUpper,
  });
}

/** Overall and per-category LINDDUN metrics; category keys are the lowercase codes (`l_recall`, `dd_precision`). */
export function linddunMetrics(report: {
  totals: {
    labels: number;
    positives: number;
    hits: number;
    negatives: number;
    falsePositives: number;
    recall: Rate;
    precision: Rate;
    recallEvidenced?: Rate;
    precisionEvidenced?: Rate;
    negativePassRate: Rate;
    unlabeledDecisions: number;
    byCategory: Record<
      string,
      {
        positives: number;
        hits: number;
        negatives: number;
        falsePositives: number;
      }
    >;
  };
  /** The same totals with the labels marked `uncertain: true` counted too (the headline leaves them out). */
  totalsWithUncertain?: {
    labels: number;
    recall: Rate;
    precision: Rate;
    recallEvidenced?: Rate;
    precisionEvidenced?: Rate;
  };
}): Record<string, number> {
  const t = report.totals;
  const u = report.totalsWithUncertain;
  const raw: Record<string, number | null> = {
    labels: t.labels,
    positives: t.positives,
    hits: t.hits,
    negatives: t.negatives,
    false_positives: t.falsePositives,
    recall: t.recall,
    precision: t.precision,
    negative_pass_rate: t.negativePassRate,
    unlabeled_decisions: t.unlabeledDecisions,
    ...(t.recallEvidenced !== undefined
      ? {
          recall_evidenced: t.recallEvidenced,
          precision_evidenced: t.precisionEvidenced ?? null,
        }
      : {}),
    ...(u
      ? {
          labels_with_uncertain: u.labels,
          recall_with_uncertain: u.recall,
          precision_with_uncertain: u.precision,
          ...(u.recallEvidenced !== undefined
            ? { recall_evidenced_with_uncertain: u.recallEvidenced }
            : {}),
        }
      : {}),
  };
  for (const [category, c] of Object.entries(t.byCategory)) {
    const k = category.toLowerCase();
    raw[`${k}_positives`] = c.positives;
    raw[`${k}_hits`] = c.hits;
    raw[`${k}_false_positives`] = c.falsePositives;
    raw[`${k}_recall`] = c.positives === 0 ? null : c.hits / c.positives;
    raw[`${k}_precision`] =
      c.hits + c.falsePositives === 0
        ? null
        : c.hits / (c.hits + c.falsePositives);
  }
  return flatMetrics(raw);
}

interface RecallLike {
  fields: number;
  found: number;
  partial: number;
  wrongType: number;
  foundElsewhere: number;
  recall: Rate;
  recallIncludingElsewhere: Rate;
}

interface ClassRecallLike {
  withExposed: RecallLike;
  withoutExposed: RecallLike;
}

interface TypeListTotalsLike {
  listed: number;
  held: number;
  undetermined: number;
  precision: Rate;
  precisionExcludingUndetermined: Rate;
}

/**
 * Stored-field census metrics: recall of personal fields over all fields and per group (what settled the label,
 * whether the name says the type, shape, mixed, several types, declared in a comment), with and without exposed
 * labels; precision on fields marked not personal; type-list precision. Fields of files the scanner cannot hit are
 * counted apart (`not_scored_*`) and are in no rate.
 */
export function storedFieldMetrics(report: {
  apart?: { totals: { recall: Record<string, ClassRecallLike> } };
  totals: {
    censusFiles: number;
    censuses: { complete: number; partial: number };
    recall: Record<string, ClassRecallLike>;
    recallCompleteOnly: RecallLike;
    notPersonal: {
      withExposed: {
        fields: number;
        flagged: number;
        flaggedElsewhere: number;
        precision: Rate;
      };
      withoutExposed: { fields: number; flagged: number; precision: Rate };
    };
    possible: {
      fields: number;
      classifiedByScanner: number;
      elsewhereOnly: number;
    };
    notScored: { fields: number; files: number };
    nameSays: {
      fields: number;
      labellerOnly: number;
      ruleOnly: number;
      agreement: Rate;
    };
    typeList: TypeListTotalsLike;
    typeListInCensusFiles: TypeListTotalsLike;
    listing?: { labelled: number; listed: number; unlabelled: number; share: Rate };
  };
}): Record<string, number> {
  const t = report.totals;
  const all = t.recall.all;
  const raw: Record<string, number | null | undefined> = {
    census_files: t.censusFiles,
    census_complete: t.censuses.complete,
    census_partial: t.censuses.partial,
    personal_fields: all?.withExposed.fields,
    personal_found: all?.withExposed.found,
    recall: all?.withExposed.recall,
    including_elsewhere_recall: all?.withExposed.recallIncludingElsewhere,
    personal_partly_found: all?.withExposed.partial,
    personal_wrong_type: all?.withExposed.wrongType,
    personal_found_elsewhere: all?.withExposed.foundElsewhere,
    personal_fields_without_exposed: all?.withoutExposed.fields,
    without_exposed_recall: all?.withoutExposed.recall,
    complete_only_recall: t.recallCompleteOnly.recall,
    not_personal_fields: t.notPersonal.withExposed.fields,
    not_personal_flagged: t.notPersonal.withExposed.flagged,
    not_personal_flagged_elsewhere: t.notPersonal.withExposed.flaggedElsewhere,
    not_personal_precision: t.notPersonal.withExposed.precision,
    not_personal_without_exposed_precision:
      t.notPersonal.withoutExposed.precision,
    possible_fields: t.possible.fields,
    possible_classified: t.possible.classifiedByScanner,
    possible_elsewhere_only: t.possible.elsewhereOnly,
    name_says_type_fields_compared: t.nameSays.fields,
    name_says_type_labeller_only: t.nameSays.labellerOnly,
    name_says_type_rule_only: t.nameSays.ruleOnly,
    name_says_type_rule_accuracy: t.nameSays.agreement,
    not_scored_fields: t.notScored.fields,
    not_scored_files: t.notScored.files,
    listed_labelled_fields: t.listing?.labelled,
    listed_in_scan_result: t.listing?.listed,
    listed_share: t.listing?.share,
    listed_unlabelled_fields: t.listing?.unlabelled,
    type_list_listed: t.typeList.listed,
    type_list_held: t.typeList.held,
    type_list_precision: t.typeList.precision,
    type_list_excluding_undetermined_precision:
      t.typeList.precisionExcludingUndetermined,
    type_list_census_files_precision: t.typeListInCensusFiles.precision,
  };
  if (report.apart) {
    const a = report.apart.totals.recall.all?.withExposed;
    raw.apart_personal_fields = a?.fields;
    raw.apart_personal_found = a?.found;
    raw.apart_recall = a?.recall;
  }
  for (const [group, r] of Object.entries(t.recall)) {
    if (group === "all") continue;
    const key = group.replace(/\./g, "_");
    raw[`${key}_fields`] = r.withExposed.fields;
    raw[`${key}_recall`] = r.withExposed.recall;
    raw[`${key}_without_exposed_recall`] = r.withoutExposed.recall;
    raw[`${key}_partly_found`] = r.withExposed.partial;
  }
  return flatMetrics(raw);
}
