/**
 * Control evidence on data flows (DATAP-915).
 *
 * For each evidence location of a flow, read the request window (see flow-authentication.ts)
 * and the top-level URL constants it names, and apply patterns/flow-controls.rules.yaml.
 * The flow's `endpoint`, when it is a URL, is read too. Each match records the control,
 * its effect and the line.
 *
 * No evidence means nothing was seen. It does not mean the control is missing.
 */
import { addRuleIds } from "../rules/provenance";
import { traceRules } from "../rules/trace";
import type { DetectedDataFlow, FlowControlEvidence } from "../core/types/data-flow";
import type { FileInfo, SourceLocation } from "../core/types/file";
import { getRuleEngine, type LoadedPack } from "../rules";
import { signalsOf } from "./rule-signals";
import {
  IMPORT_LINE,
  definitionLines,
  flowAuthenticationRules,
  locationsOf,
  requestWindow,
  type FlowAuthenticationRules,
} from "./flow-authentication";

const MAX_LOCATIONS_PER_FLOW = 12;
const MAX_EVIDENCE_PER_FLOW = 8;
/** A URL constant is one line, or a short wrapped expression. */
const CONSTANT_LINES = 3;
/** A shared client's constructor call is read up to this many lines. */
const CLIENT_STATEMENT_LINES = 20;

/** The flow-controls rule pack, with its settings in the form the scan uses. */
export interface FlowControlRules {
  version: number;
  skipFlowTypes: Set<string>;
  pack: LoadedPack<"flow_control">;
}

const dataFlowLines = () => signalsOf("data-flow-lines");
/** A line that starts with a comment marker. */
const isCommentLine = (line: string): boolean => dataFlowLines().has(line, "comment_line");

let cached: FlowControlRules | undefined;

/** The settings of patterns/flow-controls.rules.yaml. */
export function flowControlRules(): FlowControlRules {
  if (cached) return cached;
  const pack = getRuleEngine().pack("flow-controls", "flow_control");
  cached = {
    version: pack.version,
    skipFlowTypes: new Set(pack.settings.skip_flow_types),
    pack,
  };
  return cached;
}

