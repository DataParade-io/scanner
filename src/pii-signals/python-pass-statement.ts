/**
 * Python's `pass` statement shares its word with `pass`, the short name for a password
 * (DATAP-962). A line whose only statement is `pass`, alone or after a colon
 * (`except KeyError: pass`), names no data, so the word is blanked before matching.
 */
// The text before the colon starts with a non-blank character, so the indent and that text never
// share a character: a line of 200k spaces took time in proportion to the square of its length.
const PASS_STATEMENT_LINE = /^([ \t]*(?:(?:[^\s#'"][^\n#'"]*)?:[ \t]*)?)pass([ \t]*(?:#[^\n]*)?)$/gm;

export function blankPythonPassStatements(text: string): string {
  return text.replace(PASS_STATEMENT_LINE, "$1$2");
}
