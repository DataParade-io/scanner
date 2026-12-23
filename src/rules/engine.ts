/**
 * The rule engine. Loads every rule pack in patterns/, validates it, expands fragments,
 * compiles each regex once, and applies rules to source lines.
 *
 * The YAML says what a rule looks for and what it asserts. The engine says how rules are
 * applied. Call sites ask a pack for matches and read typed outcomes:
 *
 *   const pack = getRuleEngine().pack("flow-controls", "flow_control");
 *   for (const m of pack.matchLines({ path, lines }, { indexes })) m.outcome.control;
 *
 * A pack that does not load is a startup error. The error lists every problem with the
 * file and the rule id.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";
import type { z } from "zod";

import { recordRuleMatch } from "./trace";
import { RULE_KIND_NAMES, ruleKinds, type KindOutcome, type KindSettings, type RuleKind } from "./kinds";
import {
  ANY_LANGUAGE,
  RULES_SCHEMA_ID,
  packSchema,
  ruleSchema,
  type NegativeFixture,
  type PositiveFixture,
  type RuleRequires,
} from "./schema";

/**
 * The rule that compiled each regex of a rule's `match.any` (DATAP-1009). A caller that holds a
 * compiled regex from a rule can name the rule behind a match without keeping a rule object.
 */
const regexRuleIds = new WeakMap<RegExp, string>();

/** The id of the rule whose pattern compiled to this regex, or undefined for a regex no rule owns. */
export function ruleIdOfRegex(regex: RegExp | undefined): string | undefined {
  return regex ? regexRuleIds.get(regex) : undefined;
}

export interface RuleProblem {
  file: string;
  ruleId?: string;
  message: string;
}

export class RulePackError extends Error {
  constructor(readonly problems: RuleProblem[]) {
    super(
      `Rule packs are not valid (${problems.length} problem${problems.length === 1 ? "" : "s"}):\n` +
        problems.map((p) => `  ${p.file}${p.ruleId ? ` [${p.ruleId}]` : ""}: ${p.message}`).join("\n"),
    );
    this.name = "RulePackError";
  }
}

export interface EvidenceSpan {
  filePath: string;
  /** 1-based. */
  startLine: number;
  /** 1-based, inclusive. Equals startLine for line evidence. */
  endLine: number;
}

export interface RuleMatch<O> {
  ruleId: string;
  pack: string;
  outcome: O;
  reason: string;
  evidence: EvidenceSpan;
}

export interface Rule<O> {
  id: string;
  pack: string;
  languages: readonly string[];
  frameworks: readonly string[];
  scope: "line" | "span";
  evidence: "line" | "span";
  outcome: O;
  reason: string;
  /** Regex sources after fragment expansion. */
  sources: readonly string[];
  flags: string;
  fixtures: { positive: readonly PositiveFixture[]; negative: readonly NegativeFixture[] };
  /** Higher comes first in every result. Equal priorities keep YAML order. */
  priority: number;
  /** Compiled once at load. */
  readonly regexes: readonly RegExp[];
  /** Compiled context guards, or undefined when the rule has none. */
  readonly guards?: CompiledGuards;
  /** The outcome as written. Differs from `outcome` only when a value uses capture templates. */
  readonly template?: Record<string, unknown>;
}

export interface NearGuard {
  any: readonly RegExp[];
  before: number;
  after: number;
  excludeSelf: boolean;
}

export interface CompiledGuards {
  fileHas?: readonly RegExp[];
  /** A path that satisfies `fileHas` (alone: a path the file must have). */
  pathHas?: readonly RegExp[];
  fileLacks?: readonly RegExp[];
  near?: NearGuard;
  notNear?: NearGuard;
  inside?: { start: RegExp; end?: RegExp; maxLines: number };
}

/** A match of one rule on a string (no file around it). */
export interface TextMatch<O> {
  rule: Rule<O>;
  /** The outcome, with capture templates filled in. */
  outcome: O;
  reason: string;
  /** 0-based offset of the match in the text. */
  index: number;
  /** 1-based line of the match in the text. */
  line: number;
  /** Length of the matched text, so a caller can read `text.slice(index, index + length)`. */
  length: number;
}

export interface SourceFile {
  path: string;
  lines: readonly string[];
}

