import type { PiiSignalRule } from "./pii-signal-rules";
import type { CommentContext } from "./comment-context";
import { loadPiiSignalRules } from "./pii-signal-rules";
import { blankPythonPassStatements } from "./python-pass-statement";
import { blankNonValueText } from "./text-blanking";
import { getFileLanguage, isConfigTemplatePath } from "../ingest/file-system";
import { signalsOf } from "../data-flow/rule-signals";
import { guardsHoldAt } from "../rules/engine";
import type { OccurrenceDeclaration } from "../analyze/occurrence-declaration";
import {
  alternativeNameSides,
  extractLineIdentifierTokens,
  resolveAliasRuleIdsForToken,
} from "./pii-signal-aliases";

export interface PiiSignalEvidence {
  filePath: string;
  startLine: number;
  endLine: number;
  reason: string;
}

export interface PiiSignalHit {
  id: string;
  category: PiiSignalRule["category"];
  labels: string[];
  evidence: PiiSignalEvidence;
  /**
   * Where the match sits: in code, or only in a comment or docstring. Comment
   * matches are kept as context; occurrence and data-item layers use code matches.
   */
  location?: "code" | "comment";
  /** Comments immediately around a code match (KDATAP-b512a8). */
  commentContext?: CommentContext;
  /** Data item group of a code match, e.g. `pd:EmailAddress:customer` (KDATAP-c8a46a). */
  group?: string;
  /**
   * The evidence that named the group: `declaration`, `name` (a qualifier or defined
   * field), `column` (a declared catalog column), `record-key` (a JSON record column key),
   * `receiver-vote`, `table-vote`, `weak-name`, `file-vote`, or `location`.
   */
  groupBasis?: string;
  /** The declared or record column whose evidence holds the group together. */
  groupColumn?: string;
  /** The group is only the receiver variable's name; a typed receiver's class may replace it. */
  receiverNamesEntity?: boolean;
  /**
   * The group comes only from a receiver variable's name (`profile.email` -> profile).
   * Grouping applies it after typed-receiver and table evidence (KDATAP-c8a46a).
   */
  weakGroup?: boolean;
  /** Set during matching: the qualifier is only a receiver variable's name. */
  weakName?: boolean;
  /**
   * The hit is the decision of the stored-field rule pack on a field of a parsed store, not a match of a line rule:
   * the rule that decided and its reason in words for a customer.
   */
  decidedBy?: { ruleId: string; reason: string };
  /**
   * Same-file declaration of the mentioned name, or `unresolved` (KDATAP-8e47c2).
   * Absent when the line has no code occurrence to declare or the file is not analyzed.
   */
  declaration?: OccurrenceDeclaration;
  /**
   * Entity fields the line defines or reads, as `entity.field` (`order.user_email`).
   * `definition` is true where the line declares the field (KDATAP-c8a46a).
   */
  fieldKeys?: Array<{ key: string; definition: boolean }>;
  /** Entity of the class the occurrence is reached through (`usersService.createOne({ email })` -> `user`). */
  receiverEntity?: string;
  /** Same-file declaration lines of variables passed into a key on this line. */
  passedDeclarations?: Array<{ line: number; name: string }>;
  /**
   * Parameter declarations in other (or the same) files that a call argument on this
   * line passes into, as `${signalId}@${filePath}:${line}` (KDATAP-c8a46a).
   */
  callLinks?: string[];
  /** Entity of the one table the enclosing function queries through a query builder. */
  tableEntity?: string;
  /** Lines of other occurrences whose variable is passed into a concept key on this line. */
  passedOccurrenceLines?: number[];
  /**
   * Keys and keyword arguments the line defines, and member writes on it, that name the
   * concept (KDATAP-7a094c): the evidence for which stored column the occurrence names.
   */
  columnHints?: { keys: string[]; writes: Array<{ name: string; receiverClass?: string; receiverName?: string }> };
  /**
   * The catalogued stored column the occurrence names, as `table.column` (KDATAP-7a094c).
   * Two different columns are never one data item.
   */
  column?: string;
  /** The column is the catalog declaration the occurrence's own line is (KDATAP-fb8019). */
  columnDeclared?: boolean;
  /**
   * A comment match whose line declares the field it names (patterns/declaration-comments.rules.yaml):
   * the id of that rule. The match counts toward a data item; it stays a comment for occurrences.
   */
  declaredBy?: string;
  /**
   * The column is a key written into a JSON record column (`Model.field.key`, KDATAP-fb8019):
   * a copy stored as its own data item, joined to nothing but the same record column.
   */
  columnRecord?: boolean;
}

