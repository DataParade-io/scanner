/**
 * Data categories of the objects that a call passes on (DATAP-1040).
 *
 * A flow's call site often passes one object and names none of its fields: `create(params)`,
 * `repo.save(userDto)`, `Insert(ctx, &u)`, `Model.objects.create(**data)`, `family.children.new(child_params)`.
 * The fields (`email`, `first_name`) are where the object is built or where its type is declared. This module
 * follows the object that the call passes, not a wider line window:
 *
 *   1. the bare names that the call passes (`params`, `&u`, `**data`), read from the call's own parentheses;
 *   2. for each name, in the function that holds the call: the statements that build it (`params = {...}`,
 *      `u := &User{...}`), the statements that set one of its fields (`user.email = ...`), and the
 *      statement that gives it a type (`u *User`, `dto: CreateUserDto`, `UmsMember member = ...`);
 *   3. for each type, the declaration of that type in the same file or in another file of the repository;
 *   3b. the object that the call acts on (`user.save()`): the statements that set its fields;
 *   4. for a name that no statement builds, the function of that name in the same file (`def child_params`).
 *
 * The result is the text of those statements and declarations. The caller reads the categories from it, with
 * the same rules that read a line of code. Which code builds, types or declares an object is in
 * patterns/flow-argument-objects.rules.yaml; this file counts brackets and indentation and nothing else.
 */
import { getRuleEngine } from "../rules";
import type { FileInfo } from "../core/types/file";
import { enclosingScopeFinder } from "./intra-component-lineage";

type Pack = ReturnType<typeof argumentObjectPack>;

function argumentObjectPack() {
  return getRuleEngine().pack("flow-argument-objects", "span_signal");
}

/** A value that a rule captured, with the 0-based line of the match in the text that was read. */
interface Hit {
  value: string;
  line: number;
}

/** Longest statement or declaration that is read, in lines and characters. */
const MAX_BLOCK_LINES = 60;
const MAX_BLOCK_CHARS = 4000;
/** Lines of a call that are read to find its parentheses. */
const MAX_CALL_LINES = 8;
/** Declarations of one type name that are read; a name declared in more files is too common to follow. */
const MAX_DECLARATIONS_PER_TYPE = 3;

/** What a line starts with when it continues the call above it. */
const CHAIN_STARTS = [".", "->", "?."];
const OPENERS = "([{";
const CLOSERS = ")]}";

function newlineOffsets(text: string): number[] {
  const offsets: number[] = [];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) offsets.push(i);
  return offsets;
}

