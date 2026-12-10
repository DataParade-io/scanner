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
import fs from "fs";
import path from "path";
import YAML from "yaml";
import { z } from "zod";

import type { DetectedComponent } from "../core/types/component";
import type { FlowControlEvidence } from "../core/types/data-flow";
import type { FileInfo } from "../core/types/file";
import { strideComponentKind } from "./stride";

const MAX_EVIDENCE_PER_COMPONENT = 8;
const MAX_STATEMENT_LINES = 10;
const HANDLER_LINES_BEFORE = 12;
const HANDLER_LINES_AFTER = 25;

const attachSchema = z.object({
  process: z.array(z.string()).default([]),
  data_store: z.literal("single_database").optional(),
});

const rulesSchema = z.object({
  version: z.number().int().positive(),
  comment_line: z.string().min(1),
  languages: z.record(z.string(), z.array(z.string())),
  skip_paths: z.string().min(1),
  request_input: z.record(z.string(), z.string()),
  sanitizers: z.string().min(1),
  taint_window_lines: z.number().int().positive(),
  authorization_words: z.string().min(1),
  controls: z.array(
    z.object({
      id: z.string().min(1),
      effect: z.enum(["mitigates", "weakens"]),
      languages: z.array(z.string()).min(1),
      kind: z.enum(["tainted_interpolation", "line", "line_pair", "lookup_by_request_id"]),
      ignore_case: z.boolean().default(false),
      pattern: z.string().optional(),
      sink: z.string().optional(),
      direct: z.boolean().default(false),
      with: z.string().optional(),
      within_lines: z.number().int().positive().default(3),
      near_before: z.object({ lines: z.number().int().positive(), pattern: z.string() }).optional(),
      unless_near_before: z.object({ lines: z.number().int().positive(), pattern: z.string() }).optional(),
      attach: attachSchema,
    }),
  ),
});

type RawRules = z.infer<typeof rulesSchema>;

export interface CodeControlRules {
  version: number;
  raw: RawRules;
  commentLine: RegExp;
  skipPaths: RegExp;
  sanitizers: RegExp;
  authorizationWords: RegExp;
  extensions: Map<string, string>;
}

let cached: CodeControlRules | undefined;

function rulesPath(): string {
  const parts = __dirname.split(path.sep);
  const distIndex = parts.lastIndexOf("dist");
  const root = distIndex !== -1 ? parts.slice(0, distIndex).join(path.sep) : path.resolve(__dirname, "..", "..");
  return path.join(root, "patterns", "stride-code-controls.rules.yaml");
}

export function loadCodeControlRules(): CodeControlRules {
  if (cached) return cached;
  const raw = rulesSchema.parse(YAML.parse(fs.readFileSync(rulesPath(), "utf8")));
  const extensions = new Map<string, string>();
  for (const [language, list] of Object.entries(raw.languages)) for (const ext of list) extensions.set(ext, language);
  for (const control of raw.controls) {
    for (const language of control.languages) {
      if (!(language in raw.languages)) throw new Error(`stride-code-controls.rules.yaml: ${control.id} uses unknown language ${language}`);
    }
  }
  cached = {
    version: raw.version,
    raw,
    commentLine: new RegExp(raw.comment_line),
    skipPaths: new RegExp(raw.skip_paths),
    sanitizers: new RegExp(raw.sanitizers, "g"),
    authorizationWords: new RegExp(raw.authorization_words),
    extensions,
  };
  return cached;
}

/** A control's pattern for one language, with `{request}` replaced by that language's request input. */
function compile(source: string, language: string, rules: CodeControlRules, ignoreCase: boolean): RegExp {
  const request = rules.raw.request_input[language];
  return new RegExp(source.replace(/\{request\}/g, request ? `(?:${request})` : "(?!)"), ignoreCase ? "i" : "");
}

function languageOf(filePath: string, rules: CodeControlRules): string | undefined {
  return rules.extensions.get(path.extname(filePath).toLowerCase());
}

const ASSIGNMENT = /^\s*(?:(?:const|let|var)\s+)?([\w$]+)\s*(?::[^=\n]+)?=(?!=)\s*(.*)$/;
const DESTRUCTURING = /^\s*(?:const|let|var)\s+\{([^}]+)\}\s*=\s*(.*)$/;

