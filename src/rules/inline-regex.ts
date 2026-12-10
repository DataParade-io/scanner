/**
 * Inline regex inventory (DATAP-1004).
 *
 * Scanner heuristics live in rule packs under patterns/, with fixtures. A regex written in
 * src/ is allowed only when docs/rules/inline-regex-allowlist.yaml lists its file, the number
 * of regexes, and why it is not a heuristic (a parser, a text utility). The reason
 * `not-migrated` is banned. The test
 * tests/unit/rules/inline-regex-guard.spec.ts fails when a file has more regexes than its
 * entry allows, or fewer (lower the entry), or when a file is not listed.
 *
 *   pnpm run rules:regex-report          prints the counts per file
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import YAML from "yaml";

/** Why a file may keep regexes in TypeScript. */
export const ALLOWED_REASONS = [
  /** Reads syntax: tokens, declarations, blocks, string literals. It extracts, it does not decide. */
  "parser",
  /** Text handling with no meaning about code: escaping, path or case normalization, splitting. */
  "utility",
  /** The rule engine and its schema. */
  "rule-engine",
  /** Benchmark and evaluation tooling, not used by a scan. */
  "eval-tooling",
] as const;

/**
 * A reason that was allowed while heuristics moved to packs. It is not allowed any more: a heuristic
 * goes in a rule pack, and a regex that stays in src/ is a parser or a utility.
 */
export const BANNED_REASONS = ["not-migrated"] as const;
export type AllowedReason = (typeof ALLOWED_REASONS)[number];

export interface AllowlistEntry {
  count: number;
  reason: AllowedReason;
  note?: string;
}

export function scannerRoot(): string {
  // dist/src/rules -> repo root, or src/rules under ts-jest.
  let dir = __dirname;
  while (!fs.existsSync(path.join(dir, "package.json"))) dir = path.dirname(dir);
  return dir;
}

export function allowlistPath(): string {
  return path.join(scannerRoot(), "docs", "rules", "inline-regex-allowlist.yaml");
}

/** Regex literals plus `new RegExp(...)` / `RegExp(...)` calls in one source text. */
export function countInlineRegexes(fileName: string, text: string): number {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  let n = 0;
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) n += 1;
    else if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(sf) === "RegExp") n += 1;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return n;
}

/** Counts per file under src/, keyed by the path from the repo root. Files with none are left out. */
export function inventoryInlineRegexes(root = scannerRoot()): Map<string, number> {
  const counts = new Map<string, number>();
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
        const n = countInlineRegexes(full, fs.readFileSync(full, "utf8"));
        if (n > 0) counts.set(path.relative(root, full).split(path.sep).join("/"), n);
      }
    }
  };
  walk(path.join(root, "src"));
  return new Map([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function loadAllowlist(file = allowlistPath()): Map<string, AllowlistEntry> {
  const parsed = (YAML.parse(fs.readFileSync(file, "utf8")) ?? {}) as { files?: Record<string, AllowlistEntry> };
  return new Map(Object.entries(parsed.files ?? {}));
}

/** Problems that make the guard fail. Empty when the inventory matches the allowlist. */
export function checkInlineRegexes(inventory: Map<string, number>, allowlist: Map<string, AllowlistEntry>): string[] {
  const problems: string[] = [];
  for (const [file, count] of inventory) {
    const entry = allowlist.get(file);
    if (!entry) problems.push(`${file}: ${count} inline regex(es), not in the allowlist. Put heuristics in a rule pack.`);
    else if (count > entry.count) problems.push(`${file}: ${count} inline regexes, allowlist says ${entry.count}. Put new heuristics in a rule pack.`);
    else if (count < entry.count) problems.push(`${file}: ${count} inline regexes, allowlist says ${entry.count}. Lower the entry.`);
  }
  for (const [file, entry] of allowlist) {
    if ((BANNED_REASONS as readonly string[]).includes(entry.reason)) {
      problems.push(`${file}: reason '${entry.reason}' is not allowed. Move the heuristic to a rule pack under patterns/, or use parser or utility with a note that says what the regexes read.`);
    } else if (!(ALLOWED_REASONS as readonly string[]).includes(entry.reason)) {
      problems.push(`${file}: unknown reason '${entry.reason}'.`);
    }
    if ((entry.reason === "parser" || entry.reason === "utility") && !entry.note?.trim()) {
      problems.push(`${file}: a ${entry.reason} entry needs a note that says what its regexes read.`);
    }
    if (!inventory.has(file)) problems.push(`${file}: listed in the allowlist but has no inline regex. Remove the entry.`);
  }
  return problems;
}

if (require.main === module) {
  const inventory = inventoryInlineRegexes();
  const allowlist = fs.existsSync(allowlistPath()) ? loadAllowlist() : new Map<string, AllowlistEntry>();
  const byReason = new Map<string, number>();
  let total = 0;
  for (const [file, count] of inventory) {
    const reason = allowlist.get(file)?.reason ?? "unlisted";
    byReason.set(reason, (byReason.get(reason) ?? 0) + count);
    total += count;
    console.log(`${String(count).padStart(4)}  ${reason.padEnd(13)} ${file}`);
  }
  console.log(`\n${total} inline regexes in ${inventory.size} files`);
  for (const [reason, count] of [...byReason.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${reason}: ${count}`);
}
