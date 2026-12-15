/**
 * Boundary mismatch file (`boundary-mismatches/1`): every boundary label the scanner did not
 * match, with the scanner elements and flows near it, and empty root-cause fields for the person
 * or agent who reads the code. Written by `run-boundary-report --mismatches` under
 * tests/benchmark/history/mismatches/ with the name of the run record. The process is in
 * tests/benchmark/README.md, "Root-cause loop (boundaries)".
 */
import fs from "fs";
import path from "path";

import type { BoundaryLabel, BoundaryLabelLocation, BoundaryLabelsFile, BoundaryMissCause, BoundaryScore } from "./boundary-labels";
import type { PredictedBoundaryDetail, PredictedElementDetail, PredictedFlowDetail } from "./boundary-report";
import type { ReviewState } from "./schema";

export const BOUNDARY_MISMATCH_FILE_SCHEMA = "boundary-mismatches/1";

/** At most this many near elements or flows per mismatch. */
const NEAR_LIMIT = 8;

export interface BoundaryMismatch {
  id: string;
  packet: string;
  type: BoundaryLabel["type"];
  subject_key: string;
  expected: string;
  predicted: string | null;
  cause: BoundaryMissCause;
  label_evidence: string[];
  /** Flow labels: scanner flows with the labelled target, or the labelled source and a target of the same type. */
  near_flows?: PredictedFlowDetail[];
  /** Element labels: scanner elements with the labelled key, or the same name part. */
  near_elements?: PredictedElementDetail[];
  root_cause: string;
  note: string;
  action: string;
  /** True when a data-flows fix (the scanner emits the labelled flow) would turn the miss into a hit. */
  data_flows_fix?: boolean;
}

export interface BoundaryMatched {
  id: string;
  packet: string;
  type: BoundaryLabel["type"];
  subject_key: string;
  expected: string;
}

export interface BoundaryMismatchFile {
  schema: typeof BOUNDARY_MISMATCH_FILE_SCHEMA;
  run_record: string | null;
  eval: "boundaries";
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  review_states: ReviewState[];
  totals: Omit<BoundaryScore, "outcomes">;
  matched: BoundaryMatched[];
  mismatches: BoundaryMismatch[];
}

export interface BoundaryMismatchPacket {
  repoKey: string;
  labels: BoundaryLabelsFile;
  score: BoundaryScore;
  detail: PredictedBoundaryDetail;
}

function refs(evidence: BoundaryLabelLocation[]): string[] {
  return evidence.map((e) => `${e.file_path}:${e.line}`);
}

/** `flow:<source>-><target>` into its two ends; null when the key has another shape. */
export function splitFlowKey(key: string): { source: string; target: string } | null {
  if (!key.startsWith("flow:")) return null;
  const body = key.slice("flow:".length);
  const arrow = body.indexOf("->");
  if (arrow < 0) return null;
  return { source: body.slice(0, arrow), target: body.slice(arrow + 2) };
}

function typeOf(key: string): string {
  return key.split(":")[0] ?? key;
}

function nameOf(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

function nearFlows(label: BoundaryLabel, flows: PredictedFlowDetail[]): PredictedFlowDetail[] {
  const ends = splitFlowKey(label.subject_key);
  if (!ends) return [];
  const score = (f: PredictedFlowDetail): number => {
    if (f.source_key === ends.source && f.target_key === ends.target) return 0;
    if (f.target_key === ends.target) return 1;
    if (f.source_key === ends.source && typeOf(f.target_key) === typeOf(ends.target)) return 2;
    return -1;
  };
  const seen = new Set<string>();
  return flows
    .map((f) => ({ f, s: score(f) }))
    .filter(({ s }) => s >= 0)
    .sort((a, b) => a.s - b.s || a.f.key.localeCompare(b.f.key) || (a.f.evidence[0] ?? "").localeCompare(b.f.evidence[0] ?? ""))
    .map(({ f }) => f)
    .filter((f) => {
      const id = `${f.key}|${f.source_key}|${f.target_key}|${f.crosses}|${f.evidence.join(",")}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, NEAR_LIMIT);
}

function nearElements(label: BoundaryLabel, elements: PredictedElementDetail[]): PredictedElementDetail[] {
  const name = nameOf(label.subject_key);
  return elements
    .filter((e) => e.key === label.subject_key || nameOf(e.key) === name)
    .sort((a, b) => a.key.localeCompare(b.key) || a.name.localeCompare(b.name))
    .slice(0, NEAR_LIMIT);
}

/** Matched labels (the audit pool) and mismatches with their near scanner elements or flows. */
export function buildBoundaryMismatches(packets: BoundaryMismatchPacket[]): { matched: BoundaryMatched[]; mismatches: BoundaryMismatch[] } {
  const matched: BoundaryMatched[] = [];
  const mismatches: BoundaryMismatch[] = [];
  for (const packet of packets) {
    const labelsById = new Map(packet.labels.labels.map((l) => [l.id, l]));
    for (const outcome of packet.score.outcomes) {
      const label = labelsById.get(outcome.id);
      if (!label) continue;
      if (outcome.hit) {
        matched.push({ id: outcome.id, packet: packet.repoKey, type: outcome.type, subject_key: outcome.subject_key, expected: outcome.expected });
        continue;
      }
      const base: BoundaryMismatch = {
        id: outcome.id,
        packet: packet.repoKey,
        type: outcome.type,
        subject_key: outcome.subject_key,
        expected: outcome.expected,
        predicted: outcome.predicted,
        cause: outcome.cause!,
        label_evidence: refs(label.evidence),
        root_cause: "",
        note: "",
        action: "",
      };
      if (label.type === "flow_crossing") base.near_flows = nearFlows(label, packet.detail.flows);
      else base.near_elements = nearElements(label, packet.detail.elements);
      mismatches.push(base);
    }
  }
  const byId = (a: { packet: string; id: string }, b: { packet: string; id: string }) => a.packet.localeCompare(b.packet) || a.id.localeCompare(b.id);
  return { matched: matched.sort(byId), mismatches: mismatches.sort(byId) };
}

export function writeBoundaryMismatchFile(file: BoundaryMismatchFile, name: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, name);
  fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`, "utf8");
  return target;
}
