import { getRuleEngine } from "../rules";

/**
 * Blanks text that is not a value before a line is read for personal data: a translation key, a
 * module or URL path, a prose message, an `Email` or `Mail` class reference, and (in Ruby) an
 * `email?` predicate. These hold the same words as a field name and name no data. The rules are
 * in patterns/pii-text-blanking.rules.yaml.
 */
export function blankNonValueText(line: string, language?: string): string {
  return getRuleEngine()
    .pack("pii-text-blanking", "text_rewrite")
    .replaceAll(line, (outcome) => outcome.replacement, { language: language ?? "other" });
}