function lineOfOffset(newlines: readonly number[], offset: number): number {
  let low = 0;
  let high = newlines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (newlines[mid]! < offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

function hitsOf(pack: Pack, text: string, signal: string, language: string): Hit[] {
  const newlines = newlineOffsets(text);
  return pack
    .matchAll(text, { language, filter: (rule) => rule.outcome.signal === signal })
    .flatMap((hit) => (hit.outcome.value === undefined ? [] : [{ value: hit.outcome.value, line: lineOfOffset(newlines, hit.index) }]));
}

function indentOf(line: string): number {
  let n = 0;
  while (n < line.length && (line[n] === " " || line[n] === "\t")) n += 1;
  return n;
}

/** Bracket depth change of a line. Quotes are not parsed: a block that miscounts ends at the caps. */
function depthChange(line: string): { delta: number; opened: boolean } {
  let delta = 0;
  let opened = false;
  for (const ch of line) {
    if (OPENERS.includes(ch)) {
      delta += 1;
      opened = true;
    } else if (CLOSERS.includes(ch)) delta -= 1;
  }
  return { delta, opened };
}

/**
 * Lines that belong to the statement or declaration that starts at `start`: until its brackets close, and for a
 * declaration also the indented block under it (Python, Ruby) or the braces on the next line (C#, Go).
 */
function blockText(lines: readonly string[], start: number, limit: number, declaration: boolean): string {
  const out: string[] = [];
  let chars = 0;
  let depth = 0;
  let index = start;
  let sawOpen = false;
  const baseIndent = indentOf(lines[start] ?? "");
  const last = Math.min(lines.length, limit, start + MAX_BLOCK_LINES);
  for (; index < last; index += 1) {
    const line = lines[index]!;
    chars += line.length + 1;
    if (chars > MAX_BLOCK_CHARS) break;
    out.push(line);
    const { delta, opened } = depthChange(line);
    depth += delta;
    sawOpen = sawOpen || opened;
    if (depth <= 0 && (sawOpen || !declaration)) {
      index += 1;
      break;
    }
    if (depth <= 0 && declaration) {
      // No bracket yet: braces on the next line, or an indented block.
      const next = lines[index + 1];
      if (next === undefined) {
        index += 1;
        break;
      }
      const trimmed = next.trim();
      if (trimmed.startsWith("{")) continue;
      if (trimmed === "" || indentOf(next) > baseIndent) continue;
      index += 1;
      break;
    }
  }
  // A declaration without brackets keeps its indented block; one with brackets is done.
  if (declaration && !sawOpen) {
    for (; index < last; index += 1) {
      const line = lines[index]!;
      if (line.trim() !== "" && indentOf(line) <= baseIndent) break;
      chars += line.length + 1;
      if (chars > MAX_BLOCK_CHARS) break;
      out.push(line);
    }
  }
  return out.join("\n");
}

/** The top-level arguments of every call whose parentheses open in `text`. */
function callArguments(text: string): string[] {
  const args: string[] = [];
  const stack: Array<{ ch: string; from: number }> = [];
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (OPENERS.includes(ch)) stack.push({ ch, from: i + 1 });
    else if (CLOSERS.includes(ch)) {
      const top = stack.pop();
      if (top?.ch === "(") args.push(...splitTopLevel(text.slice(top.from, i)));
    }
  }
  return args;
}

/** Splits a call's argument text at the commas that sit outside brackets and quotes. */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (OPENERS.includes(ch)) depth += 1;
    else if (CLOSERS.includes(ch)) depth -= 1;
    else if (ch === "," && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

/** The text of the call that starts on a line: the line and the lines until its parentheses close. */
function callText(lines: readonly string[], index: number): string {
  const out: string[] = [];
  let depth = 0;
  for (let i = index; i < Math.min(lines.length, index + MAX_CALL_LINES); i += 1) {
    out.push(lines[i]!);
    depth += depthChange(lines[i]!).delta;
    if (depth <= 0) break;
  }
  return out.join("\n");
}

/**
 * The text of the call that starts on a line, with the calls chained to it on the next lines
 * (`await db` / `.update(users)` / `.set({ name })`).
 */
export function chainedCallText(lines: readonly string[], index: number): string {
  let text = callText(lines, index);
  let next = index + text.split("\n").length;
  while (next < Math.min(lines.length, index + MAX_BLOCK_LINES) && CHAIN_STARTS.some((start) => lines[next]!.trimStart().startsWith(start))) {
    const link = callText(lines, next);
    text += `\n${link}`;
    next += link.split("\n").length;
  }
  return text;
}

/** Where the declarations of the types of a repository are. Built once per list of files, on first use. */
export interface TypeIndex {
  declarations(typeName: string): Array<{ lines: string[]; line: number }>;
}

const typeIndexes = new WeakMap<readonly FileInfo[], TypeIndex>();

export function typeIndexOf(files: readonly FileInfo[]): TypeIndex {
  let index = typeIndexes.get(files);
  if (index) return index;
  const byName = new Map<string, Array<{ lines: string[]; line: number }>>();
  let built = false;
  const build = () => {
    built = true;
    const pack = argumentObjectPack();
    for (const file of files) {
      if (typeof file.content !== "string" || file.content.length === 0) continue;
      const hits = hitsOf(pack, file.content, "type_declaration", file.language);
      if (hits.length === 0) continue;
      const lines = file.content.split("\n").map((line) => line.trimEnd());
      for (const hit of hits) {
        const entries = byName.get(hit.value) ?? [];
        entries.push({ lines, line: hit.line });
        byName.set(hit.value, entries);
      }
    }
  };
  index = {
    declarations(typeName) {
      if (!built) build();
      return byName.get(typeName) ?? [];
    },
  };
  typeIndexes.set(files, index);
  return index;
}

/** The declaration of a type or schema that starts on line `line` (0-based), with its fields. */
export function declarationText(lines: readonly string[], line: number): string {
  return blockText(lines, line, lines.length, true);
}

const functionDeclarationCache = new WeakMap<readonly string[], Hit[]>();

function functionDeclarations(pack: Pack, lines: string[], language: string): Hit[] {
  let hits = functionDeclarationCache.get(lines);
  if (!hits) {
    hits = hitsOf(pack, lines.join("\n"), "function_declaration", language);
    functionDeclarationCache.set(lines, hits);
  }
  return hits;
}

/**
 * The function declaration that is still open at the call, for code whose function header the scope finder does not
 * read (a Go method with a receiver). Open: the brackets from the declaration to the call do not close.
 */
function openFunctionStart(pack: Pack, lines: string[], callIndex: number, language: string): number | undefined {
  let found: number | undefined;
  for (const hit of functionDeclarations(pack, lines, language)) if (hit.line < callIndex) found = hit.line;
  if (found === undefined) return undefined;
  let depth = 0;
  for (let i = found; i < callIndex; i += 1) depth += depthChange(lines[i]!).delta;
  return depth > 0 ? found : undefined;
}

const scopeFinders = new WeakMap<readonly string[], ReturnType<typeof enclosingScopeFinder>>();

/**
 * The text of the objects that the call on line `callIndex` (0-based) passes on: the statements that build them, the
 * statements that set their fields and the declarations of their types. Empty when the call passes no named object
 * or the code that builds it is not found. `lines` are the lines of `language` file `files` holds.
 */
export function argumentObjectText(
  lines: string[],
  callIndex: number,
  language: string,
  types: TypeIndex,
): string {
  if (callIndex < 0 || callIndex >= lines.length) return "";
  const pack = argumentObjectPack();
  const args = callArguments(callText(lines, callIndex));
  const names = new Set<string>();
  for (const arg of args) {
    const hit = hitsOf(pack, arg, "argument_name", language)[0];
    if (hit) names.add(hit.value);
  }
  // The object that the call acts on (`user.save()`): only the fields that the function sets on it are read.
  const receivers = new Set<string>();
  for (const hit of hitsOf(pack, lines[callIndex]!, "receiver_name", language)) receivers.add(hit.value);
  if (names.size === 0 && receivers.size === 0) return "";

  let findScope = scopeFinders.get(lines);
  if (!findScope) {
    findScope = enclosingScopeFinder(lines);
    scopeFinders.set(lines, findScope);
  }
  const scope = findScope(callIndex);
  let scopeStart = scope.startLine - 1;
  const scopeEnd = Math.min(Math.max(scope.endLine, callIndex + 1), lines.length);
  // The scope finder names the nearest header above the call, which can be a function that already ended.
  if (scopeStart === callIndex || scope.endLine <= callIndex) scopeStart = openFunctionStart(pack, lines, callIndex, language) ?? scopeStart;
  // The lines of the function that come before the call, and the call's own line (a statement can build and pass).
  const before = lines.slice(scopeStart, callIndex + 1);
  const beforeText = before.join("\n");
  const assigned = hitsOf(pack, beforeText, "assigned_name", language);
  const fieldAssigned = hitsOf(pack, beforeText, "field_assigned_name", language);
  const typed = hitsOf(pack, beforeText, "typed_name", language);

  const parts: string[] = [];
  const seenBlocks = new Set<string>();
  const add = (key: string, text: string) => {
    if (text.trim() === "" || seenBlocks.has(key)) return;
    seenBlocks.add(key);
    parts.push(text);
  };

  for (const name of receivers) {
    if (names.has(name)) continue;
    // The record was built here (`child = family.children.new(child_params)`): what its constructor gets is in it.
    for (const hit of hitsOf(pack, beforeText, "constructed_receiver", language)) {
      const line = scopeStart + hit.line;
      if (hit.value !== name || line === callIndex) continue;
      const construction = blockText(lines, line, scopeEnd, false);
      add(`s:${line}`, construction);
      for (const arg of callArguments(construction)) {
        const passed = hitsOf(pack, arg, "argument_name", language)[0];
        if (passed && passed.value !== name) names.add(passed.value);
      }
    }
    for (const hit of fieldAssigned) {
      if (hit.value !== name || scopeStart + hit.line === callIndex) continue;
      add(`s:${scopeStart + hit.line}`, blockText(lines, scopeStart + hit.line, scopeEnd, false));
    }
  }
  for (const name of names) {
    let built = false;
    for (const hit of assigned) {
      // The call's own line holds the name as an argument, not as a target, unless it is also assigned there.
      if (hit.value !== name || scopeStart + hit.line === callIndex) continue;
      built = true;
      add(`s:${scopeStart + hit.line}`, blockText(lines, scopeStart + hit.line, scopeEnd, false));
    }
    for (const hit of fieldAssigned) {
      if (hit.value !== name || scopeStart + hit.line === callIndex) continue;
      built = true;
      add(`s:${scopeStart + hit.line}`, blockText(lines, scopeStart + hit.line, scopeEnd, false));
    }
    for (const hit of typed) {
      const [typedName, typeName] = hit.value.split(" ");
      if (typedName !== name || !typeName) continue;
      const declarations = types.declarations(typeName);
      if (declarations.length === 0 || declarations.length > MAX_DECLARATIONS_PER_TYPE) continue;
      built = true;
      for (const declaration of declarations) {
        add(`t:${typeName}:${declaration.line}:${declaration.lines.length}`, blockText(declaration.lines, declaration.line, declaration.lines.length, true));
      }
    }
    if (!built) {
      // No statement of this function builds the name. It may be a function of the file (`def child_params`).
      for (const hit of functionDeclarations(pack, lines, language)) {
        if (hit.value === name && hit.line !== scopeStart) add(`f:${hit.line}`, blockText(lines, hit.line, lines.length, true));
      }
    }
  }
  return parts.join("\n");
}
