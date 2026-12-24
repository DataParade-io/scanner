import { loadPiiSignalRules } from "../pii-signals/pii-signal-rules";
import { signalNameFires, splitWords } from "../pii-signals/signal-token";

/** Longest line the position check reads; a minified line is not a declaration. */
const MAX_LINE = 2000;

/** A word-for-word occurrence of a name in a line, whatever the case and whether snake or camel (`user_email`, `userEmail`). */
function nameOccurrences(name: string, text: string): Array<{ from: number; to: number }> {
  const words = splitWords(name);
  if (words.length === 0) return [];
  const body = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[_-]?");
  const re = new RegExp(`(?<![A-Za-z0-9_])${body}(?![a-z0-9_])`, "gi");
  const found: Array<{ from: number; to: number }> = [];
  for (const m of text.matchAll(re)) {
    const from = m.index ?? 0;
    // A camel-case name continues with a capital (`email` in `emailAddress`): not this name.
    const next = text[from + m[0].length] ?? "";
    if (/[A-Z]/.test(next) && /[a-z]$/.test(m[0])) continue;
    found.push({ from, to: from + m[0].length });
  }
  return found;
}

/** The global copies of the patterns of the rules of a type, built once. */
const patternCache = new Map<string, RegExp[]>();
function patternsOf(conceptId: string): RegExp[] {
  let patterns = patternCache.get(conceptId);
  if (!patterns) {
    patterns = loadPiiSignalRules()
      .filter((rule) => rule.id === conceptId)
      .flatMap((rule) => rule.patterns)
      .map((pattern) => new RegExp(pattern.source, [...new Set([...pattern.flags.replace(/[gy]/g, ""), "g"])].join("")));
    patternCache.set(conceptId, patterns);
  }
  return patterns;
}

/**
 * True when a pattern of a rule of the type, run on one of the lines, matches over an occurrence of the name on that
 * line: the rule matched at the name, not merely on the line. A match on a neighbour, on a type, or in a comment
 * beside the name does not cover it.
 */
export function ruleCoversName(conceptId: string, name: string, lines: readonly string[]): boolean {
  const patterns = patternsOf(conceptId);
  for (const text of lines) {
    if (text.length > MAX_LINE) continue;
    const occurrences = nameOccurrences(name, text);
    if (occurrences.length === 0) continue;
    for (const re of patterns) {
      for (const m of text.matchAll(re)) {
        const from = m.index ?? 0;
        const to = from + Math.max(m[0].length, 1);
        if (occurrences.some((o) => from < o.to && to > o.from)) return true;
      }
    }
  }
  return false;
}

/**
 * True when the declared name itself is an occurrence of the type: by a pattern of its rules (`ruleCoversName`), or by
 * the names the rules list for it (`contact_email`, `emergency_phone`), which the patterns alone do not read. A name
 * that only holds the word of a type (`email_change`) is not one.
 */
export function ruleNamesField(conceptId: string, filePath: string, name: string, lines: readonly string[]): boolean {
  return ruleCoversName(conceptId, name, lines) || signalNameFires(conceptId, filePath)(name);
}
