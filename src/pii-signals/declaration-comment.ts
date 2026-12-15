import { getRuleEngine } from "../rules";
import { matchPiiSignalsInFile } from "./match-pii-signals";

const declarationComments = () => getRuleEngine().pack("declaration-comments", "span_signal");

/**
 * The concepts whose field a comment line declares (`#  email  :string` in a Rails schema block,
 * `@property string $user_email`), each with the id of the rule that read the declaration. Only
 * the declared name is matched, so other words of the comment are left out. Empty for any other
 * comment.
 */
export function conceptsDeclaredInComment(line: string, filePath: string, language?: string): Map<string, string> {
  const declared = new Map<string, string>();
  for (const hit of declarationComments().matchAll(line, { language })) {
    const name = hit.outcome.value;
    if (!name) continue;
    for (const match of matchPiiSignalsInFile({ filePath, content: name })) {
      if (!declared.has(match.id)) declared.set(match.id, hit.rule.id);
    }
  }
  return declared;
}
