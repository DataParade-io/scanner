/**
 * Pure helpers for `pnpm run rules:compare` (DATAP-1004): normalize one scan output so two
 * runs of the same ref are byte-identical, and summarize how two outputs differ. No file or
 * process access here; the CLI in scripts/rules-compare.ts and the dump worker in
 * scripts/rules-compare-dump.ts own the I/O.
 */

/** Keys whose values are wall-clock or duration data and change on every run. */
export const VOLATILE_KEY_PATTERN = /generatedAt|scanTime|durationMs|elapsed/i;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasStringId(value: unknown): value is { id: string } {
  return isRecord(value) && typeof value.id === "string";
}

/**
 * Drop volatile keys, sort object keys, and order arrays of `{ id }` objects by id, so the
 * result depends only on what the scan found. Arrays without ids keep their order: an order
 * change there is a real change.
 */
export function normalizeScanOutput(
  value: unknown,
  volatile: RegExp = VOLATILE_KEY_PATTERN,
): Json {
  if (Array.isArray(value)) {
    const items = value.map((item) => normalizeScanOutput(item, volatile));
    if (items.length > 1 && items.every(hasStringId)) {
      return [...items].sort((a, b) => compareStrings((a as { id: string }).id, (b as { id: string }).id));
    }
    return items;
  }
  if (isRecord(value)) {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value).sort(compareStrings)) {
      if (volatile.test(key)) continue;
      const child = value[key];
      if (child === undefined || typeof child === "function") continue;
      out[key] = normalizeScanOutput(child, volatile);
    }
    return out;
  }
  if (value === undefined || typeof value === "function") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value as Json;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function stableStringify(value: Json): string {
  return JSON.stringify(value);
}

/** Dump file stem for a target key such as `fixture:go-basic` or `calcom@<sha>`. */
export function safeTargetName(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, "_");
}

/** Glob with `*` and `?` only, matched against the whole target key. */
export function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

export function matchesTargets(key: string, glob: string | undefined): boolean {
  return glob === undefined || globToRegExp(glob).test(key);
}

/** Deterministic round-robin split: target i belongs to shard i % shards. */
export function belongsToShard(index: number, shard: number, shards: number): boolean {
  return index % shards === shard;
}

export interface CompareOptions {
  base: string;
  targets?: string;
  /** Glob of targets to leave out (for example a repo that takes too long to scan). */
  exclude?: string;
  shards: number;
  /** Per-target scan limit in seconds; a scan that exceeds it is killed and reported as TIMEOUT. */
  targetTimeoutSeconds: number;
  failOnDiff: boolean;
}

