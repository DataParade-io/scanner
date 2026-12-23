import { getRuleEngine } from "../rules";

/**
 * The lines of a file that list the names of fields and declare none of them (a hidden or fillable list of a
 * model, the parameters a log filter hides), by patterns/name-list-lines.rules.yaml. An occurrence on such a
 * line repeats a field that a declaration elsewhere counts.
 */
export function nameListLines(path: string, lines: readonly string[]): Set<number> {
  const found = new Set<number>();
  const pack = getRuleEngine().pack("name-list-lines", "line_class");
  for (const match of pack.matchLines({ path, lines: [...lines] })) found.add(match.evidence.startLine);
  return found;
}