export interface MatchOptions<O> {
  /** Only rules for this language (or `any`). Omit to skip the language check. */
  language?: string;
  /** Only rules that name one of these frameworks, or name none. Omit to skip the check. */
  frameworks?: readonly string[];
  /** Only rules for which this returns true. */
  filter?: (rule: Rule<O>) => boolean;
}

export interface LineOptions<O> extends MatchOptions<O> {
  /** 0-based line indexes to read, in the order given. Default: every line. */
  indexes?: Iterable<number>;
  /** Lines for which this returns true are not read. */
  skipLine?: (index: number) => boolean;
}

export class LoadedPack<K extends RuleKind = RuleKind> {
  constructor(
    readonly id: string,
    readonly kind: K,
    readonly version: number,
    readonly description: string,
    readonly file: string,
    readonly settings: KindSettings<K>,
    readonly fragments: Readonly<Record<string, string>>,
    readonly rules: ReadonlyArray<Rule<KindOutcome<K>>>,
  ) {}

  rule(id: string): Rule<KindOutcome<K>> | undefined {
    return this.rules.find((r) => r.id === id);
  }

  /** Rules that apply to the language and frameworks, and pass the filter. */
  applicable(opts: MatchOptions<KindOutcome<K>> = {}): Array<Rule<KindOutcome<K>>> {
    return this.rules.filter((rule) => ruleApplies(rule, opts) && (opts.filter ? opts.filter(rule) : true));
  }

  /**
   * Rules grouped by the value of one outcome field, in priority order. Use it to ask "does a
   * rule of this signal match" without testing the other rules. Built on first use.
   */
  byOutcome(field: string): ReadonlyMap<string, ReadonlyArray<Rule<KindOutcome<K>>>> {
    let index = this.outcomeIndexes.get(field);
    if (!index) {
      const built = new Map<string, Array<Rule<KindOutcome<K>>>>();
      for (const rule of this.rules) {
        const key = (rule.outcome as Record<string, unknown>)[field];
        if (typeof key !== "string") continue;
        const list = built.get(key);
        if (list) list.push(rule);
        else built.set(key, [rule]);
      }
      index = built;
      this.outcomeIndexes.set(field, index as ReadonlyMap<string, ReadonlyArray<Rule<unknown>>>);
    }
    return index as ReadonlyMap<string, ReadonlyArray<Rule<KindOutcome<K>>>>;
  }

  private readonly outcomeIndexes = new Map<string, ReadonlyMap<string, ReadonlyArray<Rule<unknown>>>>();

  /** The first of `rules` (in the order given) that matches the string, language and frameworks permitting. */
  firstStringIn(
    rules: ReadonlyArray<Rule<KindOutcome<K>>>,
    text: string,
    opts: Pick<MatchOptions<KindOutcome<K>>, "language" | "frameworks"> = {},
  ): TextMatch<KindOutcome<K>> | undefined {
    const ctx = stringContext(text);
    for (const rule of rules) {
      if (rule.scope !== "line" || !ruleApplies(rule, opts)) continue;
      const hit = matchRuleOnText(rule, text, ctx);
      if (hit) {
        recordRuleMatch(rule.id, rule.outcome);
        return { rule, outcome: hit.outcome, reason: rule.reason, index: hit.index, line: lineOf(text, hit.index), length: hit.length };
      }
    }
    return undefined;
  }

  /**
   * Line-scope rules against one string, such as a URL, in priority order. The regexes run on
   * the whole string, so `^` anchors the start of the string unless the rule has the `m` flag.
   * Guards read the lines of the string.
   */
  matchString(text: string, opts: MatchOptions<KindOutcome<K>> = {}): Array<TextMatch<KindOutcome<K>>> {
    const out: Array<TextMatch<KindOutcome<K>>> = [];
    const ctx = stringContext(text);
    for (const rule of this.applicable(opts)) {
      if (rule.scope !== "line") continue;
      const hit = matchRuleOnText(rule, text, ctx);
      if (hit) {
        recordRuleMatch(rule.id, rule.outcome);
        out.push({ rule, outcome: hit.outcome, reason: rule.reason, index: hit.index, line: lineOf(text, hit.index), length: hit.length });
      }
    }
    return out;
  }