export interface MatchPiiSignalsFileInput {
  filePath: string;
  content: string;
}

export { piiSignalIdentity, rawHitIdentity, occurrenceIdentity, dataItemIdentity } from "../eval-layers/identities";

/** Code matches, and comment matches on a line that declares the field: what a data item rolls up. */
export function countsTowardDataItem(hit: PiiSignalHit): boolean {
  return hit.location !== "comment" || hit.declaredBy !== undefined;
}

function ruleById(rules: PiiSignalRule[]): Map<string, PiiSignalRule> {
  return new Map(rules.map((rule) => [rule.id, rule]));
}

function isJavaFieldDeclarationLine(line: string): boolean {
  // Single `\s` around the type: the type class takes whitespace too, and `\s+` there
  // backtracked O(n^3) on `private` followed by a long run of spaces. Same matches.
  return /\b(?:private|protected)\s[\w<>,\s\[\]]+\s\w+\s*;/.test(line);
}

/**
 * Gold often anchors on the leading @Column line while token matching fires on the
 * field declaration a few lines below; span evidence through the annotation block.
 */
export function javaAnnotationBlockStartLine(
  lines: readonly string[],
  fieldLineIndex: number,
): number {
  let start = fieldLineIndex;
  for (let index = fieldLineIndex - 1; index >= 0 && index >= fieldLineIndex - 12; index -= 1) {
    const trimmed = (lines[index] ?? "").trim();
    if (!trimmed) {
      continue;
    }
    if (/^@\w+/.test(trimmed)) {
      start = index;
      continue;
    }
    break;
  }
  return start;
}

function expandJavaAnnotatedFieldEvidence(
  lines: readonly string[],
  hit: PiiSignalHit,
): PiiSignalHit {
  const hitPath = hit.evidence.filePath.toLowerCase();
  if (!hitPath.endsWith(".java") && !hitPath.endsWith(".kt")) {
    return hit;
  }
  const fieldLineIndex = hit.evidence.startLine - 1;
  const line = lines[fieldLineIndex] ?? "";
  if (!isJavaFieldDeclarationLine(line)) {
    return hit;
  }
  const annotationStart = javaAnnotationBlockStartLine(lines, fieldLineIndex);
  if (annotationStart >= fieldLineIndex) {
    return hit;
  }
  return {
    ...hit,
    evidence: {
      ...hit.evidence,
      startLine: annotationStart + 1,
      endLine: hit.evidence.endLine,
      reason: `${hit.evidence.reason};java-annotation-span`,
    },
  };
}

function matchAliasHitsOnLine(
  line: string,
  lineIndex: number,
  filePath: string,
  rulesById: Map<string, PiiSignalRule>,
  matchedRuleIds: Set<string>,
): PiiSignalHit[] {
  const hits: PiiSignalHit[] = [];
  const lineMatched = new Set<string>(matchedRuleIds);

  for (const { token, startIndex } of extractLineIdentifierTokens(line)) {
    const ruleIds = resolveAliasRuleIdsForToken(token, line, startIndex, filePath);
    for (const side of alternativeNameSides(token)) {
      for (const rule of rulesById.values()) {
        if (rule.patterns.some((pattern) => pattern.test(side))) {
          ruleIds.push(rule.id);
        }
      }
    }
    for (const ruleId of ruleIds) {
      if (lineMatched.has(ruleId)) {
        continue;
      }
      const rule = rulesById.get(ruleId);
      if (!rule) {
        continue;
      }
      lineMatched.add(ruleId);
      hits.push({
        id: rule.id,
        category: rule.category,
        labels: [rule.id],
        evidence: {
          filePath,
          startLine: lineIndex + 1,
          endLine: lineIndex + 1,
          reason: `matched pii:${rule.id} alias:${token}`,
        },
      });
    }
  }

  return hits;
}

/**
 * A whole import statement (`const mail = require('../mail');`, `import { isEmail } from
 * 'validator';`, `from email.mime.text import MIMEText`, `require 'mail'`): its names are
 * modules and bindings, not values.
 *
 * Whitespace runs never sit next to another run that also takes whitespace (`\s[^=]+`,
 * `(?:\s*;)?`, `import\s(?:...)`): `from a import` followed by a long run of spaces
 * backtracked O(n^3). Same matches as before.
 */
export const IMPORT_LINE =
  /^\s*(?:(?:const|let|var)\s[^=]+=\s*require\(\s*(['"`])[^'"`]*\1\s*\)(?:\(\s*(['"`])[^'"`]*\2\s*\))?(?:\.\w+)*(?:\s*;)?|import\b[^'"`]*\bfrom\s*(['"`])[^'"`]*\3(?:\s*;)?|import\s*(['"`])[^'"`]*\4(?:\s*;)?|from\s+[\w.]+\s+import\s(?:[\w\s,()*]*[\w,()*]|\s)|import\s+[\w.]+(?:\s+as\s+\w+)?|require(?:_relative)?\s+(['"])[^'"]*\5)\s*$/;