const TRIPLE_QUOTE = /[rRbBuUfF]{0,2}("""|\'\'\')/g;
const docstringCache = new WeakMap<string[], boolean[]>();

/** For each line, whether it is part of a Python triple-quoted string. */
export function docstringLines(lines: string[]): boolean[] {
  const cachedLines = docstringCache.get(lines);
  if (cachedLines) return cachedLines;
  const out = new Array<boolean>(lines.length).fill(false);
  let open: string | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const startsOpen = open !== undefined;
    let touched = startsOpen;
    for (const m of line.matchAll(TRIPLE_QUOTE)) {
      touched = true;
      if (open === undefined) open = m[1];
      else if (m[1] === open) open = undefined;
    }
    // A line that only assigns a triple-quoted value (x = """...) is code, not a docstring.
    const assigns = !startsOpen && /^\s*[\w.]+\s*(?::[^=]+)?=\s*[rRbBuUfF]{0,2}("""|\'\'\')/.test(line);
    out[i] = touched && !assigns;
  }
  docstringCache.set(lines, out);
  return out;
}

/** Names an import line binds: `from x import A, B as C`, `import x.y`, `import { A } from`, `const A = require(`. */
export function importedNames(line: string): string[] {
  const names = new Set<string>();
  const from = line.match(/^\s*from\s+[\w.]+\s+import\s+\(?([^)#]+)/);
  if (from) for (const part of from[1]!.split(",")) names.add(part.trim().split(/\s+as\s+/).pop()!.trim());
  const plain = line.match(/^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?\s*$/);
  if (plain) names.add(plain[2] ?? plain[1]!.split(".")[0]!);
  const es = line.match(/^\s*import\s+(.+?)\s+from\s+["']/);
  if (es) for (const part of es[1]!.replace(/[{}*]/g, " ").split(",")) names.add(part.trim().split(/\s+as\s+/).pop()!.trim());
  const req = line.match(/^\s*const\s+(?:\{([^}]+)\}|(\w+))\s*=\s*require\(/);
  if (req) for (const part of (req[1] ?? req[2]!).split(",")) names.add(part.trim().split(/\s*:\s*/).pop()!.trim());
  return [...names].filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Lines of the class that encloses `index`, or undefined when no class line is above it. */
function enclosingClassRange(lines: string[], index: number): [number, number] | undefined {
  for (let i = index; i >= 0; i -= 1) {
    if (!/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+\w+/.test(lines[i]!)) continue;
    const indent = indentOf(lines[i]!);
    let end = lines.length - 1;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (lines[j]!.trim() !== "" && indentOf(lines[j]!) <= indent) {
        end = j;
        break;
      }
    }
    return end >= index ? [i, end] : undefined;
  }
  return undefined;
}

/**
 * Lines where a shared client is built: for a call through `self.client` or `this.client`
 * in the window, each assignment `self.client = ...` in the same class, with the lines of
 * the statement (to the closing bracket). A client built in `__init__` or a constructor
 * (`this.client = axios.create({ timeout })`) is then read with the call that uses it.
 */
function clientBuildLines(lines: string[], window: number[]): number[] {
  if (window.length === 0) return [];
  const text = window.map((i) => lines[i]).join("\n");
  const names = new Set([...text.matchAll(/\b(?:self|this)\.(\w+)\s*\.\s*\w+\s*\(/g)].map((m) => m[1]!));
  if (names.size === 0) return [];
  const range = enclosingClassRange(lines, window[0]!);
  if (!range) return [];
  const out = new Set<number>();
  for (const name of names) {
    const assign = new RegExp(`\\b(?:self|this)\\.${name}\\s*(?::[^=\\n]+)?=(?!=)`);
    for (let i = range[0]; i <= range[1]; i += 1) {
      if (!assign.test(lines[i]!)) continue;
      let depth = 0;
      for (let j = i; j <= Math.min(range[1], i + CLIENT_STATEMENT_LINES); j += 1) {
        out.add(j);
        for (const ch of lines[j]!.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, "")) {
          if ("([{".includes(ch)) depth += 1;
          else if (")]}".includes(ch)) depth -= 1;
        }
        if (depth <= 0) break;
      }
    }
  }
  return [...out];
}

function evidenceForLocation(
  lines: string[],
  location: SourceLocation,
  rules: FlowControlRules,
  windowRules: FlowAuthenticationRules,
): FlowControlEvidence[] {
  const index = location.startLine - 1;
  if (index < 0 || index >= lines.length) return [];

  const sdkImport = IMPORT_LINE.test(lines[index]!);
  const read = new Set<number>();
  /** Lines read for client-level controls only (`sdk: true`), such as a shared client's constructor. */
  const clientLines = new Set<number>();
  if (sdkImport) {
    // Read only the lines that use what the import binds, such as `client = OpenAI(timeout=20)`.
    const names = importedNames(lines[index]!);
    const uses = names.map((n) => new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`));
    for (let i = 0; i < lines.length; i += 1) {
      if (i !== index && uses.some((u) => u.test(lines[i]!))) read.add(i);
    }
  } else {
    const window = requestWindow(lines, index, windowRules);
    for (const i of window) read.add(i);
    for (const i of clientBuildLines(lines, window)) if (!read.has(i)) clientLines.add(i);
    const text = window.map((i) => lines[i]).join("\n");
    // Top-level constants that hold a URL, such as CRISP_API_BASE (patterns/data-flow-lines.rules.yaml).
    const names = new Set(dataFlowLines().values(text, "url_constant_name"));
    for (const name of names) {
      for (const i of definitionLines(lines, name, { helperLines: CONSTANT_LINES })) read.add(i);
    }
  }

  const docstring = location.filePath.endsWith(".py") ? docstringLines(lines) : undefined;
  // An SDK flow keeps only the rules whose outcome has sdk: true. So do the lines that build a
  // shared client: an option there configures the SDK, not a hand-written request.
  const match = (indexes: number[], sdkOnly: boolean) =>
    rules.pack.matchLines(
      { path: location.filePath, lines },
      {
        indexes,
        skipLine: (i) => isCommentLine(lines[i]!) || docstring?.[i] === true,
        filter: sdkOnly ? (r) => r.outcome.sdk : undefined,
      },
    );
  return [...match([...read].sort((a, b) => a - b), sdkImport), ...match([...clientLines].sort((a, b) => a - b), true)]
    .sort((a, b) => a.evidence.startLine - b.evidence.startLine)
    .map((m) => ({
      control: m.outcome.control,
      effect: m.outcome.effect,
      filePath: location.filePath,
      line: m.evidence.startLine,
    }));
}

/**
 * TLS or plain HTTP from the flow's `endpoint` URL. The evidence line is the first line in
 * the flow's files that contains the endpoint's scheme and host; without one, no evidence.
 */
function endpointEvidence(
  flow: DetectedDataFlow,
  linesByPath: ReadonlyMap<string, string[]>,
  rules: FlowControlRules,
): FlowControlEvidence[] {
  const endpoint = flow.endpoint;
  const origin = endpoint?.match(/^((?:https?|wss?):\/\/[^/{}?#\s]+)/i)?.[1];
  if (!endpoint || !origin) return [];
  let at: { filePath: string; line: number } | undefined;
  for (const location of locationsOf(flow).slice(0, MAX_LOCATIONS_PER_FLOW)) {
    const lines = linesByPath.get(location.filePath);
    const docstring = lines && location.filePath.endsWith(".py") ? docstringLines(lines) : undefined;
    const i =
      lines?.findIndex((l, n) => l.includes(origin) && !isCommentLine(l) && !docstring?.[n]) ?? -1;
    if (i >= 0) {
      at = { filePath: location.filePath, line: i + 1 };
      break;
    }
  }
  if (!at) return [];
  return rules.pack
    .matchText(endpoint, { filter: (r) => r.outcome.control === "tls" || r.outcome.control === "plaintext_http" })
    .map((r) => ({ control: r.outcome.control, effect: r.outcome.effect, ...at! }));
}

function compareEvidence(a: FlowControlEvidence, b: FlowControlEvidence): number {
  return a.control.localeCompare(b.control) || a.filePath.localeCompare(b.filePath) || a.line - b.line;
}

/** Control evidence for one flow, or undefined when the flow is not checked. */
export function flowControls(
  flow: DetectedDataFlow,
  linesByPath: ReadonlyMap<string, string[]>,
  rules: FlowControlRules = flowControlRules(),
  windowRules: FlowAuthenticationRules = flowAuthenticationRules(),
): FlowControlEvidence[] | undefined {
  if (rules.skipFlowTypes.has(flow.type)) return undefined;
  const locations = locationsOf(flow).slice(0, MAX_LOCATIONS_PER_FLOW);
  if (locations.length === 0) return undefined;

  const seen = new Map<string, FlowControlEvidence>();
  const add = (e: FlowControlEvidence) => seen.set(`${e.control}|${e.filePath}|${e.line}`, e);
  for (const location of locations) {
    const lines = linesByPath.get(location.filePath);
    if (!lines) continue;
    for (const e of evidenceForLocation(lines, location, rules, windowRules)) add(e);
  }
  for (const e of endpointEvidence(flow, linesByPath, rules)) add(e);

  const evidence = [...seen.values()].sort(compareEvidence);
  const controls = [...new Set(evidence.map((e) => e.control))];
  // Keep at least one line for each control, then fill up to the cap.
  const kept = controls.map((c) => evidence.find((e) => e.control === c)!);
  for (const e of evidence) {
    if (kept.length >= MAX_EVIDENCE_PER_FLOW) break;
    if (!kept.includes(e)) kept.push(e);
  }
  return kept.sort(compareEvidence);
}

/** Sets `controls` on each checked flow. Mutates the flows. */
export function annotateFlowControls(flows: DetectedDataFlow[], files: FileInfo[]): void {
  if (flows.length === 0) return;
  const rules = flowControlRules();
  const windowRules = flowAuthenticationRules();
  const linesByPath = new Map<string, string[]>();
  for (const file of files) {
    if (typeof file.content === "string") linesByPath.set(file.path, file.content.split(/\r?\n/));
  }
  for (const flow of flows) {
    const { value: controls, ruleIds } = traceRules(() => flowControls(flow, linesByPath, rules, windowRules));
    if (controls) {
      flow.controls = controls;
      addRuleIds(flow, ruleIds);
    } else delete flow.controls;
  }
}
