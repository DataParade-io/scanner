import { storedHas, storedValue, storedValues } from "./stored-field-rules";
import { countWork } from "./stored-field-work";

/**
 * What one declaration says about its field (KDATAP-ac0e6f): its text, its length, whether it can be
 * null, where it points, which validators check it and whether a comment sits by it. The words that
 * mean "length", "nullable" or "validator" are in patterns/stored-fields.rules.yaml. This module cuts
 * the declaration out of the file and reads the rules' captures.
 */

export interface DeclarationBlock {
  /** 1-based first and last line of the declaration, with its decorators and annotations. */
  start: number;
  end: number;
  text: string;
  /**
   * False when `text` is empty because it could not be told: the line is too long to cut, or it holds
   * several declarations and this one's own words could not be found. A detail is then left out, which
   * means "not known".
   */
  read: boolean;
  /** True when the line holds several declarations and `text` is cut to this one. Options may be shared, so a default says nothing. */
  shared: boolean;
}

/** The declarations on one line, for cutting the text of one of them. */
export interface LineShare {
  name: string;
  names: readonly string[];
}

function lastWord(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1);
}

function isIdentifierChar(char: string | undefined): boolean {
  return char !== undefined && ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z") || (char >= "0" && char <= "9") || char === "_");
}

/** Where the name stands as a whole word in the line. */
function occurrences(line: string, name: string): number[] {
  countWork("ruleChars", line.length);
  const out: number[] = [];
  for (let at = line.indexOf(name); at >= 0; at = line.indexOf(name, at + 1)) {
    if (!isIdentifierChar(line[at - 1]) && !isIdentifierChar(line[at + name.length])) out.push(at);
  }
  return out;
}

/**
 * The part of a line that belongs to one declaration: from its name to the name of the next declaration.
 * Undefined when a name is not found once, because then the cut could land in the wrong place.
 */
function cutLine(line: string, share: LineShare): string | undefined {
  const own = occurrences(line, lastWord(share.name));
  if (own.length !== 1) return undefined;
  let end = line.length;
  for (const other of share.names) {
    if (other === share.name) continue;
    const found = occurrences(line, lastWord(other));
    if (found.length !== 1) return undefined;
    if (found[0] > own[0] && found[0] < end) end = found[0];
  }
  return line.slice(own[0], end);
}

const MAX_BLOCK_LINES = 40;
/** A longer line (a minified file) holds many declarations: its text says nothing about one field, and cutting it for each field would grow with the square of its length. */
const MAX_LINE_CHARS = 2000;

/** How many more closing than opening brackets the line has; quoted text is not counted. */
function bracketBalance(line: string): number {
  let balance = 0;
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "(" || char === "[" || char === "{") balance -= 1;
    else if (char === ")" || char === "]" || char === "}") balance += 1;
  }
  return balance;
}

/**
 * The declaration that starts on `line`: the decorator or annotation lines above it (a multi-line one
 * included), the line itself, and the lines after it while a bracket is open or the next line continues
 * a call chain (`.references(...)`, `->nullable()`).
 */
export function declarationBlock(lines: readonly string[], line: number, share?: LineShare): DeclarationBlock {
  if ((lines[line - 1] ?? "").length > MAX_LINE_CHARS) return { start: line, end: line, text: "", read: false, shared: false };
  if (share !== undefined && share.names.length > 1) {
    const own = cutLine(lines[line - 1] ?? "", share);
    return { start: line, end: line, text: own ?? "", read: own !== undefined, shared: true };
  }
  let start = line;
  // Up: annotation lines, and the closing lines of a multi-line annotation back to the line that opens it.
  // Lines walked while the annotation is still open count only if its opening line is found.
  let open = 0;
  for (let index = line - 1; index >= 1 && line - index <= MAX_BLOCK_LINES; index -= 1) {
    const text = (lines[index - 1] ?? "").trim();
    if (text === "") break;
    const balance = bracketBalance(text);
    if (open > 0) {
      open += balance;
      if (open <= 0) {
        if (!storedHas(text, "annotation_line")) break;
        start = index;
        open = 0;
      }
      continue;
    }
    if (balance > 0) {
      open = balance;
      continue;
    }
    if (storedHas(text, "annotation_line")) {
      start = index;
      continue;
    }
    break;
  }
  // Down: until the brackets close, and through a continued call chain.
  let end = line;
  let unclosed = -bracketBalance(lines[line - 1] ?? "");
  while (end < lines.length && end - line < MAX_BLOCK_LINES) {
    const next = (lines[end] ?? "").trim();
    if (next === "" || !(unclosed > 0 || next.startsWith(".") || next.startsWith("->"))) break;
    end += 1;
    unclosed -= bracketBalance(next);
  }
  return { start, end, text: lines.slice(start - 1, end).join("\n"), read: true, shared: false };
}

/** Whether a comment is on the declaration's line or directly above its block. */
export function hasDocComment(lines: readonly string[], block: DeclarationBlock, line: number): boolean {
  const above = (lines[block.start - 2] ?? "").trim();
  if (above !== "" && storedHas(above, "comment_line")) return true;
  const own = lines[line - 1] ?? "";
  // A line too long to read (a minified file) is not searched for a comment, for each of its fields.
  return own.length <= MAX_LINE_CHARS && storedHas(own, "trailing_comment");
}

/** The declared length, when the declaration states one. */
export function declaredLength(text: string): number | undefined {
  const value = storedValue(text, "length");
  return value !== undefined ? Number(value) : undefined;
}

/** Names inside a validator list or tag (`validate_email, MinLengthValidator(3)`), without arguments. */
function validatorNames(value: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      names.push(current);
      current = "";
    } else current += char;
  }
  names.push(current);
  return names.map((name) => name.replace(/\(.*$/s, "").replace(/=.*$/, "").trim()).filter((name) => name.length > 0);
}

/** The validators and checks on the declaration, in order, once each. */
export function declaredValidators(text: string): string[] {
  const seen = new Set<string>();
  for (const value of storedValues(text, "validator")) for (const name of validatorNames(value)) seen.add(name);
  return [...seen];
}

/** The table or model the declaration points at, as written (a dotted or quoted name loses its quotes). */
export function declaredReference(text: string): string | undefined {
  return storedValue(text, "references")?.replace(/["`\[\]]/g, "");
}

/**
 * Whether the declaration can be null: what it says, else the default of its schema style. Undefined
 * when neither settles it.
 */
export function declaredNullable(text: string, style: string | undefined, explicitOnly = false): boolean | undefined {
  const said = storedValue(text, "nullable");
  if (said !== undefined) return said === "true";
  if (explicitOnly) return undefined;
  const byStyle = style !== undefined ? storedValue(style, "nullable_default") : undefined;
  return byStyle !== undefined ? byStyle === "true" : undefined;
}