  /** The rule with the highest priority that matches the string, if any. */
  firstString(text: string, opts: MatchOptions<KindOutcome<K>> = {}): TextMatch<KindOutcome<K>> | undefined {
    const ctx = stringContext(text);
    for (const rule of this.applicable(opts)) {
      if (rule.scope !== "line") continue;
      const hit = matchRuleOnText(rule, text, ctx);
      if (hit) {
        recordRuleMatch(rule.id, rule.outcome);
        return { rule, outcome: hit.outcome, reason: rule.reason, index: hit.index, line: lineOf(text, hit.index), length: hit.length };
      }
    }
    return undefined;
  }

  /** Whether any line-scope rule that passes `opts` matches the string. */
  testString(text: string, opts: MatchOptions<KindOutcome<K>> = {}): boolean {
    return this.firstString(text, opts) !== undefined;
  }

  /** Line-scope rules against one string, such as a URL. Rules come back in priority order. */
  matchText(text: string, opts: MatchOptions<KindOutcome<K>> = {}): Array<Rule<KindOutcome<K>>> {
    return this.matchString(text, opts).map((m) => m.rule);
  }

  /**
   * Line-scope rules against the lines of a file. Matches come back line by line, and within
   * a line in priority order. A rule matches a line at most once.
   */
  matchLines(file: SourceFile, opts: LineOptions<KindOutcome<K>> = {}): Array<RuleMatch<KindOutcome<K>>> {
    const rules = this.applicable(opts).filter((r) => r.scope === "line");
    const out: Array<RuleMatch<KindOutcome<K>>> = [];
    if (rules.length === 0) return out;
    const ctx: GuardContext = { lines: file.lines, fileHas: new Map(), filePath: file.path };
    const indexes = opts.indexes ?? file.lines.keys();
    for (const i of indexes) {
      const line = file.lines[i];
      if (line === undefined || opts.skipLine?.(i)) continue;
      for (const rule of rules) {
        const hit = matchRuleOnLine(rule, line, i, ctx);
        if (hit) {
          recordRuleMatch(rule.id, rule.outcome);
          out.push(toMatch(rule, hit.outcome, { filePath: file.path, startLine: i + 1, endLine: i + 1 }));
        }
      }
    }
    return out;
  }

  /**
   * Span-scope rules against the joined lines `startIndex..endIndex` (0-based, inclusive). A
   * regex can cross lines. The evidence starts on the line where the match starts.
   */
  matchSpan(
    file: SourceFile,
    span: { startIndex: number; endIndex: number },
    opts: MatchOptions<KindOutcome<K>> = {},
  ): Array<RuleMatch<KindOutcome<K>>> {
    const text = file.lines.slice(span.startIndex, span.endIndex + 1).join("\n");
    return this.matchContent({ path: file.path, content: text, lines: file.lines, firstLineIndex: span.startIndex }, opts);
  }

  /**
   * Span-scope rules against the text of a whole file. Use it when the file is held as one
   * string, so it is not split into lines. Guards split the text into lines once, and only
   * when a rule has one.
   */
  matchContent(
    file: { path: string; content: string; lines?: readonly string[]; firstLineIndex?: number },
    opts: MatchOptions<KindOutcome<K>> = {},
  ): Array<RuleMatch<KindOutcome<K>>> {
    const rules = this.applicable(opts).filter((r) => r.scope === "span");
    const out: Array<RuleMatch<KindOutcome<K>>> = [];
    if (rules.length === 0) return out;
    const base = file.firstLineIndex ?? 0;
    const ctx = contentContext(file.content);
    for (const rule of rules) {
      const hit = matchRuleOnText(rule, file.content, ctx);
      if (!hit) continue;
      recordRuleMatch(rule.id, rule.outcome);
      const startLine = base + 1 + countNewlines(file.content, hit.index);
      const endLine = base + 1 + countNewlines(file.content, hit.index + hit.length);
      out.push(toMatch(rule, hit.outcome, { filePath: file.path, startLine, endLine: rule.evidence === "span" ? endLine : startLine }));
    }
    return out;
  }

