/**
 * A rule trace (DATAP-1009). The engine records the id of every rule that matches while a
 * trace is open. A caller that builds one fact wraps the work in `traceRules` and gets the
 * rules that matched while the fact was built, without passing rule ids through each helper.
 * Traces nest: a rule seen by an inner trace is also seen by the outer one. Only the
 * synchronous part of `fn` is traced.
 */
let active: Set<string> | undefined;

/**
 * Rules that decide whether a line or path is read at all (a comment, an import, a test
 * file). Their match removes evidence; it never produces a fact, so a trace skips them.
 */
const FILTER_PACKS: ReadonlySet<string> = new Set(["data-flow-lines", "source-paths", "path-conventions", "url-signals"]);
const FILTER_SIGNALS: ReadonlySet<string> = new Set([
  "import_line",
  "string_literal_line",
  "def_line",
  "call_or_arrow",
  "call_or_assignment",
  "barrel_export",
  "comment_line",
  "test_or_fixture_path",
  "removed_field_list_name",
  "auth_noise_word",
  // flow-argument-objects: finds the object that a call passes; the categories come from the data-category rules.
  "argument_name",
  "assigned_name",
  "field_assigned_name",
  "receiver_name",
  "typed_name",
  "type_declaration",
  "function_declaration",
]);

/** Called by the engine on every match. A no-op when no trace is open or the rule only filters. */
export function recordRuleMatch(ruleId: string, outcome?: unknown): void {
  if (!active) return;
  if (FILTER_PACKS.has(ruleId.slice(0, ruleId.indexOf("/")))) return;
  const signal = (outcome as { signal?: unknown } | undefined)?.signal;
  if (typeof signal === "string" && FILTER_SIGNALS.has(signal)) return;
  active.add(ruleId);
}

/** Records a rule that a caller matched without the engine (for example a regex of a loaded rule). */
export const noteRule = (ruleId: string): void => recordRuleMatch(ruleId);

/** Runs `fn` and returns its value with the sorted ids of the rules that matched meanwhile. */
export function traceRules<T>(fn: () => T): { value: T; ruleIds: string[] | undefined } {
  const outer = active;
  const mine = new Set<string>();
  active = mine;
  try {
    const value = fn();
    return { value, ruleIds: mine.size > 0 ? [...mine].sort() : undefined };
  } finally {
    active = outer;
    if (outer) for (const id of mine) outer.add(id);
  }
}
