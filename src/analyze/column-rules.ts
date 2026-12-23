/**
 * Reading the name and path rules of the analysis engine (DATAP-1004 step 4).
 *
 * patterns/column-catalog.rules.yaml says what a type name, a callee name, a class suffix or a file
 * path means to the column catalog and the analysis engine. This module only asks "does this text
 * carry signal X". Answers are cached: the same names come back for every file of a repository.
 */
import { signalsOf } from "../data-flow/rule-signals";
import { getRuleEngine, type LoadedPack } from "../rules";

const PACK = "column-catalog";
const MAX_CACHED = 20000;

const cache = new Map<string, Map<string, boolean>>();

/** True when the text (a name, a type or a path) carries the signal of patterns/column-catalog.rules.yaml. */
export function nameHas(text: string, signal: string): boolean {
  let bySignal = cache.get(signal);
  if (!bySignal) {
    bySignal = new Map();
    cache.set(signal, bySignal);
  }
  const known = bySignal.get(text);
  if (known !== undefined) return known;
  const answer = signalsOf(PACK).has(text, signal);
  if (bySignal.size >= MAX_CACHED) bySignal.clear();
  bySignal.set(text, answer);
  return answer;
}

/** The `value` that the best rule of the signal captures from the name (a name without its suffix), or undefined. */
export function nameValue(text: string, signal: string): string | undefined {
  return signalsOf(PACK).value(text, signal);
}

/** Like `nameHas` for a long text (a file's content), which is not worth caching. */
export function contentHas(text: string, signal: string): boolean {
  return signalsOf(PACK).has(text, signal);
}

type MigrationPack = LoadedPack<"migration_call">;
let migrationPack: MigrationPack | undefined;

/** The captured parts of one migration line. */
export interface MigrationLine {
  table?: string;
  column?: string;
  type?: string;
}

/**
 * The first rule of `source` (Rails or Laravel) and `role` that matches the line, with its captures
 * filled in; undefined when none does.
 */
export function migrationLine(line: string, source: "rails" | "laravel", role: "open_table" | "column" | "second_column" | "add_column"): MigrationLine | undefined {
  migrationPack ??= getRuleEngine().pack("migration-calls", "migration_call");
  const hit = migrationPack.firstString(line, { filter: (rule) => rule.outcome.source === source && rule.outcome.role === role });
  if (!hit) return undefined;
  const { table, column, type } = hit.outcome;
  return { ...(table !== undefined ? { table } : {}), ...(column !== undefined ? { column } : {}), ...(type !== undefined ? { type } : {}) };
}
