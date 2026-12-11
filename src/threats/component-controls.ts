/**
 * Code controls on processes and data stores (DATAP-977).
 *
 * Reads source files with patterns/stride-code-controls.rules.yaml and records, on each
 * process and data-store component, the lines that show a flaw (SQL built from request
 * input) or a control (rate-limit middleware, a one-time-password check). The STRIDE
 * status rules in patterns/stride.rules.yaml turn these lines into threat statuses.
 *
 * No evidence means nothing was seen. It does not mean the code is safe.
 */
import path from "path";

import type { DetectedComponent } from "../core/types/component";
import type { FlowControlEvidence } from "../core/types/data-flow";
import type { FileInfo } from "../core/types/file";
import { getRuleEngine, type LoadedPack, type Rule } from "../rules";
import type { KindOutcome } from "../rules/kinds";
import { strideComponentKind } from "./stride";

const MAX_EVIDENCE_PER_COMPONENT = 8;
const MAX_STATEMENT_LINES = 10;
const HANDLER_LINES_BEFORE = 12;
const HANDLER_LINES_AFTER = 25;

type Outcome = KindOutcome<"stride_code_control">;
type ControlOutcome = Extract<Outcome, { role: "control" }>;
type CodeRule = Rule<Outcome>;
type ControlRule = Rule<ControlOutcome>;

export interface CodeControlRules {
  version: number;
  pack: LoadedPack<"stride_code_control">;
  taintWindowLines: number;
  /** File extension to language name. */
  extensions: Map<string, string>;
  /** The control rules for each language. */
  controls: Map<string, ControlRule[]>;
  /** The rules that say what request input is, for each language. */
  requestInput: Map<string, CodeRule[]>;
  skipPath: CodeRule[];
  sanitizer: CodeRule[];
  authorization: CodeRule[];
}

let cached: CodeControlRules | undefined;

export function loadCodeControlRules(): CodeControlRules {
  if (cached) return cached;
  const pack = getRuleEngine().pack("stride-code-controls", "stride_code_control");
  const languages = pack.settings.languages;
  const extensions = new Map<string, string>();
  for (const [language, list] of Object.entries(languages)) for (const ext of list) extensions.set(ext, language);
  const withRole = (role: Outcome["role"]): CodeRule[] => pack.rules.filter((r) => r.outcome.role === role);
  const controls = new Map<string, ControlRule[]>();
  const requestInput = new Map<string, CodeRule[]>();
  for (const language of Object.keys(languages)) {
    controls.set(language, pack.rules.filter((r): r is ControlRule => r.outcome.role === "control" && r.languages.includes(language)));
    requestInput.set(language, withRole("request_input").filter((r) => r.languages.includes(language)));
  }
  for (const rule of pack.rules) {
    for (const language of rule.languages) {
      if (language !== "any" && !(language in languages)) throw new Error(`stride-code-controls.rules.yaml: ${rule.id} uses unknown language ${language}`);
    }
    if (rule.outcome.role === "control" && rule.outcome.mode === "line_pair" && !pack.rule(rule.outcome.pair_rule ?? "")) {
      throw new Error(`stride-code-controls.rules.yaml: ${rule.id} names a pair_rule that does not exist`);
    }
  }
  cached = {
    version: pack.version,
    pack,
    taintWindowLines: pack.settings.taint_window_lines,
    extensions,
    controls,
    requestInput,
    skipPath: withRole("skip_path"),
    sanitizer: withRole("sanitizer"),
    authorization: withRole("authorization_word"),
  };
  return cached;
}

function languageOf(filePath: string, rules: CodeControlRules): string | undefined {
  return rules.extensions.get(path.extname(filePath).toLowerCase());
}

/** The 0-based indexes of the lines that are comments. */
function commentIndexes(file: { path: string; lines: string[] }, rules: CodeControlRules): Set<number> {
  const matches = rules.pack.matchLines(file, { filter: (r) => r.outcome.role === "comment_line" });
  return new Set(matches.map((m) => m.evidence.startLine - 1));
}

/** The text with the values that make request input safe (a number cast, an escape) removed. */
function withoutSanitizers(text: string, rules: CodeControlRules): string {
  return rules.pack.replaceAll(text, () => "", { filter: (r) => r.outcome.role === "sanitizer" });
}

function holdsRequestInput(text: string, language: string, rules: CodeControlRules): boolean {
  return rules.pack.firstStringIn(rules.requestInput.get(language) ?? [], text) !== undefined;
}