/**
 * The rules, in order, with a pattern that matches the line or a match that starts on it and ends on the
 * next. Guards are not read here, so the answer depends on the text alone.
 */
function rulesMatchingLine(line: string, withNext: string | undefined, rules: PiiSignalRule[]): readonly PiiSignalRule[] {
  if (withNext !== undefined) {
    return rules.filter((rule) =>
      rule.patterns.some((pattern) => pattern.test(line) || (pattern.exec(withNext)?.index ?? Infinity) < line.length),
    );
  }
  // About half of the lines of a repository are repeats (blank lines, closing brackets, imports).
  let cache = lineMatches.get(rules);
  if (!cache) lineMatches.set(rules, (cache = new Map()));
  let found = cache.get(line);
  if (!found) {
    found = rules.filter((rule) => rule.patterns.some((pattern) => pattern.test(line)));
    if (line.length <= CACHED_LINE_CHARS) {
      if (cache.size >= CACHED_LINES) cache.clear();
      cache.set(line, found);
    }
  }
  return found;
}

const lineMatches = new WeakMap<PiiSignalRule[], Map<string, readonly PiiSignalRule[]>>();
/** Limits on what the cache keeps, so that a large repository does not fill the memory. */
const CACHED_LINES = 50_000;
const CACHED_LINE_CHARS = 200;

export function matchPiiSignalsInFile(
  input: MatchPiiSignalsFileInput,
  rules: PiiSignalRule[] = loadPiiSignalRules(),
): PiiSignalHit[] {
  // A lock file is generated from the manifest and holds no value of the application
  // (patterns/source-paths.rules.yaml, dependency-lock-file).
  if (signalsOf("source-paths").has(input.filePath, "dependency_lock_file")) return [];
  const lines = input.content.split(/\r?\n/);
  const hits: PiiSignalHit[] = [];
  const rulesById = ruleById(rules);
  // A rule can need context (a secret column counts only beside a two-factor word): its `requires`.
  const fileHasCache = new Map<RegExp, boolean>();

  // `email?` is a predicate only in Ruby; in TypeScript it is an optional field (`email?: string`).
  // A YAML config template (`database.yml.example`) has its own language for the blanking rules: its comments and blanks are not data.
  const language = input.filePath.endsWith(".rb")
    ? "ruby"
    : isConfigTemplatePath(input.filePath)
      ? "yaml-template"
      : getFileLanguage(input.filePath) === "yaml"
        ? "yaml"
        : undefined;
  // A translation key names a message, not a value: it is blanked before matching.
  // The blanked text is in patterns/pii-text-blanking.rules.yaml.
  const blankLine = (raw: string): string =>
    blankNonValueText(blankPythonPassStatements(IMPORT_LINE.test(raw) ? "" : raw), language);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = blankLine(lines[lineIndex] ?? "");
    // A field declared over two lines (a YAML schema key, then its type on the next line) is also read
    // with the next line; only a match that starts on this line counts.
    const withNext =
      line.trimEnd().endsWith(":") && lineIndex + 1 < lines.length
        ? `${line}\n${blankLine(lines[lineIndex + 1] ?? "")}`
        : undefined;
    const regexMatchedRuleIds = new Set<string>();

    for (const rule of rulesMatchingLine(line, withNext, rules)) {
      if (rule.guards && !guardsHoldAt(rule.guards, lines, lineIndex, fileHasCache)) continue;
      regexMatchedRuleIds.add(rule.id);
      hits.push({
        id: rule.id,
        category: rule.category,
        labels: [rule.id],
        evidence: {
          filePath: input.filePath,
          startLine: lineIndex + 1,
          endLine: lineIndex + 1,
          reason: `matched pii:${rule.id} signal`,
        },
      });
    }

    hits.push(
      ...matchAliasHitsOnLine(
        line,
        lineIndex,
        input.filePath,
        rulesById,
        regexMatchedRuleIds,
      ),
    );
  }

  return hits.map((hit) => expandJavaAnnotatedFieldEvidence(lines, hit));
}

export function matchPiiSignalsInFiles(
  files: MatchPiiSignalsFileInput[],
  rules: PiiSignalRule[] = loadPiiSignalRules(),
): PiiSignalHit[] {
  return files.flatMap((file) => matchPiiSignalsInFile(file, rules));
}
