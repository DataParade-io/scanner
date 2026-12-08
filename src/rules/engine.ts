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

import { RULE_KIND_NAMES, ruleKinds, type KindOutcome, type KindSettings, type RuleKind } from "./kinds";
import {
  ANY_LANGUAGE,
  RULES_SCHEMA_ID,
  packSchema,
  ruleSchema,
  type NegativeFixture,
  type PositiveFixture,
} from "./schema";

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
  /** Compiled once at load. */
  readonly regexes: readonly RegExp[];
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
    return this.rules.filter((rule) => {
      if (opts.language !== undefined && !rule.languages.includes(ANY_LANGUAGE) && !rule.languages.includes(opts.language)) {
        return false;
      }
      if (opts.frameworks !== undefined && rule.frameworks.length > 0 && !rule.frameworks.some((f) => opts.frameworks!.includes(f))) {
        return false;
      }
      return opts.filter ? opts.filter(rule) : true;
    });
  }

  /** Line-scope rules against one string, such as a URL. Rules come back in pack order. */
  matchText(text: string, opts: MatchOptions<KindOutcome<K>> = {}): Array<Rule<KindOutcome<K>>> {
    return this.applicable(opts).filter((r) => r.scope === "line" && r.regexes.some((re) => re.test(text)));
  }

  /**
   * Line-scope rules against the lines of a file. Matches come back line by line, and within
   * a line in pack order. A rule matches a line at most once.
   */
  matchLines(file: SourceFile, opts: LineOptions<KindOutcome<K>> = {}): Array<RuleMatch<KindOutcome<K>>> {
    const rules = this.applicable(opts).filter((r) => r.scope === "line");
    const out: Array<RuleMatch<KindOutcome<K>>> = [];
    if (rules.length === 0) return out;
    const indexes = opts.indexes ?? file.lines.keys();
    for (const i of indexes) {
      const line = file.lines[i];
      if (line === undefined || opts.skipLine?.(i)) continue;
      for (const rule of rules) {
        if (rule.regexes.some((re) => re.test(line))) {
          out.push(toMatch(rule, { filePath: file.path, startLine: i + 1, endLine: i + 1 }));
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
    const rules = this.applicable(opts).filter((r) => r.scope === "span");
    const out: Array<RuleMatch<KindOutcome<K>>> = [];
    if (rules.length === 0) return out;
    const text = file.lines.slice(span.startIndex, span.endIndex + 1).join("\n");
    for (const rule of rules) {
      for (const re of rule.regexes) {
        const m = re.exec(text);
        if (!m) continue;
        const startLine = span.startIndex + 1 + countNewlines(text, m.index);
        const endLine = span.startIndex + 1 + countNewlines(text, m.index + m[0].length);
        out.push(toMatch(rule, { filePath: file.path, startLine, endLine: rule.evidence === "span" ? endLine : startLine }));
        break;
      }
    }
    return out;
  }
}

function countNewlines(text: string, upTo: number): number {
  let n = 0;
  for (let i = 0; i < upTo; i += 1) if (text.charCodeAt(i) === 10) n += 1;
  return n;
}

function toMatch<O>(rule: Rule<O>, evidence: EvidenceSpan): RuleMatch<O> {
  return {
    ruleId: rule.id,
    pack: rule.pack,
    outcome: rule.outcome,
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
    for (const p of this.packs) {
      const r = p.rules.find((x) => x.id === id);
      if (r) return r as Rule<unknown>;
    }
    return undefined;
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

const FRAGMENT_REF = /(?<!\\)\{([a-z_][a-z0-9_]*)\}/g;

/** Replaces {name} with the fragment's source, fragments in fragments included. */
export function expandFragments(source: string, fragments: Readonly<Record<string, string>>, stack: string[] = []): string {
  return source.replace(FRAGMENT_REF, (_, name: string) => {
    const body = fragments[name];
    if (body === undefined) throw new Error(`unknown fragment {${name}} (write \\{ for a literal brace)`);
    if (stack.includes(name)) throw new Error(`fragment {${name}} refers to itself (${[...stack, name].join(" -> ")})`);
    return expandFragments(body, fragments, [...stack, name]);
  });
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
      for (const pattern of rule.match.any) {
        try {
          const expanded = expandFragments(pattern, src.fragments);
          regexes.push(new RegExp(expanded, rule.match.flags));
          sources.push(expanded);
        } catch (e) {
          fail(`match "${pattern}": ${(e as Error).message}`);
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
        regexes,
      });
    });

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
