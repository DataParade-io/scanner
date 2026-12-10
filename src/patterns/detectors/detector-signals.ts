/**
 * Reader for patterns/detector-signals.rules.yaml (DATAP-1004 step 4).
 *
 * The language detectors ask small questions about a name, a line or a file. The pack says which
 * text answers each question; this module only asks.
 */
import { getRuleEngine } from "../../rules";
import { signalsOf } from "../../data-flow/rule-signals";

const PACK_ID = "detector-signals";

/** Reader for the signals of the pack: `has`, `value`, `signals`. */
export function detectorSignals(): ReturnType<typeof signalsOf> {
  return signalsOf(PACK_ID);
}

export interface SignalHit {
  /** The `value` of the rule, with captures filled in. */
  value: string | undefined;
  /** The id of the rule that matched (DATAP-1009). */
  ruleId: string;
  /** The text that the rule matched. */
  matched: string;
  /** 0-based offset of the match in the text. */
  index: number;
}

/** The best rule of the signal that matches the text, with the matched text. */
export function signalHit(text: string, signal: string): SignalHit | undefined {
  const pack = getRuleEngine().pack(PACK_ID, "span_signal");
  const rules = pack.byOutcome("signal").get(signal);
  const hit = rules ? pack.firstStringIn(rules, text) : undefined;
  return hit ? { ruleId: hit.rule.id, value: hit.outcome.value, matched: text.slice(hit.index, hit.index + hit.length), index: hit.index } : undefined;
}

/** Every non-overlapping match of the signal in the text, left to right. */
export function signalHits(text: string, signal: string): SignalHit[] {
  const out: SignalHit[] = [];
  let offset = 0;
  while (offset <= text.length) {
    const hit = signalHit(text.slice(offset), signal);
    if (!hit) break;
    out.push({ ...hit, index: hit.index + offset });
    offset += hit.index + Math.max(hit.matched.length, 1);
  }
  return out;
}
