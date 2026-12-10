/**
 * Inline vocabulary inventory (DATAP-1004).
 *
 * A name list kept as a TypeScript Set or array (`new Set(["has", "can", ...])`) is a heuristic
 * like an inline regex: it decides what a word means, with no fixture. Detection vocabularies
 * live in rule packs (`words:` rules, patterns/*.rules.yaml). A collection of VOCABULARY_THRESHOLD or
 * more string literals may stay in src/ only when docs/rules/inline-regex-allowlist.yaml lists
 * its file under `vocabularies:` with the exact count, a reason and a note.
 *
 * A collection is the outermost array literal (also inside `new Set([...])` or `new Map([...])`)
 * with at least VOCABULARY_THRESHOLD string literal elements, or the outermost object literal that is a
 * pure table (every value a string, number, boolean, or an array of those) with at least
 * VOCABULARY_THRESHOLD string literals. Property names do not count.
 *
 *   pnpm run rules:regex-report          prints the counts per file
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import YAML from "yaml";

import { allowlistPath, scannerRoot } from "./inline-regex";

/** A collection with at least this many string literals is a vocabulary. */
export const VOCABULARY_THRESHOLD = 5;

/** Why a file may keep a long string collection in TypeScript. A detection vocabulary is never one. */
export const VOCABULARY_REASONS = [
  /** The values of a TypeScript type or enum (flow types, protocols, pattern ids) that code must list. */
  "type-enumeration",
  /** Labels shown to people, or ids mapped to labels. They name things, they do not detect them. */
  "display-names",
  /** Keywords and structure words of a programming language that a parser needs. */
  "parser-keywords",
  /** Settings, defaults and option lists that a user or the editor chooses, not what code means. */
  "config",
  /** Schema field names, file names and keys of a data format that the scanner reads or writes. */
  "plumbing",
  /** Benchmark and evaluation tooling, not used by a scan. */
  "eval-tooling",
] as const;
export type VocabularyReason = (typeof VOCABULARY_REASONS)[number];

export interface VocabularyEntry {
  count: number;
  reason: VocabularyReason;
  note: string;
}

const isString = (n: ts.Node): boolean => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);

const unwrap = (n: ts.Expression): ts.Expression => {
  let node = n;
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) || ts.isTypeAssertionExpression(node)) node = node.expression;
  return node;
};

/** Number of string literals in a pure data table, or -1 when the object holds anything else. */
function tableStrings(obj: ts.ObjectLiteralExpression): number {
  let strings = 0;
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) return -1;
    const value = unwrap(prop.initializer);
    if (isString(value)) strings += 1;
    else if (value.kind === ts.SyntaxKind.NumericLiteral || value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) continue;
    else if (ts.isArrayLiteralExpression(value)) {
      for (const el of value.elements) {
        const e = unwrap(el);
        if (isString(e)) strings += 1;
        else if (e.kind !== ts.SyntaxKind.NumericLiteral) return -1;
      }
    } else return -1;
  }
  return strings;
}

/** Long string collections in one source text. */
export function countInlineVocabularies(fileName: string, text: string): number {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  let n = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isArrayLiteralExpression(node)) {
      if (node.elements.filter((e) => isString(unwrap(e))).length >= VOCABULARY_THRESHOLD) {
        n += 1;
        return;
      }
    } else if (ts.isObjectLiteralExpression(node)) {
      if (tableStrings(node) >= VOCABULARY_THRESHOLD) {
        n += 1;
        return;
      }
    } else if (ts.isTypeNode(node) || ts.isEnumDeclaration(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return n;
}

/** Counts per file under src/, keyed by the path from the repo root. Files with none are left out. */
export function inventoryInlineVocabularies(root = scannerRoot()): Map<string, number> {
  const counts = new Map<string, number>();
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
        const n = countInlineVocabularies(full, fs.readFileSync(full, "utf8"));
        if (n > 0) counts.set(path.relative(root, full).split(path.sep).join("/"), n);
      }
    }
  };
  walk(path.join(root, "src"));
  return new Map([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function loadVocabularyAllowlist(file = allowlistPath()): Map<string, VocabularyEntry> {
  const parsed = (YAML.parse(fs.readFileSync(file, "utf8")) ?? {}) as { vocabularies?: Record<string, VocabularyEntry> };
  return new Map(Object.entries(parsed.vocabularies ?? {}));
}

/** Problems that make the guard fail. Empty when the inventory matches the allowlist. */
export function checkInlineVocabularies(inventory: Map<string, number>, allowlist: Map<string, VocabularyEntry>): string[] {
  const problems: string[] = [];
  for (const [file, count] of inventory) {
    const entry = allowlist.get(file);
    if (!entry) problems.push(`${file}: ${count} string collection(s) of ${VOCABULARY_THRESHOLD}+ literals, not in the allowlist. Put a word list that decides something in a rule pack (words: rules).`);
    else if (count > entry.count) problems.push(`${file}: ${count} string collections, allowlist says ${entry.count}. Put new word lists in a rule pack.`);
    else if (count < entry.count) problems.push(`${file}: ${count} string collections, allowlist says ${entry.count}. Lower the entry.`);
  }
  for (const [file, entry] of allowlist) {
    if (!(VOCABULARY_REASONS as readonly string[]).includes(entry.reason)) problems.push(`${file}: unknown vocabulary reason '${entry.reason}'.`);
    if (!entry.note?.trim()) problems.push(`${file}: a vocabulary entry needs a note that says what the lists are.`);
    if (!inventory.has(file)) problems.push(`${file}: listed under vocabularies but has no long string collection. Remove the entry.`);
  }
  return problems;
}

if (require.main === module) {
  const inventory = inventoryInlineVocabularies();
  const allowlist = fs.existsSync(allowlistPath()) ? loadVocabularyAllowlist() : new Map<string, VocabularyEntry>();
  let total = 0;
  for (const [file, count] of inventory) {
    total += count;
    console.log(`${String(count).padStart(4)}  ${(allowlist.get(file)?.reason ?? "unlisted").padEnd(16)} ${file}`);
  }
  console.log(`\n${total} string collections in ${inventory.size} files`);
}