export function parseCompareArgs(argv: string[]): CompareOptions {
  const options: CompareOptions = { base: "origin/develop", shards: 1, targetTimeoutSeconds: 600, failOnDiff: false };
  const args = argv.filter((arg) => arg !== "--");
  const takeValue = (index: number, flag: string): string => {
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} needs a value`);
    }
    return value;
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const value = (): string => {
      if (inline !== undefined) return inline;
      i += 1;
      return takeValue(i - 1, flag);
    };
    switch (flag) {
      case "--base":
        options.base = value();
        break;
      case "--targets":
        options.targets = value();
        break;
      case "--exclude":
        options.exclude = value();
        break;
      case "--shards": {
        const shards = Number(value());
        if (!Number.isInteger(shards) || shards < 1) throw new Error("--shards must be a positive integer");
        options.shards = shards;
        break;
      }
      case "--target-timeout": {
        const seconds = Number(value());
        if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("--target-timeout must be a positive number of seconds");
        options.targetTimeoutSeconds = seconds;
        break;
      }
      case "--fail-on-diff":
        options.failOnDiff = true;
        break;
      default:
        throw new Error(`Unknown argument '${arg}'`);
    }
  }
  return options;
}

// ---------------------------------------------------------------------------------------
// Diff summary
// ---------------------------------------------------------------------------------------

export interface ListSectionDiff {
  kind: "list";
  section: string;
  baseCount: number;
  headCount: number;
  /** True when items are matched by `id`; false when matched by whole-item equality. */
  keyedById: boolean;
  added: string[];
  removed: string[];
  /** Items present on both sides whose content changed (keyed lists only). */
  changed: Array<{ id: string; fields: string[] }>;
  /** Same items, different order (unkeyed lists only). */
  reordered: boolean;
}

export interface ValueSectionDiff {
  kind: "value";
  section: string;
  /** Changed leaf paths, e.g. `warnings`, `languageStats.0.filesParsed`. Capped. */
  paths: string[];
  truncated: boolean;
}

export type SectionDiff = ListSectionDiff | ValueSectionDiff;

export interface TargetDiff {
  changedSections: string[];
  sections: SectionDiff[];
}

export function deepEqual(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (typeof a === "object") {
    if (Array.isArray(b) || typeof b !== "object") return false;
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => key in b && deepEqual(a[key], b[key]));
  }
  return false;
}

const MAX_PATHS = 12;

function collectChangedPaths(base: Json | undefined, head: Json | undefined, prefix: string, out: string[]): void {
  if (out.length > MAX_PATHS) return;
  if (deepEqual(base, head)) return;
  if (isRecord(base) && isRecord(head)) {
    for (const key of new Set([...Object.keys(base), ...Object.keys(head)])) {
      collectChangedPaths(base[key] as Json | undefined, head[key] as Json | undefined, prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }
  if (Array.isArray(base) && Array.isArray(head) && base.length === head.length) {
    base.forEach((item, i) => collectChangedPaths(item, head[i], `${prefix}.${i}`, out));
    return;
  }
  out.push(prefix);
}

/** Changed field paths of one item, at most two levels deep (`properties.access_logging`). */
function changedFields(base: Json, head: Json): string[] {
  if (!isRecord(base) || !isRecord(head)) return ["(value)"];
  const paths: string[] = [];
  for (const key of [...new Set([...Object.keys(base), ...Object.keys(head)])].sort(compareStrings)) {
    const before = base[key] as Json | undefined;
    const after = head[key] as Json | undefined;
    if (deepEqual(before, after)) continue;
    if (isRecord(before) && isRecord(after)) {
      for (const sub of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(compareStrings)) {
        if (!deepEqual(before[sub] as Json | undefined, after[sub] as Json | undefined)) paths.push(`${key}.${sub}`);
      }
    } else {
      paths.push(key);
    }
  }
  return paths.length > 4 ? [...paths.slice(0, 4), `+${paths.length - 4} more`] : paths;
}

function itemLabel(item: Json): string {
  if (isRecord(item)) {
    for (const key of ["id", "name", "language", "ruleId", "pattern", "filePath", "path"]) {
      const value = item[key];
      if (typeof value === "string") return value;
    }
  }
  const text = JSON.stringify(item);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

function diffList(section: string, base: Json[], head: Json[]): ListSectionDiff {
  const keyed = [...base, ...head].every(hasStringId);
  const diff: ListSectionDiff = {
    kind: "list",
    section,
    baseCount: base.length,
    headCount: head.length,
    keyedById: keyed,
    added: [],
    removed: [],
    changed: [],
    reordered: false,
  };
  if (keyed) {
    const baseById = new Map(base.map((item) => [(item as { id: string }).id, item]));
    const headById = new Map(head.map((item) => [(item as { id: string }).id, item]));
    for (const [id, item] of headById) {
      const before = baseById.get(id);
      if (before === undefined) diff.added.push(id);
      else if (!deepEqual(before, item)) diff.changed.push({ id, fields: changedFields(before, item) });
    }
    for (const id of baseById.keys()) if (!headById.has(id)) diff.removed.push(id);
    diff.added.sort(compareStrings);
    diff.removed.sort(compareStrings);
    diff.changed.sort((a, b) => compareStrings(a.id, b.id));
    return diff;
  }
  // No ids: drop items that are equal on both sides, then pair what is left by label.
  const remaining = new Map<string, number>();
  for (const item of base) remaining.set(stableStringify(item), (remaining.get(stableStringify(item)) ?? 0) + 1);
  const headLeft: Json[] = [];
  for (const item of head) {
    const key = stableStringify(item);
    const n = remaining.get(key) ?? 0;
    if (n > 0) remaining.set(key, n - 1);
    else headLeft.push(item);
  }
  const baseLeft: Json[] = [];
  const baseSeen = new Map<string, number>();
  for (const item of base) {
    const key = stableStringify(item);
    const n = remaining.get(key) ?? 0;
    if (n > (baseSeen.get(key) ?? 0)) {
      baseSeen.set(key, (baseSeen.get(key) ?? 0) + 1);
      baseLeft.push(item);
    }
  }
  const byLabel = new Map<string, Json[]>();
  for (const item of baseLeft) byLabel.set(itemLabel(item), [...(byLabel.get(itemLabel(item)) ?? []), item]);
  for (const item of headLeft) {
    const label = itemLabel(item);
    const candidates = byLabel.get(label);
    const before = candidates?.shift();
    if (before === undefined) diff.added.push(label);
    else diff.changed.push({ id: label, fields: changedFields(before, item) });
  }
  for (const [label, items] of byLabel) for (let i = 0; i < items.length; i += 1) diff.removed.push(label);
  diff.added.sort(compareStrings);
  diff.removed.sort(compareStrings);
  diff.changed.sort((a, b) => compareStrings(a.id, b.id));
  diff.reordered = diff.added.length === 0 && diff.removed.length === 0 && diff.changed.length === 0;
  return diff;
}

/** Summarize how two normalized scan outputs differ, section by section. */
export function summarizeDiff(base: Json, head: Json): TargetDiff {
  const baseRecord = isRecord(base) ? base : { "(root)": base };
  const headRecord = isRecord(head) ? head : { "(root)": head };
  const sections: SectionDiff[] = [];
  for (const section of [...new Set([...Object.keys(baseRecord), ...Object.keys(headRecord)])].sort(compareStrings)) {
    const before = baseRecord[section] as Json | undefined;
    const after = headRecord[section] as Json | undefined;
    if (deepEqual(before, after)) continue;
    if (Array.isArray(before) && Array.isArray(after)) {
      sections.push(diffList(section, before, after));
      continue;
    }
    if (isRecord(before) && isRecord(after)) {
      // Nested lists (scanResult.components) get the same id-level summary as top-level ones.
      const rest: string[] = [];
      for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(compareStrings)) {
        const b = before[key] as Json | undefined;
        const a = after[key] as Json | undefined;
        if (deepEqual(b, a)) continue;
        if (Array.isArray(b) && Array.isArray(a)) sections.push(diffList(`${section}.${key}`, b, a));
        else collectChangedPaths(b, a, key, rest);
      }
      if (rest.length > 0) {
        sections.push({ kind: "value", section, paths: rest.slice(0, MAX_PATHS), truncated: rest.length > MAX_PATHS });
      }
      continue;
    }
    sections.push({ kind: "value", section, paths: [], truncated: false });
  }
  return { changedSections: sections.map((s) => s.section), sections };
}

const LIST_LIMIT = 8;

function limited(items: string[]): string {
  const shown = items.slice(0, LIST_LIMIT).join(", ");
  return items.length > LIST_LIMIT ? `${shown}, +${items.length - LIST_LIMIT} more` : shown;
}

/** One line per changed section, indented for printing under a target name. */
export function formatDiffLines(diff: TargetDiff): string[] {
  const lines: string[] = [];
  for (const s of diff.sections) {
    if (s.kind === "value") {
      const where = s.paths.length > 0 ? `: ${s.paths.join(", ")}${s.truncated ? ", ..." : ""}` : "";
      lines.push(`${s.section}: value changed${where}`);
      continue;
    }
    const parts = [`${s.baseCount} -> ${s.headCount}`];
    if (s.added.length > 0) parts.push(`+${s.added.length} added [${limited(s.added)}]`);
    if (s.removed.length > 0) parts.push(`-${s.removed.length} removed [${limited(s.removed)}]`);
    if (s.changed.length > 0) {
      const detail = s.changed.map((c) => `${c.id} (${c.fields.join("/")})`);
      parts.push(`~${s.changed.length} changed [${limited(detail)}]`);
    }
    if (s.reordered) parts.push("order changed");
    lines.push(`${s.section}: ${parts.join("; ")}`);
  }
  return lines;
}