  /**
   * Every match of every span-scope rule on a text, with captures filled into the outcome.
   * Use it to read all the declarations or calls of one shape in a file (`matchContent` gives
   * only the first match of a rule). Matches come back rule by rule in priority order, and
   * within a rule by position. A rule with several regexes gives the matches of each regex,
   * regex by regex. Guards read the lines of the text.
   */
  matchAll(text: string, opts: MatchOptions<KindOutcome<K>> = {}): Array<ContentHit<KindOutcome<K>>> {
    const out: Array<ContentHit<KindOutcome<K>>> = [];
    const rules = this.applicable(opts).filter((r) => r.scope === "span");
    if (rules.length === 0) return out;
    const ctx = contentContext(text);
    for (const rule of rules) {
      const hits: Array<ContentHit<KindOutcome<K>>> = [];
      for (const re of rule.regexes) {
        const global = globalRegex(re);
        global.lastIndex = 0;
        for (const m of text.matchAll(global)) {
          if (rule.guards && !guardsHold(rule.guards, ctx, countNewlines(text, m.index))) continue;
          recordRuleMatch(rule.id, rule.outcome);
          hits.push({ rule, outcome: resolveOutcome(rule, m), reason: rule.reason, index: m.index, length: m[0].length });
        }
      }
      if (rule.regexes.length > 1) hits.sort((a, b) => a.index - b.index);
      out.push(...hits);
    }
    return out;
  }

  /**
   * Rewrites a text: every match of every span-scope rule is replaced by `replacement(outcome)`,
   * rule by rule in priority order, so a later rule reads the text that the earlier rules left.
   * The outcome has its captures filled in, so a replacement can use `$1`.
   */
  replaceAll(text: string, replacement: (outcome: KindOutcome<K>) => string, opts: MatchOptions<KindOutcome<K>> = {}): string {
    let current = text;
    for (const rule of this.applicable(opts)) {
      if (rule.scope !== "span") continue;
      for (const re of rule.regexes) {
        const global = globalRegex(re);
        global.lastIndex = 0;
        let m = global.exec(current);
        if (!m) continue;
        const ctx = rule.guards ? contentContext(current) : undefined;
        let result = "";
        let copied = 0;
        while (m) {
          if (m[0].length === 0) global.lastIndex += 1;
          if (!ctx || guardsHold(rule.guards!, ctx, countNewlines(current, m.index))) {
            result += current.slice(copied, m.index) + replacement(resolveOutcome(rule, m) as KindOutcome<K>);
            copied = m.index + m[0].length;
          }
          m = global.exec(current);
        }
        global.lastIndex = 0;
        current = result + current.slice(copied);
      }
    }
    return current;
  }
}

/** One match of a rule on a text (`matchAll`). */
export interface ContentHit<O> {
  rule: Rule<O>;
  /** The outcome, with capture templates filled in. */
  outcome: O;
  reason: string;
  /** 0-based offset of the match in the text. */
  index: number;
  /** Length of the matched text. */
  length: number;
}

const globalRegexes = new WeakMap<RegExp, RegExp>();

/** The global form of a compiled rule regex. Built once. Reset `lastIndex` before an `exec` loop. */
function globalRegex(re: RegExp): RegExp {
  let global = globalRegexes.get(re);
  if (!global) {
    global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    globalRegexes.set(re, global);
  }
  return global;
}

// ---------------------------------------------------------------------------------------
// Matching one rule
// ---------------------------------------------------------------------------------------

interface GuardContext {
  /** Lines the guards read. Built on first use when the context starts from a string. */
  lines: readonly string[] | (() => readonly string[]);
  fileHas: Map<RegExp, boolean>;
  filePath?: string;
}

/** Whether the guards of a rule hold at 0-based line `index` of a file (a caller that reads lines itself). */
export function guardsHoldAt(
  guards: CompiledGuards,
  lines: readonly string[],
  index: number,
  fileHasCache: Map<RegExp, boolean>,
  filePath?: string,
): boolean {
  return guardsHold(guards, { lines, fileHas: fileHasCache, filePath }, index);
}

function linesOf(ctx: GuardContext): readonly string[] {
  if (typeof ctx.lines === "function") {
    const lines = ctx.lines();
    ctx.lines = lines;
    return lines;
  }
  return ctx.lines;
}

