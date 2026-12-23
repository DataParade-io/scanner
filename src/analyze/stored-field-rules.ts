/**
 * Reading patterns/stored-fields.rules.yaml: what a declaration says about its field (length,
 * nullability, reference, validators, comments), which types and calls the catalog keeps when it lists
 * every field, and which schema sources it cannot read. This module only asks "does this text carry
 * signal X" and "what does the rule capture". The regexes stay in the pack.
 */
import { signalsOf } from "../data-flow/rule-signals";
import { getRuleEngine } from "../rules";
import { countWork } from "./stored-field-work";

const PACK = "stored-fields";

/** True when the text (a type, a call name, a decorator name) carries the signal. */
export function storedHas(text: string, signal: string): boolean {
  countWork("ruleChars", text.length);
  return signalsOf(PACK).has(text, signal);
}

/** The `value` that the best rule of the signal captures from the text, or undefined. */
export function storedValue(text: string, signal: string): string | undefined {
  countWork("ruleChars", text.length);
  return signalsOf(PACK).value(text, signal);
}

/** The `value` of every match of the signal's span rules, in the order of the text. */
export function storedValues(text: string, signal: string): string[] {
  countWork("ruleChars", text.length);
  return signalsOf(PACK).values(text, signal);
}

/** The names of the `unread_*` signals of the pack: one per schema source the catalog cannot read. */
export function unreadSourceSignals(): string[] {
  const pack = getRuleEngine().pack(PACK, "span_signal");
  return [...pack.byOutcome("signal").keys()].filter((signal) => signal.startsWith("unread_")).sort();
}

/** Where the span rules of an `unread_*` signal match in a file: the 1-based line and the captured value. */
export function unreadSourceMatches(
  file: { path: string; content: string; language?: string },
  signal: string,
): Array<{ line: number; value?: string }> {
  countWork("ruleChars", file.content.length);
  const pack = getRuleEngine().pack(PACK, "span_signal");
  const out: Array<{ line: number; value?: string }> = [];
  for (const hit of pack.matchAll(file.content, { language: file.language, filter: (rule) => rule.outcome.signal === signal })) {
    out.push({ line: file.content.slice(0, hit.index).split("\n").length, ...(hit.outcome.value !== undefined ? { value: hit.outcome.value } : {}) });
  }
  return out;
}

/** Like `storedHas`, for the rules that apply to one language only. */
export function storedHasFor(text: string, signal: string, language: string | undefined): boolean {
  countWork("ruleChars", text.length);
  const pack = getRuleEngine().pack(PACK, "span_signal");
  return pack.firstString(text, { language, filter: (rule) => rule.outcome.signal === signal }) !== undefined;
}

/** Every match of a span signal in a text: where it starts and ends (0-based offsets) and the captured value. */
export function spanHits(
  text: string,
  signal: string,
  language?: string,
): Array<{ index: number; end: number; value?: string }> {
  countWork("ruleChars", text.length);
  const pack = getRuleEngine().pack(PACK, "span_signal");
  return pack
    .matchAll(text, { language, filter: (rule) => rule.outcome.signal === signal })
    .map((hit) => ({ index: hit.index, end: hit.index + hit.length, ...(hit.outcome.value !== undefined ? { value: hit.outcome.value } : {}) }))
    .sort((a, b) => a.index - b.index);
}

/** The captured value of the first match of a span signal in a text. */
export function firstSpanValue(text: string, signal: string, language?: string): string | undefined {
  return spanHits(text, signal, language)[0]?.value;
}

/** The words a reader knows for a schema style (`Prisma schema` for `prisma-model`); the label is in the pack beside the style. */
export function styleLabel(style: string): string {
  return storedValue(style, "style_label") ?? style.split("-").join(" ");
}