/** A variable name as a whole token: not the end of a longer name and not a property read (`obj.name`). */
function nameToken(name: string): string {
  return `(?<![\\w$.])${name.replace(/\$/g, "\\$")}\\b`;
}

const ASSIGNMENT = /^\s*(?:(?:const|let|var)\s+)?([\w$]+)\s*(?::[^=\n]+)?=(?!=)\s*(.*)$/;
const DESTRUCTURING = /^\s*(?:const|let|var)\s+\{([^}]+)\}\s*=\s*(.*)$/;

/** Variables that hold request input, with the line where each was set. Sanitized values are left out. */
function taintByLine(lines: string[], comments: Set<number>, language: string, rules: CodeControlRules): Array<Map<string, number>> {
  const tainted = new Map<string, number>();
  const snapshots: Array<Map<string, number>> = [];
  const window = rules.taintWindowLines;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    // Variables set before this line are visible to it; a variable set on it is not.
    snapshots.push(new Map([...tainted].filter(([, at]) => i - at <= window)));
    if (comments.has(i)) continue;
    const destructured = line.match(DESTRUCTURING);
    if (destructured && holdsRequestInput(destructured[2]!, language, rules)) {
      for (const part of destructured[1]!.split(",")) {
        const name = part.trim().split(/\s*:\s*/).pop()!.split(/\s*=\s*/)[0]!.trim();
        if (/^[\w$]+$/.test(name)) tainted.set(name, i);
      }
      continue;
    }
    const assigned = line.match(ASSIGNMENT);
    if (!assigned) continue;
    const [, name, value] = assigned as unknown as [string, string, string];
    const clean = withoutSanitizers(value, rules);
    const usesTainted = [...tainted.keys()].some((v) => new RegExp(nameToken(v)).test(clean));
    if (holdsRequestInput(clean, language, rules) || usesTainted) {
      if (clean === value) tainted.set(name, i);
      else tainted.delete(name);
    }
  }
  return snapshots;
}

