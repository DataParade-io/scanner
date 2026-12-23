import { getRuleEngine } from "../rules";
import type { CompiledGuards } from "../rules/engine";
import { requirePersonalDataConcept } from "./personal-data-taxonomy";

/**
 * A detector rule, read from the pii-signals rule pack (patterns/pii-signals.rules.yaml). Its
 * `id` is the personal-data type it detects: a concept CURIE from
 * patterns/personal-data-taxonomy.yaml (`pd:EmailAddress`), used unchanged as the data item
 * id and the occurrence label.
 */

export interface PiiSignalRule {
  id: string;
  /** Id of the rule in the pii-signals pack (`pii-signals/email-address`), for provenance (DATAP-1009). */
  ruleId: string;
  category: "identifiers" | "profile_data" | "credentials";
  /** Lower-case words a source identifier uses for the type, in order (`phone`, `number`). */
  nameWords: string[];
  /** Whole identifiers that name the type (`user_email`, `fax`); the pack has them in `aliases`. */
  aliases: string[];
  patterns: RegExp[];
  /** The context the rule needs (`requires` of the rule): a word in the file or on the lines around a match. */
  guards?: CompiledGuards;
}

let cachedRules: PiiSignalRule[] | undefined;

export function loadPiiSignalRules(): PiiSignalRule[] {
  if (cachedRules) return cachedRules;
  const pack = getRuleEngine().pack("pii-signals", "pii_signal");
  const seen = new Set<string>();
  cachedRules = pack.rules.map((rule) => {
    const id = rule.outcome.concept;
    requirePersonalDataConcept(id);
    if (seen.has(id)) {
      throw new Error(`PII signal rules (${pack.file}): two rules detect '${id}'; one rule per type`);
    }
    seen.add(id);
    return {
      id,
      ruleId: rule.id,
      category: rule.outcome.category,
      nameWords: rule.outcome.name_words,
      aliases: rule.outcome.aliases,
      patterns: [...rule.regexes],
      ...(rule.guards ? { guards: rule.guards } : {}),
    };
  });
  return cachedRules;
}

/** The pii-signals rule that detects a personal-data concept, or undefined for a concept the pack does not detect. */
export function piiRuleIdForConcept(concept: string): string | undefined {
  return loadPiiSignalRules().find((candidate) => candidate.id === concept)?.ruleId;
}

/**
 * The words a source identifier uses for a rule's type (`pd:EmailAddress` -> `email`). Name
 * heuristics match compound identifiers by these words, never by the type's CURIE.
 */
export function ruleNameWords(ruleId: string): string[] {
  const rule = loadPiiSignalRules().find((candidate) => candidate.id === ruleId);
  if (!rule) throw new Error(`No PII signal rule detects '${ruleId}'`);
  return rule.nameWords;
}