function stringContext(text: string): GuardContext {
  return { lines: () => text.split("\n"), fileHas: new Map() };
}

function contentContext(text: string): GuardContext {
  return stringContext(text);
}

function lineOf(text: string, offset: number): number {
  return countNewlines(text, offset) + 1;
}

/** The first regex of the rule that matches `line`, with guards applied at line `index`. */
function matchRuleOnLine(
  rule: Rule<unknown>,
  line: string,
  index: number,
  ctx: GuardContext,
): { outcome: never } | undefined {
  for (const re of rule.regexes) {
    const m = re.exec(line);
    if (!m) continue;
    if (rule.guards && !guardsHold(rule.guards, ctx, index)) return undefined;
    return { outcome: resolveOutcome(rule, m) as never };
  }
  return undefined;
}

/** The first regex of the rule that matches `text`, with guards applied at the matched line. */
function matchRuleOnText<O>(
  rule: Rule<O>,
  text: string,
  ctx: GuardContext,
): { outcome: O; index: number; length: number } | undefined {
  for (const re of rule.regexes) {
    const m = re.exec(text);
    if (!m) continue;
    if (rule.guards && !guardsHold(rule.guards, ctx, countNewlines(text, m.index))) return undefined;
    return { outcome: resolveOutcome(rule, m) as O, index: m.index, length: m[0].length };
  }
  return undefined;
}

/** Whether a regex of the guard matches a line in its window around `index`. */
function nearMatches(near: NearGuard, lines: readonly string[], index: number): boolean {
  const from = Math.max(0, index - near.before);
  const to = Math.min(lines.length - 1, index + near.after);
  for (let i = from; i <= to; i += 1) {
    if (near.excludeSelf && i === index) continue;
    if (near.any.some((re) => re.test(lines[i] ?? ""))) return true;
  }
  return false;
}

function guardsHold(g: CompiledGuards, ctx: GuardContext, index: number): boolean {
  const lines = linesOf(ctx);
  const has = (re: RegExp): boolean => {
    let known = ctx.fileHas.get(re);
    if (known === undefined) {
      known = lines.some((l) => re.test(l));
      ctx.fileHas.set(re, known);
    }
    return known;
  };
  const pathOk = g.pathHas !== undefined && ctx.filePath !== undefined && g.pathHas.some((re) => re.test(ctx.filePath as string));
  if (g.fileHas && !pathOk && !g.fileHas.some(has)) return false;
  if (!g.fileHas && g.pathHas && !pathOk) return false;
  if (g.fileLacks && g.fileLacks.some(has)) return false;
  if (g.near && !nearMatches(g.near, lines, index)) return false;
  if (g.notNear && nearMatches(g.notNear, lines, index)) return false;
  if (g.inside) {
    const floor = Math.max(0, index - g.inside.maxLines);
    let start = -1;
    for (let i = index; i >= floor; i -= 1) {
      if (g.inside.start.test(lines[i] ?? "")) {
        start = i;
        break;
      }
    }
    if (start < 0) return false;
    if (g.inside.end) {
      for (let i = start + 1; i < index; i += 1) if (g.inside.end.test(lines[i] ?? "")) return false;
    }
  }
  return true;
}

const TEMPLATE_REF = /\$(\$|\d+|\{([A-Za-z_]\w*)\})/g;

/** True when a string uses `$1`, `${name}` or `$$`. */
function hasTemplate(value: string): boolean {
  const found = new RegExp(TEMPLATE_REF.source).test(value);
  return found;
}

function fillTemplate(value: string, m: RegExpExecArray): string {
  return value.replace(TEMPLATE_REF, (_, ref: string, name: string | undefined) => {
    if (ref === "$") return "$";
    if (name !== undefined) return m.groups?.[name] ?? "";
    return m[Number(ref)] ?? "";
  });
}

function resolveOutcome<O>(rule: Rule<O>, m: RegExpExecArray): O {
  if (!rule.template) return rule.outcome;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rule.template)) {
    out[key] = typeof value === "string" ? fillTemplate(value, m) : value;
  }
  return out as O;
}

/** Group count and group names of a regex source, by matching it against the empty alternative. */
function groupInfo(source: string, flags: string): { count: number; names: string[] } {
  const probe = new RegExp(`${source}|`, flags).exec("")!;
  return { count: probe.length - 1, names: Object.keys(probe.groups ?? {}) };
}

