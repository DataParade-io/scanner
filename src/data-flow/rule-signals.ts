/**
 * Reading named signals from a span_signal rule pack (DATAP-1004 step 3).
 *
 * A pack such as patterns/flow-structure.rules.yaml says which code carries which signal. This
 * module only asks the question: "does this text carry signal X", and "what value does the best
 * rule of signal X give". The regexes stay in the pack.
 */
import { getRuleEngine, type LoadedPack } from "../rules";

type SignalPack = LoadedPack<"span_signal">;

const packs = new Map<string, SignalPack>();

function signalPack(id: string): SignalPack {
  let pack = packs.get(id);
  if (!pack) {
    pack = getRuleEngine().pack(id, "span_signal");
    packs.set(id, pack);
  }
  return pack;
}

/** A reader for one span_signal pack. */
export interface SignalReader {
  /** True when the text carries at least one of the signals. */
  has(text: string, ...signals: string[]): boolean;
  /** The `values` list of the best rule (by priority) of the signal that matches the text. */
  list(text: string, signal: string): string[] | undefined;
  /** The `value` of the best rule (by priority) of the signal that matches the text. */
  value(text: string, signal: string): string | undefined;
  /** The signals that the text carries. */
  signals(text: string): Set<string>;
  /** The `value` of every match of the span-scope rules of the signal, in the order of the text. */
  values(text: string, signal: string): string[];
  /** Line numbers (0-based) in a file that carry the signal. Guards read the whole file. */
  linesWith(lines: readonly string[], signal: string, language?: string, frameworks?: readonly string[]): Map<number, string | undefined>;
  /** Like `linesWith`, with the id of the rule that matched the line (DATAP-1009 provenance). */
  ruleIdsWith(lines: readonly string[], signal: string, language?: string, frameworks?: readonly string[]): Map<number, string>;
}

const readers = new Map<string, SignalReader>();

/** Reader for the span_signal pack with this id. */
export function signalsOf(packId: string): SignalReader {
  let reader = readers.get(packId);
  if (reader) return reader;
  const pack = signalPack(packId);
  const bySignal = pack.byOutcome("signal");
  reader = {
    has(text, ...signals) {
      for (const signal of signals) {
        const rules = bySignal.get(signal);
        if (rules && pack.firstStringIn(rules, text)) return true;
      }
      return false;
    },
    value(text, signal) {
      const rules = bySignal.get(signal);
      return rules ? pack.firstStringIn(rules, text)?.outcome.value : undefined;
    },
    list(text, signal) {
      const rules = bySignal.get(signal);
      return rules ? pack.firstStringIn(rules, text)?.outcome.values : undefined;
    },
    signals(text) {
      const found = new Set<string>();
      for (const [signal, rules] of bySignal) if (pack.firstStringIn(rules, text)) found.add(signal);
      return found;
    },
    values(text, signal) {
      if (!bySignal.has(signal)) return [];
      const hits = pack.matchAll(text, { filter: (rule) => rule.outcome.signal === signal });
      return hits.sort((a, b) => a.index - b.index).flatMap((hit) => (hit.outcome.value === undefined ? [] : [hit.outcome.value]));
    },
    linesWith(lines, signal, language, frameworks) {
      const found = new Map<number, string | undefined>();
      if (!bySignal.has(signal)) return found;
      for (const match of pack.matchLines({ path: "", lines }, { language, frameworks, filter: (rule) => rule.outcome.signal === signal })) {
        const index = match.evidence.startLine - 1;
        if (!found.has(index)) found.set(index, match.outcome.value);
      }
      return found;
    },
    ruleIdsWith(lines, signal, language, frameworks) {
      const found = new Map<number, string>();
      if (!bySignal.has(signal)) return found;
      for (const match of pack.matchLines({ path: "", lines }, { language, frameworks, filter: (rule) => rule.outcome.signal === signal })) {
        const index = match.evidence.startLine - 1;
        if (!found.has(index)) found.set(index, match.ruleId);
      }
      return found;
    },
  };
  readers.set(packId, reader);
  return reader;
}
