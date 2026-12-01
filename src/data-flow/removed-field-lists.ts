/**
 * Field names that an app removes before data leaves it (DATAP-962).
 *
 * A scrubber's denylist, a redaction list or a `before_send` filter names personal-data
 * fields so that they are not sent. Reading those names as a flow's data categories says the
 * opposite of what the code does. These are the lines of such statements: the line that names
 * the scrubber, the bracketed list it opens, and the body of a filter function.
 */
const REMOVED_FIELD_LIST_NAME =
  /deny_?list|block_?list|black_?list|scrub|redact|before_?send|before_?breadcrumb|sensitive_?(?:fields|keys)|sanitiz\w*?_?(?:fields|keys)/i;
const PYTHON_FUNCTION_DEFINITION = /^(\s*)(?:async\s+)?def\s/;
const LONGEST_REMOVED_FIELD_STATEMENT_IN_LINES = 200;

function codeWithoutStringsAndComments(line: string): string {
  return line
    .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "")
    .replace(/\/\/.*$/, "")
    .replace(/#.*$/, "");
}

function bracketDepthChange(line: string): number {
  const code = codeWithoutStringsAndComments(line);
  const opened = (code.match(/[[({]/g) ?? []).length;
  const closed = (code.match(/[\])}]/g) ?? []).length;
  return opened - closed;
}

function indentationWidth(line: string): number {
  return line.length - line.trimStart().length;
}

function lastLineOfPythonFunctionBody(lines: string[], definitionIndex: number): number {
  const definitionIndentation = indentationWidth(lines[definitionIndex]!);
  let lastBodyLine = definitionIndex;
  const searchLimit = Math.min(lines.length - 1, definitionIndex + LONGEST_REMOVED_FIELD_STATEMENT_IN_LINES);
  for (let index = definitionIndex + 1; index <= searchLimit; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") continue;
    if (indentationWidth(line) <= definitionIndentation) break;
    lastBodyLine = index;
  }
  return lastBodyLine;
}

function lastLineOfBracketedStatement(lines: string[], startIndex: number): number {
  let depth = 0;
  const searchLimit = Math.min(lines.length - 1, startIndex + LONGEST_REMOVED_FIELD_STATEMENT_IN_LINES);
  for (let index = startIndex; index <= searchLimit; index += 1) {
    depth += bracketDepthChange(lines[index]!);
    if (depth <= 0) return index;
  }
  return searchLimit;
}

/** Line indexes (0-based) that list fields the app removes rather than sends. */
export function linesListingRemovedFields(lines: string[]): Set<number> {
  const removedFieldLines = new Set<number>();
  for (let index = 0; index < lines.length; index += 1) {
    if (removedFieldLines.has(index)) continue;
    const line = lines[index]!;
    if (!REMOVED_FIELD_LIST_NAME.test(codeWithoutStringsAndComments(line))) continue;
    const lastLine = PYTHON_FUNCTION_DEFINITION.test(line)
      ? lastLineOfPythonFunctionBody(lines, index)
      : lastLineOfBracketedStatement(lines, index);
    for (let covered = index; covered <= lastLine; covered += 1) removedFieldLines.add(covered);
  }
  return removedFieldLines;
}