function ruleApplies(rule: Rule<unknown>, opts: { language?: string; frameworks?: readonly string[] }): boolean {
  if (opts.language !== undefined && !rule.languages.includes(ANY_LANGUAGE) && !rule.languages.includes(opts.language)) return false;
  if (opts.frameworks !== undefined && rule.frameworks.length > 0 && !rule.frameworks.some((f) => opts.frameworks!.includes(f))) return false;
  return true;
}

function countNewlines(text: string, upTo: number): number {
  let n = 0;
  for (let i = 0; i < upTo; i += 1) if (text.charCodeAt(i) === 10) n += 1;
  return n;
}

function toMatch<O>(rule: Rule<O>, outcome: O, evidence: EvidenceSpan): RuleMatch<O> {
  return {
    ruleId: rule.id,
    pack: rule.pack,
    outcome,
    reason: rule.reason,
    evidence: rule.evidence === "line" ? { ...evidence, endLine: evidence.startLine } : evidence,
  };
}

export class RuleEngine {
  constructor(
    readonly dir: string,
    readonly packs: ReadonlyArray<LoadedPack>,
    /** Files in the directory that are not in the rules/v1 format yet. */
    readonly legacyFiles: readonly string[],
  ) {}

  /** The pack with this id. Pass the kind to get typed settings and outcomes. */
  pack<K extends RuleKind>(id: string, kind: K): LoadedPack<K> {
    const pack = this.packs.find((p) => p.id === id);
    if (!pack) throw new Error(`Rule pack "${id}" is not loaded from ${this.dir}`);
    if (pack.kind !== kind) throw new Error(`Rule pack "${id}" has kind ${pack.kind}, not ${kind}`);
    return pack as unknown as LoadedPack<K>;
  }

  rule(id: string): Rule<unknown> | undefined {
    return this.ruleIndex().get(id)?.rule;
  }

  /** The rule with this id and the pack that holds it (DATAP-1009). Built on first use. */
  ruleWithPack(id: string): { rule: Rule<unknown>; pack: LoadedPack } | undefined {
    return this.ruleIndex().get(id);
  }

  private index: Map<string, { rule: Rule<unknown>; pack: LoadedPack }> | undefined;

  private ruleIndex(): Map<string, { rule: Rule<unknown>; pack: LoadedPack }> {
    if (!this.index) {
      this.index = new Map();
      for (const pack of this.packs) {
        for (const rule of pack.rules) this.index.set(rule.id, { rule: rule as Rule<unknown>, pack });
      }
    }
    return this.index;
  }
}

// ---------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------

/** Where patterns/ is, from source (src/rules) or from the build (dist/src/rules). */
export function patternsDir(): string {
  const parts = __dirname.split(path.sep);
  const distIndex = parts.lastIndexOf("dist");
  const root = distIndex !== -1 ? parts.slice(0, distIndex).join(path.sep) : path.resolve(__dirname, "..", "..");
  return path.join(root, "patterns");
}