/** The statement that starts on a line: the next lines are joined while a template or triple-quoted string stays open. */
function statementAt(lines: string[], index: number, language: string): string {
  const open = language === "py" ? /"""|'''/g : /`/g;
  let text = lines[index]!;
  let end = index;
  while ((text.match(open)?.length ?? 0) % 2 === 1 && end + 1 < lines.length && end - index < MAX_STATEMENT_LINES) {
    end += 1;
    text += `\n${lines[end]}`;
  }
  return text;
}

/**
 * Whether request input, or a variable that holds it, is placed in the text by interpolation or
 * concatenation. `request` is the source of the request-input rule of the language. The forms are
 * the syntax of a template literal, a concatenation, an f-string, `.format` and `%`.
 */
function interpolatesInput(text: string, names: string[], language: string, request: string, direct: boolean): boolean {
  const token = `(?:${[request, ...names.map(nameToken)].join("|")})`;
  const quote = "[`'\"]";
  const forms = [
    `\\$\\{[^}]*${token}`,
    `${quote}\\s*\\+\\s*[^,;'"\`]*${token}`,
    `${token}[^,;'"\`]*\\+\\s*${quote}`,
    ...(language === "py"
      ? [`\\bf[rR]?["'][^\\n]*\\{[^}]*${token}`, `\\.format\\([^)]*${token}`, `["']\\s*%\\s*\\(?[^)]*${token}`]
      : []),
    ...(direct ? [`\\(\\s*${token}(?:\\.[\\w$]+|\\[[^\\]]*\\])*\\s*[,)]`] : []),
  ];
  return forms.some((f) => new RegExp(f).test(text));
}

interface Hit {
  control: string;
  effect: FlowControlEvidence["effect"];
  attach: ControlOutcome["attach"];
  filePath: string;
  line: number;
}

function hitsInFile(file: FileInfo, rules: CodeControlRules): Hit[] {
  if (typeof file.content !== "string" || rules.pack.firstStringIn(rules.skipPath, file.path)) return [];
  const language = languageOf(file.path, rules);
  if (!language) return [];
  const controls = rules.controls.get(language) ?? [];
  if (controls.length === 0) return [];
  const lines = file.content.split(/\r?\n/);
  const source = { path: file.path, lines };
  const comments = commentIndexes(source, rules);
  const requestRules = rules.requestInput.get(language) ?? [];
  const request = requestRules.flatMap((r) => r.sources).join("|");
  const needsTaint = controls.some((c) => c.outcome.mode === "tainted_interpolation" || c.outcome.mode === "lookup_by_request_id");
  const taint = needsTaint && requestRules.length > 0 ? taintByLine(lines, comments, language, rules) : [];
  const hits: Hit[] = [];
  const add = (c: ControlRule, i: number) =>
    hits.push({ control: c.outcome.control, effect: c.outcome.effect, attach: c.outcome.attach, filePath: file.path, line: i + 1 });
  /** The 0-based lines that one rule matches. */
  const linesOf = (match: (r: CodeRule) => boolean, skipComments: boolean): number[] =>
    rules.pack
      .matchLines(source, { language, filter: match, ...(skipComments ? { skipLine: (i: number) => comments.has(i) } : {}) })
      .map((m) => m.evidence.startLine - 1);

  for (const c of controls) {
    const o = c.outcome;
    if (o.mode === "line") {
      for (const i of linesOf((r) => r === c, true)) add(c, i);
    } else if (o.mode === "line_pair") {
      const second = new Set(linesOf((r) => r.id === o.pair_rule, false));
      for (const i of linesOf((r) => r === c, true)) {
        for (let j = Math.max(0, i - o.within_lines); j <= Math.min(lines.length - 1, i + o.within_lines); j += 1) {
          if (j !== i && second.has(j) && !comments.has(j)) add(c, j);
        }
      }
    } else if (o.mode === "tainted_interpolation") {
      let consumedUntil = -1;
      for (let i = 0; i < lines.length; i += 1) {
        if (comments.has(i) || i <= consumedUntil) continue;
        const statement = statementAt(lines, i, language);
        consumedUntil = i + statement.split("\n").length - 1;
        if (!rules.pack.firstStringIn([c], statement)) continue;
        const text = withoutSanitizers(statement, rules);
        if (interpolatesInput(text, [...(taint[i]?.keys() ?? [])], language, request, o.direct)) add(c, i);
      }
    } else {
      for (const match of rules.pack.matchLines(source, { language, filter: (r) => r === c, skipLine: (i) => comments.has(i) })) {
        const value = (match.outcome as ControlOutcome).value;
        if (!value) continue;
        const i = match.evidence.startLine - 1;
        const names = [...(taint[i]?.keys() ?? [])];
        const isInput = rules.pack.firstStringIn(requestRules, value)?.index === 0 || names.includes(value);
        if (!isInput) continue;
        const handler = lines.slice(Math.max(0, i - HANDLER_LINES_BEFORE), i + HANDLER_LINES_AFTER).join("\n");
        if (rules.pack.firstStringIn(rules.authorization, handler)) continue;
        add(c, i);
      }
    }
  }
  return hits;
}

function isDatabaseStore(component: DetectedComponent): boolean {
  return strideComponentKind(component) === "data_store" && component.subType === "database";
}

/** Keep at least one line for each control, then fill up to the cap. */
function capEvidence(evidence: FlowControlEvidence[]): FlowControlEvidence[] {
  const sorted = [...evidence].sort(
    (a, b) => a.control.localeCompare(b.control) || a.filePath.localeCompare(b.filePath) || a.line - b.line,
  );
  const kept = [...new Set(sorted.map((e) => e.control))].map((c) => sorted.find((e) => e.control === c)!);
  for (const e of sorted) {
    if (kept.length >= MAX_EVIDENCE_PER_COMPONENT) break;
    if (!kept.includes(e)) kept.push(e);
  }
  return kept.sort((a, b) => a.control.localeCompare(b.control) || a.filePath.localeCompare(b.filePath) || a.line - b.line);
}

/** Sets `controls` on each process and data-store component that has code evidence. Mutates the components. */
export function annotateComponentControls(components: DetectedComponent[], files: FileInfo[]): void {
  const rules = loadCodeControlRules();
  const hits = files.flatMap((file) => hitsInFile(file, rules));
  const databases = components.filter(isDatabaseStore);
  const loneDatabase = new Set(databases.map((c) => c.id)).size === 1 ? databases[0] : undefined;

  for (const component of components) {
    delete component.controls;
    const kind = strideComponentKind(component);
    const evidence: FlowControlEvidence[] = [];
    for (const hit of hits) {
      const attached =
        (kind === "process" && component.subType !== undefined && hit.attach.process.includes(component.subType)) ||
        (kind === "data_store" && hit.attach.data_store === "single_database" && loneDatabase === component);
      if (attached) evidence.push({ control: hit.control, effect: hit.effect, filePath: hit.filePath, line: hit.line });
    }
    if (evidence.length > 0) component.controls = capEvidence(evidence);
  }
}
