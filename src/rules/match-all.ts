/**
 * Every match of the rules of one span_signal signal in a text (DATAP-1004 step 4).
 *
 * The engine returns the first match of a rule. A caller that must see every match, such as
 * every table a function queries, asks here. Context guards are not applied: a rule that is
 * read this way must not have any. The captures are the groups of the regex, in order.
 */
import type { LoadedPack } from "./engine";

const globalCopies = new WeakMap<RegExp, RegExp>();

function globalCopy(re: RegExp): RegExp {
  let copy = globalCopies.get(re);
  if (!copy) {
    copy = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    globalCopies.set(re, copy);
  }
  return copy;
}

/** The matches of all rules of `signal` in the text, in the order they start. */
export function matchAllOfSignal(pack: LoadedPack<"span_signal">, signal: string, text: string): RegExpMatchArray[] {
  const found: RegExpMatchArray[] = [];
  for (const rule of pack.byOutcome("signal").get(signal) ?? []) {
    for (const re of rule.regexes) found.push(...text.matchAll(globalCopy(re)));
  }
  return found.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}
