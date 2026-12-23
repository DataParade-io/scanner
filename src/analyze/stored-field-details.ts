import { storedHas, storedValue, storedValues } from "./stored-field-rules";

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
export function declarationBlock(lines: readonly string[], line: number): DeclarationBlock {
  if ((lines[line - 1] ?? "").length > MAX_LINE_CHARS) return { start: line, end: line, text: "" };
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
  return { start, end, text: lines.slice(start - 1, end).join("\n") };
}

/** Whether a comment is on the declaration's line or directly above its block. */
export function hasDocComment(lines: readonly string[], block: DeclarationBlock, line: number): boolean {
  const above = (lines[block.start - 2] ?? "").trim();
  if (above !== "" && storedHas(above, "comment_line")) return true;
  const own = lines[line - 1] ?? "";
  return storedHas(own, "trailing_comment");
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
export function declaredNullable(text: string, style: string | undefined): boolean | undefined {
  const said = storedValue(text, "nullable");
  if (said !== undefined) return said === "true";
  const byStyle = style !== undefined ? storedValue(style, "nullable_default") : undefined;
  return byStyle !== undefined ? byStyle === "true" : undefined;
}
