#!/usr/bin/env node
/**
 * Merges two independent LINDDUN drafts per packet (the DATAP-918 two-draft method, brief.md):
 *
 *   node tests/benchmark/linddun/merge-drafts.mjs <drafts dir> <date>
 *
 * Reads <drafts dir>/<packet>/{A,B}/linddun.yaml for every packet in scopes/. A row becomes a label only
 * when both drafts have the same subject key and category with the same expected value. The merge never
 * picks a side: every other row (`differs`, `only_in_a`, `only_in_b`) and every row that breaks the brief
 * (`invalid_row`: a category on an element kind outside its row, a key that does not fit the kind, an
 * evidence file outside the scope or a line past its end) goes to the set's disagreements.yaml with an
 * empty decision for a person. Clones are read from ~/projects/<packet>/ at the pinned commit.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import YAML from "yaml";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BENCHMARK = path.resolve(HERE, "..");
const DRAFT_MODELS = { A: "claude-opus-5.5", B: "claude-sonnet-5.5" };
const MERGED_BY = "claude-opus-5.5";
const KINDS_BY_CATEGORY = {
  L: ["data_flow", "data_store", "external_entity"],
  I: ["data_flow"],
  Nr: ["process", "data_store"],
  D: ["data_flow"],
  Dd: ["data_flow"],
  U: ["external_entity"],
  Nc: ["diagram"],
};
const CATEGORY_ORDER = Object.keys(KINDS_BY_CATEGORY);

const [draftsDir, date] = process.argv.slice(2);
if (!draftsDir || !date) {
  console.error("Usage: merge-drafts.mjs <drafts dir> <date>");
  process.exit(2);
}

function kindsForKey(key) {
  if (key === "diagram") return ["diagram"];
  if (key.startsWith("flow:")) return ["data_flow"];
  if (key.startsWith("actor:") || key.startsWith("third_party:")) return ["external_entity"];
  if (key.startsWith("asset:")) return ["process", "data_store"];
  return [];
}

function readScope(packet) {
  const text = fs.readFileSync(path.join(HERE, "scopes", `${packet}.md`), "utf8");
  const files = [...text.matchAll(/^- `([^`]+)`$/gm)].map((m) => m[1]);
  const dev = text.includes("Development set packet");
  return { files, dev };
}

/** Where a packet's labels live: repos/, stride-packets/, or the development set. */
function packetDir(packet, dev) {
  if (dev) return path.join(BENCHMARK, "heldout", "linddun", "repos", packet);
  for (const root of ["repos", "stride-packets"]) {
    const dir = path.join(BENCHMARK, root, packet);
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error(`no packet folder for ${packet}`);
}

const lineCounts = new Map();
function lineCount(packet, file) {
  const key = `${packet}/${file}`;
  if (!lineCounts.has(key)) {
    const full = path.join(os.homedir(), "projects", packet, file);
    lineCounts.set(key, fs.existsSync(full) ? fs.readFileSync(full, "utf8").split("\n").length : null);
  }
  return lineCounts.get(key);
}

/** Why a draft row breaks the brief, or null. */
function invalidReason(row, packet, scopeFiles) {
  if (!row || typeof row !== "object") return "not a mapping";
  if (!KINDS_BY_CATEGORY[row.category]) return `unknown category ${row.category}`;
  if (!kindsForKey(String(row.subject_key ?? "")).includes(row.element_kind)) return `element_kind ${row.element_kind} does not fit ${row.subject_key}`;
  if (!KINDS_BY_CATEGORY[row.category].includes(row.element_kind)) return `${row.category} is not labelled on ${row.element_kind}`;
  if (row.category === "L" && row.element_kind === "external_entity" && !row.subject_key.startsWith("third_party:")) return "L on an actor";
  if (row.expected !== "applies" && row.expected !== "not_applicable") return `expected ${row.expected}`;
  if (!Array.isArray(row.evidence) || row.evidence.length === 0) return "no evidence";
  for (const e of row.evidence) {
    if (!scopeFiles.includes(e?.file)) return `evidence file ${e?.file} is not a scope file`;
    const n = lineCount(packet, e.file);
    if (n === null) return `evidence file ${e.file} is not in the clone`;
    if (!Number.isInteger(e.line) || e.line < 1 || e.line > n) return `${e.file}:${e.line} is not a line of the file (${n} lines)`;
  }
  return null;
}

function slug(id, packet) {
  const s = String(id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return s.startsWith(`${packet}-`) ? s : `${packet}-${s}`;
}

function evidenceOf(rows) {
  const out = [];
  for (const row of rows) {
    for (const e of row.evidence) {
      if (out.some((x) => x.file_path === e.file && x.line === e.line)) continue;
      out.push({ file_path: e.file, line: e.line, ...(e.note ? { note: String(e.note) } : {}) });
    }
  }
  return out;
}

function mergedCategories(a, b) {
  const listA = Array.isArray(a.data_categories) ? a.data_categories.map(String) : [];
  const listB = Array.isArray(b.data_categories) ? b.data_categories.map(String) : [];
  const both = listA.filter((c) => listB.includes(c));
  return [...new Set(both.length > 0 || listA.length + listB.length === 0 ? both : [...listA, ...listB])].sort();
}

const packets = fs
  .readdirSync(path.join(HERE, "scopes"))
  .filter((f) => f.endsWith(".md"))
  .map((f) => f.slice(0, -3))
  .sort();

const sets = { benchmark: { stats: {}, disagreements: [] }, "linddun-dev": { stats: {}, disagreements: [] } };

for (const packet of packets) {
  const { files: scopeFiles, dev } = readScope(packet);
  const set = sets[dev ? "linddun-dev" : "benchmark"];
  const drafts = {};
  for (const side of ["A", "B"]) {
    const file = path.join(draftsDir, packet, side, "linddun.yaml");
    if (!fs.existsSync(file)) throw new Error(`missing draft ${file}`);
    drafts[side] = YAML.parse(fs.readFileSync(file, "utf8"))?.labels ?? [];
  }
  const valid = { A: new Map(), B: new Map() };
  let invalid = 0;
  for (const side of ["A", "B"]) {
    for (const row of drafts[side]) {
      const reason = invalidReason(row, packet, scopeFiles);
      const pair = `${row?.subject_key}#${row?.category}`;
      if (!reason && valid[side].has(pair)) {
        set.disagreements.push({ packet, kind: "invalid_row", subject_key: row.subject_key, category: row.category, reason: `draft ${side} has a second row for this pair`, [side.toLowerCase()]: row, decision: null, note: "" });
        invalid += 1;
        continue;
      }
      if (reason) {
        set.disagreements.push({ packet, kind: "invalid_row", subject_key: row?.subject_key ?? null, category: row?.category ?? null, reason: `draft ${side}: ${reason}`, [side.toLowerCase()]: row, decision: null, note: "" });
        invalid += 1;
        continue;
      }
      valid[side].set(pair, row);
    }
  }
  const labels = [];
  const usedIds = new Set();
  let differs = 0;
  let onlyA = 0;
  let onlyB = 0;
  const pairs = [...new Set([...valid.A.keys(), ...valid.B.keys()])].sort();
  for (const pair of pairs) {
    const a = valid.A.get(pair);
    const b = valid.B.get(pair);
    if (a && b && a.expected === b.expected) {
      let id = slug(`${a.id}-${a.category}`, packet);
      while (usedIds.has(id)) id = `${id}-2`;
      usedIds.add(id);
      labels.push({
        id,
        subject_key: a.subject_key,
        element_kind: a.element_kind,
        element: String(a.element),
        category: a.category,
        expected: a.expected,
        data_categories: mergedCategories(a, b),
        evidence: evidenceOf([a, b]),
        rationale: `A: ${String(a.rationale).trim()} B: ${String(b.rationale).trim()}`,
        uncertain: a.uncertain === true || b.uncertain === true,
        review_state: "accepted",
        proposed_by: `two-draft agreement: A ${DRAFT_MODELS.A}, B ${DRAFT_MODELS.B}`,
        proposed_at: date,
        provenance: {
          review_method: "two_draft_agreement",
          adjudicated_in_run: null,
          reviewed_by: MERGED_BY,
          reviewed_at: date,
          draft_ids: [String(a.id), String(b.id)],
        },
      });
    } else if (a && b) {
      differs += 1;
      set.disagreements.push({ packet, kind: "differs", subject_key: a.subject_key, category: a.category, fields: ["expected"], a, b, decision: null, note: "" });
    } else if (a) {
      onlyA += 1;
      set.disagreements.push({ packet, kind: "only_in_a", subject_key: a.subject_key, category: a.category, a, decision: null, note: "" });
    } else {
      onlyB += 1;
      set.disagreements.push({ packet, kind: "only_in_b", subject_key: b.subject_key, category: b.category, b, decision: null, note: "" });
    }
  }
  labels.sort((x, y) => x.subject_key.localeCompare(y.subject_key) || CATEGORY_ORDER.indexOf(x.category) - CATEGORY_ORDER.indexOf(y.category));
  set.stats[packet] = { agreed: labels.length, differs, only_in_a: onlyA, only_in_b: onlyB, invalid, rows_a: drafts.A.length, rows_b: drafts.B.length };
  const dir = packetDir(packet, dev);
  fs.mkdirSync(path.join(dir, "annotations"), { recursive: true });
  const doc = {
    version: "linddun-labels/1",
    scope_note:
      `Two-draft LINDDUN labels (DATAP-1070, tests/benchmark/linddun/README.md): drafts A (${DRAFT_MODELS.A}) and B (${DRAFT_MODELS.B}) ` +
      "read the scope files in full from the pinned code, without scanner output, following tests/benchmark/linddun/brief.md. " +
      "Only rows where both drafts agree on subject key, category and expected value are labels; the rest are in the set's disagreements.yaml. " +
      "Definite cases only, not exhaustive.",
    scope_files: scopeFiles,
    labels,
  };
  fs.writeFileSync(path.join(dir, "annotations", "linddun.yaml"), YAML.stringify(doc, { lineWidth: 0 }));
  console.log(`${packet}: ${labels.length} agreed, ${differs} differ, ${onlyA} only A, ${onlyB} only B, ${invalid} invalid`);
}

for (const [name, set] of Object.entries(sets)) {
  const target = name === "benchmark" ? path.join(HERE, "disagreements.yaml") : path.join(BENCHMARK, "heldout", "linddun", "disagreements.yaml");
  const doc = {
    version: "two-draft-disagreements/1",
    set: name,
    drafts: DRAFT_MODELS,
    how_to_review:
      "For each entry read the cited code at the packet's pinned commit and set decision to a (draft A is right), b (draft B is right), " +
      "neither, or edit (write the correct row in note). kind: differs (both drafts have the pair and disagree on expected), only_in_a, " +
      "only_in_b, invalid_row (a draft row that broke the brief: reason says how).",
    stats: set.stats,
    disagreements: set.disagreements,
  };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, YAML.stringify(doc, { lineWidth: 0 }));
}
