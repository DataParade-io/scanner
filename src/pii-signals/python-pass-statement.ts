/**
 * Python's `pass` statement shares its word with `pass`, the short name for a password
 * (DATAP-962). A line whose only statement is `pass`, alone or after a colon
 * (`except KeyError: pass`), names no data, so the word is blanked before matching.
 */
const PASS_STATEMENT_LINE = /^([ \t]*(?:[^\n#'"]*:[ \t]*)?)pass([ \t]*(?:#[^\n]*)?)$/gm;

export function blankPythonPassStatements(text: string): string {
  return text.replace(PASS_STATEMENT_LINE, "$1$2");
}
