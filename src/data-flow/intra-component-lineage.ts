import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import type { DetectedComponent } from "../core/types/component";
import type { DataFlowType, DetectedDataFlow } from "../core/types/data-flow";
import type { FileInfo } from "../core/types/file";
import { loadPiiSignalRules } from "../pii-signals/pii-signal-rules";
import { splitCamelCaseParts } from "../pii-signals/pii-signal-aliases";
import { blankPythonPassStatements } from "../pii-signals/python-pass-statement";
import { resolveComponentForEvidence } from "./component-evidence-resolution";
import { resolveDataAccessEndpoints } from "./data-access-endpoints";
import { DATA_ACCESS_CALL_REASON } from "./dedupe";
import { normalizeProjectPath } from "./import-graph";
import { argumentObjectText, typeIndexOf } from "./argument-object-categories";
import { buildEloquentModelCalls } from "./eloquent-model-calls";
import { frameworkLookup } from "./framework-detection";
import { buildWrapperCallIndex, type MethodRegion } from "./repository-wrapper-calls";
import { sectionIdForFile } from "./source-resolution";
import { signalsOf } from "./rule-signals";
import {
  findEnclosingPersonalDataRouteLine,
  flowStructure,
  hasIntraComponentTransformationEvidence,
  hasPersonalDataAssociationReference,
  hasPersonalDataRouteReference,
  hasStrongTransformationOnSpan,
  hasStructureSignal,
  inferDataCategoriesFromSpan,
  inferFlowTypeFromSpan,
  isOrmModelSpan,
  isRailsFileLevelDeclarationSpan,
  isRouteDeclarationSpan,
  isRouteDeclarationWithPersonalData,
  isSchemaDeclarationSpan,
} from "./transformation-patterns";

const CONTEXT_LINE_RADIUS = 15;
const INTRA_LINEAGE_CONFIDENCE = 0.75;

