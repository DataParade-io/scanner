/**
 * Reading name lists from rule packs (DATAP-1004 gap 1).
 *
 * A name list is a `span_signal` rule with `match.words`. The pack says which words belong to the
 * list; this module only asks "is this word in the list". Answers are cached per word.
 */
import { signalsOf } from "../data-flow/rule-signals";

const MAX_CACHED = 5000;

/** A drop-in for the `has` of a Set of words that now lives in a rule pack. */
export interface WordList {
  has(word: string): boolean;
}

/** The list of the signal in the pack. The pack loads on the first `has`, not when this is called. */
export function wordList(pack: string, signal: string): WordList {
  const answers = new Map<string, boolean>();
  return {
    has(word) {
      const known = answers.get(word);
      if (known !== undefined) return known;
      const answer = signalsOf(pack).has(word, signal);
      if (answers.size >= MAX_CACHED) answers.clear();
      answers.set(word, answer);
      return answer;
    },
  };
}