function issues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.length ? i.path.join(".") + ": " : ""}${i.message}`);
}

const FRAGMENT_REF = /(?<!\\)\{([a-z_][a-z0-9_]*)(?:\(((?:[^(){}]|\{[a-z_][a-z0-9_]*\})*)\))?\}/g;

/** Where a fragment written {name(words)} puts its words. */
const FRAGMENT_ARGUMENT = "@@";

function escapeWord(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Replaces {name} with the fragment's source, fragments in fragments included. {name(a|b)} puts
 * `(?:a|b)` in every `@@` of the fragment, so one set of shapes serves several words. The words may
 * hold fragments of their own ({name({role_words}[_-]?name)}) but no parentheses and no braces otherwise.
 */
export function expandFragments(source: string, fragments: Readonly<Record<string, string>>, stack: string[] = []): string {
  return source.replace(FRAGMENT_REF, (_, name: string, argument: string | undefined) => {
    const raw = fragments[name];
    const words = argument === undefined ? undefined : expandFragments(argument, fragments, stack);
    const body = raw !== undefined && words !== undefined ? raw.split(FRAGMENT_ARGUMENT).join(`(?:${words})`) : raw;
    if (body === undefined) throw new Error(`unknown fragment {${name}} (write \\{ for a literal brace)`);
    if (stack.includes(name)) throw new Error(`fragment {${name}} refers to itself (${[...stack, name].join(" -> ")})`);
    return expandFragments(body, fragments, [...stack, name]);
  });
}

function compileGuards(
  requires: RuleRequires | undefined,
  compile: (pattern: string, where: string) => RegExp | undefined,
): CompiledGuards | undefined {
  if (!requires) return undefined;
  const all = (patterns: string[] | undefined, where: string): RegExp[] | undefined =>
    patterns?.map((p) => compile(p, where)).filter((r): r is RegExp => r !== undefined);
  const guards: CompiledGuards = {};
  const fileHas = all(requires.file_has, "requires.file_has");
  if (fileHas) guards.fileHas = fileHas;
  const pathHas = all(requires.path_has, "requires.path_has");
  if (pathHas) guards.pathHas = pathHas;
  const fileLacks = all(requires.file_lacks, "requires.file_lacks");
  if (fileLacks) guards.fileLacks = fileLacks;
  const near = (n: NonNullable<RuleRequires["near"]>, where: string): NearGuard => ({
    any: all(n.any, where)!,
    before: n.lines_before ?? n.lines ?? 0,
    after: n.lines_after ?? n.lines ?? 0,
    excludeSelf: n.exclude_self,
  });
  if (requires.near) guards.near = near(requires.near, "requires.near");
  if (requires.not_near) guards.notNear = near(requires.not_near, "requires.not_near");
  if (requires.inside) {
    const start = compile(requires.inside.start, "requires.inside.start");
    const end = requires.inside.end ? compile(requires.inside.end, "requires.inside.end") : undefined;
    if (start) guards.inside = { start, ...(end ? { end } : {}), maxLines: requires.inside.max_lines };
  }
  return guards;
}

/** Loads every rule pack in `dir`. Throws RulePackError listing all problems. */
export function loadRuleEngine(dir: string = patternsDir()): RuleEngine {
  const problems: RuleProblem[] = [];
  const packs: LoadedPack[] = [];
  const legacy: string[] = [];
  const seenRuleIds = new Map<string, string>();
  const seenPackIds = new Map<string, string>();

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".rules.yaml"))
    .sort();

  for (const file of files) {
    let doc: unknown;
    try {
      doc = YAML.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    } catch (e) {
      problems.push({ file, message: `YAML does not parse: ${(e as Error).message}` });
      continue;
    }
    if (typeof doc !== "object" || doc === null || (doc as { schema?: unknown }).schema !== RULES_SCHEMA_ID) {
      legacy.push(file);
      continue;
    }

    const head = packSchema.safeParse(doc);
    if (!head.success) {
      for (const message of issues(head.error)) problems.push({ file, message });
      continue;
    }
    const src = head.data;
    const fileProblems = problems.length;

    if (file !== `${src.pack}.rules.yaml`) problems.push({ file, message: `pack "${src.pack}" must be in ${src.pack}.rules.yaml` });
    const priorFile = seenPackIds.get(src.pack);
    if (priorFile) problems.push({ file, message: `pack id "${src.pack}" is also used by ${priorFile}` });
    seenPackIds.set(src.pack, file);

    if (!RULE_KIND_NAMES.includes(src.kind as RuleKind)) {
      problems.push({ file, message: `unknown kind "${src.kind}" (known: ${RULE_KIND_NAMES.join(", ")})` });
      continue;
    }
    const kind = src.kind as RuleKind;
    const kindDef = ruleKinds[kind];

    const settings = kindDef.settings.safeParse(src.settings);
    if (!settings.success) {
      for (const message of issues(settings.error)) problems.push({ file, message: `settings.${message}` });
      continue;
    }

    const rules: Array<Rule<unknown>> = [];
    src.rules.forEach((raw, index) => {
      const rawId = typeof (raw as { id?: unknown } | null)?.id === "string" ? (raw as { id: string }).id : `#${index + 1}`;
      const fail = (message: string) => problems.push({ file, ruleId: rawId, message });

      const parsed = ruleSchema.safeParse(raw);
      if (!parsed.success) {
        for (const message of issues(parsed.error)) fail(message);
        return;
      }
      const rule = parsed.data;
      if (!rule.id.startsWith(`${src.pack}/`) || rule.id.length === src.pack.length + 1) {
        fail(`id must start with "${src.pack}/"`);
      }
      const prior = seenRuleIds.get(rule.id);
      if (prior) fail(`id is also used in ${prior}`);
      seenRuleIds.set(rule.id, file);

      const outcome = kindDef.outcome.safeParse(rule.outcome);
      if (!outcome.success) {
        for (const message of issues(outcome.error)) fail(`outcome.${message}`);
        return;
      }
      if (rule.match.scope === "line" && rule.evidence === "span") fail("evidence span needs match.scope span");
      for (const fixture of [...rule.fixtures.positive, ...rule.fixtures.negative]) {
        if (fixture.language !== undefined && !rule.languages.includes(ANY_LANGUAGE) && !rule.languages.includes(fixture.language)) {
          fail(`fixture language "${fixture.language}" is not one of the rule's languages`);
        }
      }

      const sources: string[] = [];
      const regexes: RegExp[] = [];
      if (rule.match.words) {
        // A word list is an exact match of the whole text.
        const expanded = `^(?:${rule.match.words.map(escapeWord).join("|")})$`;
        regexes.push(new RegExp(expanded, rule.match.flags));
        sources.push(expanded);
      }
      for (const pattern of rule.match.any ?? []) {
        try {
          const expanded = expandFragments(pattern, src.fragments);
          const compiled = new RegExp(expanded, rule.match.flags);
          regexRuleIds.set(compiled, rule.id);
          regexes.push(compiled);
          sources.push(expanded);
        } catch (e) {
          fail(`match "${pattern}": ${(e as Error).message}`);
        }
      }

      const compile = (pattern: string, where: string): RegExp | undefined => {
        try {
          return new RegExp(expandFragments(pattern, src.fragments), rule.match.flags);
        } catch (e) {
          fail(`${where} "${pattern}": ${(e as Error).message}`);
          return undefined;
        }
      };
      const guards = compileGuards(rule.requires, compile);

      // Capture templates: every $n and ${name} in an outcome must exist in every regex.
      const templated = Object.values(rule.outcome).some((v) => typeof v === "string" && hasTemplate(v));
      if (templated) {
        for (const source of sources) {
          const info = groupInfo(source, rule.match.flags);
          for (const value of Object.values(rule.outcome)) {
            if (typeof value !== "string") continue;
            for (const ref of value.matchAll(TEMPLATE_REF)) {
              if (ref[1] === "$") continue;
              if (ref[2] !== undefined) {
                if (!info.names.includes(ref[2])) fail(`outcome uses a named capture "${ref[2]}" that /${source}/ does not define`);
              } else if (Number(ref[1]) > info.count) {
                fail(`outcome uses capture ${ref[1]} but /${source}/ has ${info.count} group${info.count === 1 ? "" : "s"}`);
              }
            }
          }
        }
      }

      rules.push({
        id: rule.id,
        pack: src.pack,
        languages: rule.languages,
        frameworks: rule.frameworks,
        scope: rule.match.scope,
        evidence: rule.evidence,
        outcome: outcome.data,
        reason: rule.reason,
        sources,
        flags: rule.match.flags,
        fixtures: rule.fixtures,
        priority: rule.priority,
        regexes,
        ...(guards ? { guards } : {}),
        ...(templated ? { template: outcome.data as Record<string, unknown> } : {}),
      });
    });
    // Stable sort: a higher priority comes first, equal priorities keep YAML order.
    rules.sort((a, b) => b.priority - a.priority);

    if (problems.length === fileProblems) {
      packs.push(
        new LoadedPack(src.pack, kind, src.version, src.description, file, settings.data, src.fragments, rules as never) as unknown as LoadedPack,
      );
    }
  }

  if (problems.length > 0) throw new RulePackError(problems);
  return new RuleEngine(dir, packs, legacy);
}

let shared: RuleEngine | undefined;

/** The engine for patterns/, loaded once. */
export function getRuleEngine(): RuleEngine {
  shared ??= loadRuleEngine();
  return shared;
}