// Scope headers and class headers: the syntax that opens a function or a type. They find where
// a scope starts, so a span can be read with the code of its function. They do not decide what a
// line means, so they are not rules.
const SCOPE_ENCLOSING_DEF_PATTERNS = [
  /^\s*(export\s+)?(async\s+)?function\s+\w+/,
  /^\s*func\s+\w+/,
  /^\s*constructor\s*\(/,
  /^\s*(?:public|private|protected|internal|static)\s+(?:async\s+)?\w+\s*\(/,
  /^\s*(?:public|private|protected|internal|static)\s+.*\([^)]*\)\s*:\s*[^{;]+\s*\{/,
  /^\s*(?:public|private|protected|internal|static)\s+.*\([^)]*\)\s*[{;]/,
  /^\s*(?:public|private|protected|internal|static|final|abstract)\s+function\s+\w+/,
  /^\s*def\s+self\.\w+/,
  /^\s*def\s+\w+/,
  /^\s*async\s+def\s+\w+/,
  /^\s*async\s+[_\w]+\s*\(/,
  /^\s*[_\w]+\s*=\s*(async\s+)?\([^)]*\)\s*=>/,
  /^\s*[_\w]+\s*=\s*function\s*\(/,
  /^\s*\w+\s*=\s*(async\s+)?\([^)]*\)\s*=>/,
  /^\s*\w+\s*=\s*function\s*\(/,
  /^\s*(public|private|protected|static|async)?\s*(?!if\b|while\b|for\b|switch\b|catch\b|elseif\b|else\b|foreach\b|do\b|unless\b|until\b)[_\w]+\s*\([^)]*\)\s*\{/,
  /^\s*(public|private|protected|internal|virtual|override|async|\s)+Task\s*<[^>]+>\s+\w+\s*\(/,
  /^\s*(public|private|protected|internal|virtual|override|async|\s)+Task\s+\w+\s*\(/,
];

const CLASS_DEF_PATTERNS = [
  /^\s*(export\s+)?class\s+\w+/,
  /^\s*class\s+\w+/,
  /^\s*module\s+\w+/,
  /^\s*interface\s+\w+/,
  /^\s*struct\s+\w+/,
];

export function isTestFile(filePath: string): boolean {
  return signalsOf("source-paths").has(normalizeProjectPath(filePath), "test_file");
}

export function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*")
  );
}

function buildContextSpan(lines: string[], centerLine: number): string {
  const start = Math.max(0, centerLine - 1 - CONTEXT_LINE_RADIUS);
  const end = Math.min(lines.length, centerLine + CONTEXT_LINE_RADIUS);
  return lines.slice(start, end).join("\n");
}

/**
 * What the personal-data patterns found in the last scope read: the pattern that matched, or none. The
 * lines of one function or class are asked about one after another, each with the text of the whole scope.
 */
let lastScope: { text: string; found: RegExp | undefined } | undefined;

/** How much of a scope is read again with each line when no pattern matched the scope before. */
const SCOPE_HEAD_CHARS = 2_000;

/** Whether a personal-data pattern matches the line followed by the text of its scope. */
export function namesPersonalData(span: string, scopeText: string): boolean {
  const text = `${span}\n${scopeText}`;
  if (lastScope?.text === scopeText) {
    if (lastScope.found?.test(text)) return true;
    // Nothing in this scope matched after another line, so a match now has to begin in this line or just
    // after it. A match in the shortened text is confirmed below on the whole text.
    if (!lastScope.found && scopeText.length > SCOPE_HEAD_CHARS) {
      const head = text.slice(0, span.length + SCOPE_HEAD_CHARS);
      if (!personalDataPattern(head)) return false;
    }
  }
  const found = personalDataPattern(text);
  lastScope = { text: scopeText, found };
  return found !== undefined;
}

function personalDataPattern(text: string): RegExp | undefined {
  for (const rule of loadPiiSignalRules()) {
    const found = rule.patterns.find((pattern) => pattern.test(text));
    if (found) return found;
  }
  return undefined;
}

function hasPersonalDataReference(span: string, contextSpan: string): boolean {
  if (
    isRouteDeclarationSpan(span, contextSpan) &&
    isRouteDeclarationWithPersonalData(span, contextSpan)
  ) {
    return true;
  }

  if (namesPersonalData(span, contextSpan)) {
    return true;
  }

  if (inferDataCategoriesFromSpan(span, contextSpan).length > 0) {
    return true;
  }

  if (hasPersonalDataAssociationReference(span, contextSpan)) {
    return true;
  }

  return false;
}

function shouldCollectCategoriesFromSpanOnly(span: string, contextSpan: string): boolean {
  return (
    isRailsFileLevelDeclarationSpan(span) ||
    isRouteDeclarationSpan(span, contextSpan) ||
    hasStructureSignal(span, "password_verification")
  );
}

function shouldSkipPiiRuleCategoryHarvest(span: string): boolean {
  return hasStructureSignal(span, "auth_credential_call");
}

/** Data categories that a line of code (`span`) and the code around it name. */
export function collectDataCategories(spanWithPassStatements: string, contextSpanWithPassStatements: string): string[] {
  const span = blankPythonPassStatements(spanWithPassStatements);
  const contextSpan = blankPythonPassStatements(contextSpanWithPassStatements);

  const categories = new Set<string>();
  const spanOnlyCategories = shouldCollectCategoriesFromSpanOnly(span, contextSpan);
  const inferContext = spanOnlyCategories ? span : contextSpan;

  if (!spanOnlyCategories && !shouldSkipPiiRuleCategoryHarvest(span)) {
    // A getter or a method named for the data (getUsername, sendEmail) names it in camelCase; the
    // rules read the words of the identifiers too.
    const words = splitCamelCaseParts(span).join(" ");
    for (const rule of loadPiiSignalRules()) {
      if (rule.patterns.some((pattern) => pattern.test(span) || pattern.test(words))) {
        categories.add(rule.id);
      }
    }
  }

  for (const category of inferDataCategoriesFromSpan(span, inferContext)) {
    categories.add(category);
  }

  return [...categories].sort((left, right) => left.localeCompare(right));
}

/** The categories of a flow's line, and those of the objects that its call passes (DATAP-1040). */
export function withArgumentObjectCategories(categories: string[], objectText: string): string[] {
  if (objectText === "") return categories;
  const merged = new Set(categories);
  for (const category of collectDataCategories(objectText, "")) merged.add(category);
  return [...merged].sort((left, right) => left.localeCompare(right));
}

/**
 * The flow type of an intra-component flow. A database call through an ORM or query builder
 * or a framework API that rules give a type (`callFlowType`) has that type. A model declaration keeps the type that the flow-type rules
 * give. Everything else is an in-process data_transfer, unless the rules see a database.
 */
function intraComponentFlowType(span: string, contextSpan: string, callFlowType: DataFlowType | undefined): DetectedDataFlow["type"] {
  if (callFlowType) {
    return callFlowType;
  }

  if (hasStructureSignal(span, "auth_credential_call", "password_verification")) {
    return "data_transfer";
  }

  if (isRailsFileLevelDeclarationSpan(span)) {
    return (flowStructure().value(span, "rails_persistence_callback") as DataFlowType | undefined) ?? "data_transfer";
  }

  const inferred = inferFlowTypeFromSpan(span, contextSpan);
  if (isOrmModelSpan(span) || isOrmModelSpan(contextSpan)) {
    return inferred;
  }
  return inferred === "database_query" ? inferred : "data_transfer";
}

function spanAnchorsEvidence(span: string, contextSpan: string, queryCall: boolean): boolean {
  if (isFileLevelDeclaration(span, contextSpan)) {
    return true;
  }
  return queryCall || hasStrongTransformationOnSpan(span);
}

function coOccursInFunctionScope(span: string, scopeText: string, queryCall: boolean): boolean {
  if (!queryCall && !hasStrongTransformationOnSpan(span)) {
    return false;
  }
  return hasPersonalDataReference(span, scopeText);
}

/** An import, or a line that holds only a quoted string, is not a statement that moves data. */
function isImportOrLiteralLine(span: string): boolean {
  const trimmed = span.trim();
  if (hasStructureSignal(trimmed, "barrel_export")) {
    return false;
  }
  return hasStructureSignal(trimmed, "import_line", "string_literal_line");
}

function isFileLevelDeclaration(span: string, contextSpan: string): boolean {
  if (isRouteDeclarationSpan(span, contextSpan)) {
    return true;
  }
  return isRailsFileLevelDeclarationSpan(span);
}

function countIndent(line: string): number {
  const match = line.match(/^(\s*)/);
  return match ? match[1].replace(/\t/g, "  ").length : 0;
}

type EnclosingScope = { startLine: number; endLine: number; readonly text: string };

/**
 * The enclosing scope of each line of one file, in O(n log n) per file.
 *
 * A line with no scope header above it is its own scope start, so a file without
 * function or class headers (a generated PHP baseline, a config array) has one scope
 * per line, each running to the end of the file. Caching the joined text of those
 * scopes kept O(lines^2) bytes alive and exhausted the heap on a 1.7 MB file. Only scope
 * end lines are cached; `text` is joined on read and only for lines that need it. Scope
 * ends come from a min segment tree over brace depth and a per-indent index of Ruby
 * `end` lines, so no lookup scans forward through the file.
 */
export function enclosingScopeFinder(lines: string[]): (lineIndex: number) => EnclosingScope {
  const nearestHeader: number[] = new Array(lines.length);
  let last = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (
      SCOPE_ENCLOSING_DEF_PATTERNS.some((pattern) => pattern.test(line)) ||
      CLASS_DEF_PATTERNS.some((pattern) => pattern.test(line))
    ) {
      last = index;
    }
    nearestHeader[index] = last;
  }
  const findScopeEnd = scopeEndFinder(lines);
  // Scope start -> last line index of the scope; null for a Ruby scope without its `end`.
  const ends = new Map<number, number | null>();
  return (lineIndex) => {
    const header = nearestHeader[lineIndex] ?? -1;
    const scopeStart = header >= 0 ? header : lineIndex;
    let end = ends.get(scopeStart);
    if (end === undefined) {
      end = findScopeEnd(scopeStart);
      ends.set(scopeStart, end);
    }
    // A Ruby scope without its closing `end` ends at the line asked about.
    const scopeEnd = end ?? lineIndex;
    return {
      startLine: scopeStart + 1,
      endLine: scopeEnd + 1,
      get text() {
        return lines.slice(scopeStart, scopeEnd + 1).join("\n");
      },
    };
  };
}

/**
 * Last line index of the scope that starts at `scopeStart`, or null for a Ruby scope
 * without a matching `end`.
 *
 * Brace scopes: the body starts at the first line at or after the scope start that holds
 * a `{` and ends at the first later line where the running brace depth, counted from the
 * body start, is back to zero or below. Without such a line (or without any `{`) the
 * scope runs to the end of the file. Ruby scopes (`def`/`class`/`module`) end at the first
 * later `end` line with the same indent.
 */
function scopeEndFinder(lines: string[]): (scopeStart: number) => number | null {
  const count = lines.length;
  const lastIndex = count - 1;
  // depthAfter[i]: net `{` minus `}` over lines 0..i.
  const depthAfter = new Int32Array(count);
  // nextOpenLine[i]: first line index >= i that holds a `{`, or -1.
  const nextOpenLine = new Int32Array(count + 1);
  let depth = 0;
  for (let index = 0; index < count; index += 1) {
    const line = lines[index] ?? "";
    for (let offset = 0; offset < line.length; offset += 1) {
      const code = line.charCodeAt(offset);
      if (code === 123) depth += 1;
      else if (code === 125) depth -= 1;
    }
    depthAfter[index] = depth;
  }
  nextOpenLine[count] = -1;
  for (let index = count - 1; index >= 0; index -= 1) {
    nextOpenLine[index] = (lines[index] ?? "").includes("{") ? index : nextOpenLine[index + 1]!;
  }
  const firstDepthAtMost = firstAtMostFinder(depthAfter);
  let rubyEndsByIndent: Map<number, number[]> | undefined;

  return (scopeStart) => {
    const scopeLine = lines[scopeStart] ?? "";
    if (/^\s*(?:def|class|module)\s+/.test(scopeLine)) {
      rubyEndsByIndent ??= rubyEndLinesByIndent(lines);
      const candidates = rubyEndsByIndent.get(countIndent(scopeLine)) ?? [];
      const position = firstGreaterThan(candidates, scopeStart);
      return position < candidates.length ? candidates[position]! : null;
    }
    const bodyStart = nextOpenLine[scopeStart]!;
    if (bodyStart < 0 || bodyStart >= lastIndex) {
      return lastIndex;
    }
    const depthBeforeBody = bodyStart > 0 ? depthAfter[bodyStart - 1]! : 0;
    const closing = firstDepthAtMost(bodyStart + 1, depthBeforeBody);
    return closing >= 0 ? closing : lastIndex;
  };
}

function rubyEndLinesByIndent(lines: string[]): Map<number, number[]> {
  const byIndent = new Map<number, number[]>();
  lines.forEach((line, index) => {
    if (!/^\s*end\b/.test(line)) return;
    const indent = countIndent(line);
    const list = byIndent.get(indent);
    if (list) list.push(index);
    else byIndent.set(indent, [index]);
  });
  return byIndent;
}

/** Position of the first value in ascending `values` that is greater than `target`. */
function firstGreaterThan(values: number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle]! > target) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * Returns a lookup for the first index >= `from` whose value is <= `limit` (or -1), in
 * O(log n) per lookup over a min segment tree.
 */
function firstAtMostFinder(values: Int32Array): (from: number, limit: number) => number {
  let size = 1;
  while (size < values.length) size *= 2;
  const tree = new Int32Array(size * 2).fill(0x7fffffff);
  tree.set(values, size);
  for (let node = size - 1; node >= 1; node -= 1) {
    tree[node] = Math.min(tree[node * 2]!, tree[node * 2 + 1]!);
  }
  const search = (node: number, low: number, high: number, from: number, limit: number): number => {
    if (high < from || tree[node]! > limit) return -1;
    if (low === high) return low;
    const middle = (low + high) >> 1;
    const left = search(node * 2, low, middle, from, limit);
    return left >= 0 ? left : search(node * 2 + 1, middle + 1, high, from, limit);
  };
  return (from, limit) => (from >= values.length ? -1 : search(1, 0, size - 1, from, limit));
}

function isClassScopeLine(line: string): boolean {
  return CLASS_DEF_PATTERNS.some((pattern) => pattern.test(line));
}

function isScopeHeaderSpan(span: string): boolean {
  return SCOPE_ENCLOSING_DEF_PATTERNS.some((pattern) => pattern.test(span));
}

/**
 * Skip method/function header lines that only borrow auth keywords from the
 * identifier. They should not consume the per-scope dedupe slot ahead of the
 * real transformation line inside the body.
 */
function isBareScopeHeaderSpan(span: string, contextSpan: string): boolean {
  if (!isScopeHeaderSpan(span)) {
    return false;
  }
  if (isRouteDeclarationSpan(span, contextSpan) || isRailsFileLevelDeclarationSpan(span)) {
    return false;
  }
  return !hasStructureSignal(span, "def_line", "call_or_arrow");
}

function shouldPreferCandidateFlow(
  candidateSpan: string,
  candidateLine: number,
  existingSpan: string,
  existingLine: number,
  score: number,
  existingScore: number,
): boolean {
  if (score > existingScore) {
    return true;
  }
  if (score < existingScore) {
    return false;
  }

  const candidateHeader = isScopeHeaderSpan(candidateSpan);
  const existingHeader = isScopeHeaderSpan(existingSpan);
  if (candidateHeader && !existingHeader) {
    return true;
  }
  if (!candidateHeader && existingHeader) {
    return false;
  }

  return candidateLine > existingLine;
}

function transformationPriority(span: string, contextSpan: string): number {
  if (hasStructureSignal(span, "crypto_auth") && hasStructureSignal(span, "call_or_assignment")) {
    return 4;
  }
  if (hasStructureSignal(span, "crypto_auth")) {
    return 3;
  }
  if (hasStructureSignal(span, "persistence")) {
    return 2;
  }
  if (isOrmModelSpan(span) || isOrmModelSpan(contextSpan)) {
    return 1;
  }
  return 0;
}

/** A call into the framework API of the file ranks like a session or account call. */
const FRAMEWORK_CALL_RANK = 250;

function transformationScore(span: string, contextSpan: string, frameworkCall = false): number {
  // The pack ranks lines of one scope: an authenticate call above a password hash above a save.
  const rank = Math.max(Number(flowStructure().value(span, "evidence_score") ?? 0), frameworkCall ? FRAMEWORK_CALL_RANK : 0);
  return transformationPriority(span, contextSpan) * 1000 + rank;
}

/** Categories that the words of a data-access call name (a token that it reads or writes). */
function storeCallCategories(span: string): { inheritedDataCategories: string[]; dataCategories?: string[] } | Record<string, never> {
  const found = flowStructure().value(span, "store_call_category");
  return found ? { inheritedDataCategories: [found] } : {};
}

function dedupeKey(
  componentId: string,
  type: DetectedDataFlow["type"],
  filePath: string,
  anchorLine: number,
): string {
  return `${componentId}\t${type}\t${normalizeProjectPath(filePath)}\t${anchorLine}`;
}

/** Lines of a chain to look back through for the start of its statement. */
const CHAIN_LOOK_BACK_LINES = 40;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function continuesChain(line: string): boolean {
  const text = line.trimStart();
  return (text.startsWith(".") && !text.startsWith("..")) || text.startsWith("->") || text.startsWith("?.");
}

/**
 * The line that starts the statement of a chained call. A query written over several lines is one
 * call: the lines that begin with a member access continue the line above them that is indented less.
 */
function chainStart(lines: string[], index: number): number {
  const line = lines[index] ?? "";
  if (!continuesChain(line)) return index;
  const indent = indentOf(line);
  for (let above = index - 1; above >= Math.max(0, index - CHAIN_LOOK_BACK_LINES); above -= 1) {
    const candidate = lines[above] ?? "";
    if (candidate.trim() === "" || isCommentLine(candidate)) continue;
    if (indentOf(candidate) < indent) return continuesChain(candidate) ? chainStart(lines, above) : above;
  }
  return index;
}

/** Moves each call that a chained line makes to the start of its statement, so one query is one flow. */
function collapseChains<T>(calls: Map<number, T>, lines: string[]): void {
  for (const [index, value] of [...calls]) {
    const start = chainStart(lines, index);
    if (start === index) continue;
    calls.delete(index);
    if (!calls.has(start)) calls.set(start, value);
  }
}

export function detectIntraComponentLineage(
  files: FileInfo[],
  components: DetectedComponent[],
  startIndex: number,
  sections?: ServiceSection[],
): { flows: DetectedDataFlow[]; nextIndex: number } {
  const flows: DetectedDataFlow[] = [];
  const bestByKey = new Map<
    string,
    { flow: DetectedDataFlow; score: number }
  >();
  let flowIndex = startIndex;
  const frameworksOf = frameworkLookup(files);
  const types = typeIndexOf(files);
  // Calls into the repository's own data-access classes are data-access calls at the call line.
  const wrapperCalls = buildWrapperCallIndex(files, {
    frameworksOf,
    isTestFile,
    isCommentLine,
  });

  const modelCalls = buildEloquentModelCalls(files, { frameworksOf, isTestFile, isCommentLine });

  // Wrapper call flows, with the data-access methods that they call (key of `bestByKey`).
  const wrapperRegionsByKey = new Map<string, MethodRegion[]>();

  for (const file of files) {
    if (isTestFile(file.path)) {
      continue;
    }

    const lines = file.content.split(/\r?\n/);
    const enclosingScope = enclosingScopeFinder(lines);
    // Lines that call the database through an ORM or query builder. The rules read the whole
    // file, so an import elsewhere in the file can say which library the call belongs to.
    const frameworks = frameworksOf(file.path);
    const queryCalls = flowStructure().linesWith(lines, "orm_query_call", file.language, frameworks);
    // Calls into the APIs of the framework that the file runs under, such as Strapi or Medusa.
    const frameworkCalls = flowStructure().linesWith(lines, "framework_evidence", file.language, frameworks);
    for (const [index, flowType] of frameworkCalls) if (!queryCalls.has(index)) queryCalls.set(index, flowType);
    // Calls that read or write a cache end at the cache and move data in the process, not by a query.
    const cacheCalls = flowStructure().linesWith(lines, "cache_call", file.language, frameworks);
    for (const index of cacheCalls.keys()) if (!queryCalls.has(index)) queryCalls.set(index, "database_query");
    // Messages that the code publishes end at the message broker.
    for (const [index, broker] of flowStructure().linesWith(lines, "queue_call", file.language, frameworks)) {
      queryCalls.set(index, "database_query");
      cacheCalls.set(index, broker ?? "message_queue");
    }
    for (const index of modelCalls(file.path)) if (!queryCalls.has(index)) queryCalls.set(index, "database_query");
    const wrapperCallsHere = wrapperCalls.callsIn(file.path);
    for (const [index, regions] of wrapperCallsHere) {
      if (!queryCalls.has(index)) queryCalls.set(index, "database_query");
      if (regions.length > 0 && regions.every((region) => region.store === "cache")) cacheCalls.set(index, "cache");
    }
    collapseChains(queryCalls, lines);
    collapseChains(cacheCalls, lines);

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const spanLine = lineIndex + 1;
      const span = lines[lineIndex] ?? "";
      if (isCommentLine(span) || isImportOrLiteralLine(span) || isSchemaDeclarationSpan(span)) {
        continue;
      }

      const contextSpan = buildContextSpan(lines, spanLine);
      if (isBareScopeHeaderSpan(span, contextSpan)) {
        continue;
      }
      const scope = enclosingScope(lineIndex);
      const enclosingRouteLine = findEnclosingPersonalDataRouteLine(lines, lineIndex);
      const insidePersonalDataRouteBlock =
        enclosingRouteLine !== undefined && spanLine > enclosingRouteLine;
      const queryCall = !insidePersonalDataRouteBlock && queryCalls.has(lineIndex);
      const isDataAccessCall = queryCall && queryCalls.get(lineIndex) === "database_query";

      let flowSpan = span;
      let flowContextSpan = contextSpan;

      if (insidePersonalDataRouteBlock) {
        flowSpan = lines[enclosingRouteLine - 1] ?? "";
        flowContextSpan = buildContextSpan(lines, enclosingRouteLine);
        if (!hasPersonalDataRouteReference(flowSpan, flowContextSpan)) {
          continue;
        }
        if (!hasStrongTransformationOnSpan(flowSpan)) {
          continue;
        }
      } else {
        if (!queryCall && !hasIntraComponentTransformationEvidence(span, contextSpan)) {
          continue;
        }
        if (!spanAnchorsEvidence(span, contextSpan, queryCall)) {
          continue;
        }

        if (isFileLevelDeclaration(span, contextSpan)) {
          if (isRouteDeclarationSpan(span, contextSpan) && !isRouteDeclarationWithPersonalData(span, contextSpan)) {
            continue;
          }
          const piiScope = isRouteDeclarationSpan(span, contextSpan)
            ? `${span}\n${contextSpan}`
          : isRailsFileLevelDeclarationSpan(span)
            ? `${span}\n${contextSpan}`
            : contextSpan;
          if (
            !hasPersonalDataReference(span, piiScope) &&
            !hasPersonalDataAssociationReference(span, piiScope)
          ) {
            continue;
          }
          if (!hasStrongTransformationOnSpan(span)) {
            continue;
          }
        } else if (!isDataAccessCall && !coOccursInFunctionScope(span, scope.text, queryCall)) {
          // A call that reads or writes a store moves data between two components whether or not
          // a personal-data word is near (owner delegation, 2026-12-14). Any other step needs one.
          continue;
        }
      }

      const fileLevelFlow =
        insidePersonalDataRouteBlock ||
        isFileLevelDeclaration(span, contextSpan);

      const storeKind = queryCall ? cacheCalls.get(lineIndex) : undefined;
      const flowType = storeKind
        ? storeKind === "message_queue" ? "message_queue" : "data_transfer"
        : intraComponentFlowType(flowSpan, flowContextSpan, queryCall ? (queryCalls.get(lineIndex) as DataFlowType | undefined) : undefined);
      let evidenceStartLine = spanLine;
      let evidenceEndLine = spanLine;
      if (insidePersonalDataRouteBlock) {
        evidenceStartLine = enclosingRouteLine;
        evidenceEndLine = Math.max(spanLine, scope.endLine);
      } else if (isDataAccessCall) {
        // One call, one flow: the citation is the line that moves the data (owner delegation,
        // 2026-12-15), not the function around it.
      } else if (!fileLevelFlow && !isClassScopeLine(lines[scope.startLine - 1] ?? "")) {
        evidenceEndLine = Math.max(spanLine, scope.endLine);
      }

      const evidence = {
        filePath: file.path,
        startLine: evidenceStartLine,
        endLine: evidenceEndLine,
      };

      // A data-access flow runs from the component whose code makes the call to the store that the
      // call reaches. Every other intra-component step stays inside the one component that owns it.
      let sourceComponent: DetectedComponent | undefined;
      let targetComponent: DetectedComponent | undefined;
      if (flowType === "database_query" || storeKind) {
        const endpoints = resolveDataAccessEndpoints(components, {
          store: storeKind,
          filePath: file.path,
          line: spanLine,
          scopeStartLine: scope.startLine,
          scopeEndLine: scope.endLine,
          sectionId: sectionIdForFile(sections, file.path),
        });
        sourceComponent = endpoints?.source;
        targetComponent = endpoints?.target;
      } else {
        sourceComponent = resolveComponentForEvidence(components, evidence, {
          flowType,
          span: flowSpan,
          contextSpan: flowContextSpan,
        });
        targetComponent = sourceComponent;
      }
      // Code in the repository runs in the application, never inside a vendor, so a step inside
      // one component cannot be a step inside a third party.
      if (!sourceComponent || !targetComponent || sourceComponent.type === "third_party" || targetComponent.type === "third_party") {
        continue;
      }

      const dedupeAnchorLine = fileLevelFlow || isDataAccessCall
        ? insidePersonalDataRouteBlock
          ? enclosingRouteLine
          : spanLine
        : scope.startLine;
      const key = dedupeKey(`${sourceComponent.id}>${targetComponent.id}`, flowType, file.path, dedupeAnchorLine);
      const categories = withArgumentObjectCategories(
        collectDataCategories(flowSpan, flowContextSpan),
        fileLevelFlow ? "" : argumentObjectText(lines, lineIndex, file.language, types),
      );
      const score = transformationScore(flowSpan, flowContextSpan, !insidePersonalDataRouteBlock && frameworkCalls.has(lineIndex));
      const candidate = {
        id: "",
        sourceComponentId: sourceComponent.id,
        targetComponentId: targetComponent.id,
        type: flowType,
        confidence: INTRA_LINEAGE_CONFIDENCE,
        sourceLocation: {
          filePath: file.path,
          startLine: evidenceStartLine,
          endLine: evidenceEndLine,
          code: flowSpan.trim() || span.trim() || undefined,
        },
        dataCategories: categories,
        ...(isDataAccessCall ? storeCallCategories(flowSpan) : {}),
        targetScope: "local" as const,
        targetScopeConfidence: "high" as const,
        targetScopeReason: (flowType === "database_query" || storeKind) && isDataAccessCall ? DATA_ACCESS_CALL_REASON : "intra-component-lineage",
      };

      const wrapperRegions = !insidePersonalDataRouteBlock ? wrapperCallsHere.get(lineIndex) : undefined;
      const existing = bestByKey.get(key);
      const existingAnchorLine = existing?.flow.sourceLocation?.startLine ?? 0;
      const existingSpan = existing?.flow.sourceLocation?.code ?? "";
      if (
        !existing ||
        shouldPreferCandidateFlow(
          flowSpan,
          spanLine,
          existingSpan,
          existingAnchorLine,
          score,
          existing.score,
        )
      ) {
        bestByKey.set(key, {
          flow: candidate,
          score,
        });
        if (wrapperRegions) wrapperRegionsByKey.set(key, wrapperRegions);
        else wrapperRegionsByKey.delete(key);
      }
    }
  }

  // A call to a data-access method of the repository's own class moves what that method moves:
  // the flow carries the categories of the method's data-access flows too.
  if (wrapperRegionsByKey.size > 0) {
    const categoriesIn = (filePath: string, startLine: number, endLine: number): string[] => {
      const found = new Set<string>();
      for (const [flowKey, { flow }] of bestByKey) {
        if (wrapperRegionsByKey.has(flowKey)) continue;
        const location = flow.sourceLocation;
        if (!location || location.filePath !== filePath || location.startLine < startLine || location.startLine > endLine) continue;
        for (const category of flow.dataCategories ?? []) found.add(category);
      }
      return [...found];
    };
    for (const [flowKey, regions] of wrapperRegionsByKey) {
      const entry = bestByKey.get(flowKey);
      if (!entry) continue;
      const inherited = wrapperCalls.inheritedCategories(regions, categoriesIn);
      if (inherited.length === 0) continue;
      entry.flow.inheritedDataCategories = [...new Set([...(entry.flow.inheritedDataCategories ?? []), ...inherited])].sort((a, b) => a.localeCompare(b));
      const merged = new Set([...(entry.flow.dataCategories ?? []), ...inherited]);
      entry.flow.dataCategories = [...merged].sort((left, right) => left.localeCompare(right));
    }
  }

  for (const entry of [...bestByKey.values()].sort((left, right) =>
    left.flow.sourceLocation!.filePath.localeCompare(right.flow.sourceLocation!.filePath),
  )) {
    flowIndex += 1;
    flows.push({
      ...entry.flow,
      id: `flow_${flowIndex}`,
    });
  }

  return { flows, nextIndex: flowIndex };
}