/** Variables that hold request input, with the line where each was set. Sanitized values are left out. */
function taintByLine(lines: string[], language: string, rules: CodeControlRules): Array<Map<string, number>> {
  const request = new RegExp(rules.raw.request_input[language] ?? "(?!)");
  const tainted = new Map<string, number>();
  const snapshots: Array<Map<string, number>> = [];
  const window = rules.raw.taint_window_lines;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    // Variables set before this line are visible to it; a variable set on it is not.
    snapshots.push(new Map([...tainted].filter(([, at]) => i - at <= window)));
    if (rules.commentLine.test(line)) continue;
    const destructured = line.match(DESTRUCTURING);
    if (destructured && request.test(destructured[2]!)) {
      for (const part of destructured[1]!.split(",")) {
        const name = part.trim().split(/\s*:\s*/).pop()!.split(/\s*=\s*/)[0]!.trim();
        if (/^[\w$]+$/.test(name)) tainted.set(name, i);
      }
      continue;
    }
    const assigned = line.match(ASSIGNMENT);
    if (!assigned) continue;
    const [, name, value] = assigned as unknown as [string, string, string];
    const clean = value.replace(rules.sanitizers, "");
    const usesTainted = [...tainted.keys()].some((v) => new RegExp(`(?<![\\w$.])${v.replace(/\$/g, "\\$")}\\b`).test(clean));
    if (request.test(clean) || usesTainted) {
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

/** Whether request input, or a variable that holds it, is placed in the text by interpolation or concatenation. */
function interpolatesInput(text: string, names: string[], language: string, request: string, direct: boolean): boolean {
  const token = `(?:${[request, ...names.map((n) => `(?<![\\w$.])${n.replace(/\$/g, "\\$")}\\b`)].join("|")})`;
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
  attach: RawRules["controls"][number]["attach"];
  filePath: string;
  line: number;
}

function hitsInFile(file: FileInfo, rules: CodeControlRules): Hit[] {
  if (typeof file.content !== "string" || rules.skipPaths.test(file.path)) return [];
  const language = languageOf(file.path, rules);
  if (!language) return [];
  const controls = rules.raw.controls.filter((c) => c.languages.includes(language));
  if (controls.length === 0) return [];
  const lines = file.content.split(/\r?\n/);
  const request = rules.raw.request_input[language] ?? "(?!)";
  const needsTaint = controls.some((c) => c.kind === "tainted_interpolation" || c.kind === "lookup_by_request_id");
  const taint = needsTaint && rules.raw.request_input[language] ? taintByLine(lines, language, rules) : [];
  const hits: Hit[] = [];
  const add = (c: (typeof controls)[number], i: number) =>
    hits.push({ control: c.id, effect: c.effect, attach: c.attach, filePath: file.path, line: i + 1 });

  for (const c of controls) {
    let consumedUntil = -1;
    const ic = c.ignore_case;
    const pattern = c.pattern ? compile(c.pattern, language, rules, ic) : undefined;
    const sink = c.sink ? compile(c.sink, language, rules, ic) : undefined;
    const withPattern = c.with ? compile(c.with, language, rules, ic) : undefined;
    const before = c.near_before ? compile(c.near_before.pattern, language, rules, ic) : undefined;
    const unless = c.unless_near_before ? compile(c.unless_near_before.pattern, language, rules, ic) : undefined;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (rules.commentLine.test(line)) continue;
      if (c.kind === "line") {
        if (!pattern?.test(line)) continue;
        if (before && c.near_before) {
          const from = Math.max(0, i - c.near_before.lines);
          if (!lines.slice(from, i + 1).some((l) => before.test(l))) continue;
        }
        if (unless && c.unless_near_before) {
          const from = Math.max(0, i - c.unless_near_before.lines);
          if (lines.slice(from, i).some((l) => unless.test(l))) continue;
        }
        add(c, i);
      } else if (c.kind === "line_pair") {
        if (!pattern?.test(line)) continue;
        const from = Math.max(0, i - c.within_lines);
        for (let j = from; j <= Math.min(lines.length - 1, i + c.within_lines); j += 1) {
          if (j !== i && withPattern?.test(lines[j]!) && !rules.commentLine.test(lines[j]!)) add(c, j);
        }
      } else if (c.kind === "tainted_interpolation") {
        if (i <= consumedUntil) continue;
        const statement = statementAt(lines, i, language);
        consumedUntil = i + statement.split("\n").length - 1;
        if (!sink?.test(statement)) continue;
        const text = statement.replace(rules.sanitizers, "");
        if (interpolatesInput(text, [...(taint[i]?.keys() ?? [])], language, request, c.direct)) add(c, i);
      } else if (c.kind === "lookup_by_request_id") {
        const match = pattern ? line.match(pattern) : null;
        const value = match?.[1] ?? match?.[2];
        if (!value) continue;
        const names = [...(taint[i]?.keys() ?? [])];
        const isInput = new RegExp(`^(?:${request})`).test(value) || names.includes(value);
        if (!isInput) continue;
        const handler = lines.slice(Math.max(0, i - HANDLER_LINES_BEFORE), i + HANDLER_LINES_AFTER).join("\n");
        if (rules.authorizationWords.test(handler)) continue;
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
