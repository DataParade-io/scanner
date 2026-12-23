import { getRuleEngine } from "../rules";
import { matchPiiSignalsInFile } from "./match-pii-signals";

const declarationComments = () => getRuleEngine().pack("declaration-comments", "span_signal");

/**
 * The concepts whose field a comment line declares (`#  email  :string` in a Rails schema block,
 * `@property string $user_email`), each with the id of the rule that read the declaration. The declared name is matched, and so are the hits of the
 * whole-file match on that line (a short name that needs its table's company); other words of the comment
 * are left out. Empty for any other comment.
 */
export function conceptsDeclaredInComment(
  line: string,
  filePath: string,
  language?: string,
  lineHitIds: Iterable<string> = [],
): Map<string, string> {
  const declared = new Map<string, string>();
  for (const hit of declarationComments().matchAll(line, { language })) {
    const name = hit.outcome.value;
    if (!name) continue;
    for (const match of matchPiiSignalsInFile({ filePath, content: name })) {
      if (!declared.has(match.id)) declared.set(match.id, hit.rule.id);
    }
    // A short name (ip, zip, state) is personal data only with the company it keeps in its table, which the
    // whole-file match has weighed: its hits on this declaration line count as declared by the comment, unless the
    // rest of the comment (its description) gives the same hit without the name.
    const ofDescription = new Set(
      matchPiiSignalsInFile({ filePath, content: line.split(name).join("x") }).map((match) => match.id),
    );
    for (const id of lineHitIds) if (!declared.has(id) && !ofDescription.has(id)) declared.set(id, hit.rule.id);
  }
  return declared;
}
