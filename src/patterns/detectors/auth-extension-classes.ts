import type { RawFinding } from "../../core/types/detection";
import { INSTANCE_KEY_PROPERTY, INSTANCE_NAME_PROPERTY, instanceProperties } from "../../classifier/instance-group";
import { ruleIdField } from "../../rules/provenance";
import { traceRules } from "../../rules/trace";
import type { PatternContext } from "../engine";
import { detectorSignals } from "./detector-signals";

/**
 * One auth service per authentication strategy class (components round 3). A framework lets an
 * application plug in a way of signing users in by implementing one of its extension points (a
 * Spring Security UserDetailsService, a Drupal authentication provider, a Django authentication
 * backend, a django-allauth adapter). Each class that does is its own auth service, named by the
 * class and located at its declaration (with the annotation or decorator lines above it). Which
 * bases are extension points is the `auth_extension_point_base` signal of
 * patterns/detector-signals.rules.yaml.
 */
/** The `strategy` of these auth services; the classifier names them by their class. */
export const FRAMEWORK_EXTENSION_STRATEGY = "framework_extension";

interface DeclaredClass {
  name: string;
  bases: string[];
  line: number;
}

/** `Duende.IdentityServer.Services.IProfileService`, `AuthenticationHandler<ApiOptions>` and `\Drupal\x\Y` name their last segment. */
function simpleName(raw: string): string {
  let text = raw.trim();
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "<" || text[i] === "[" || text[i] === "(") {
      text = text.slice(0, i);
      break;
    }
  }
  const cut = Math.max(text.lastIndexOf("."), text.lastIndexOf("\\"));
  return (cut >= 0 ? text.slice(cut + 1) : text).trim();
}

function splitBases(list: string): string[] {
  return list
    .split(",")
    .flatMap((part) => part.trim().split(" "))
    .map((word) => word.trim())
    .filter((word) => word && word !== "extends" && word !== "implements" && !word.includes("="))
    .map(simpleName)
    .filter(Boolean);
}

function classesFromLines(ctx: PatternContext, nameSignal: string, basesSignal: string): DeclaredClass[] {
  const lines = (ctx.file.content ?? "").split("\n");
  const classes: DeclaredClass[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]!.trim();
    if (!text.includes("class ")) continue;
    const name = detectorSignals().value(text, nameSignal);
    const bases = detectorSignals().value(text, basesSignal);
    if (!name || bases === undefined) continue;
    classes.push({ name, bases: splitBases(bases), line: i + 1 });
  }
  return classes;
}

function declaredClasses(ctx: PatternContext): DeclaredClass[] {
  if (ctx.language === "python") return classesFromLines(ctx, "py_class_declaration_name", "py_class_declaration_bases");
  if (ctx.language === "php") return classesFromLines(ctx, "php_class_declaration_name", "php_class_declaration_bases");
  if (ctx.language !== "java" && ctx.language !== "kotlin" && ctx.language !== "csharp") return [];
  return (ctx.types ?? [])
    .filter((type) => type.kind === undefined || type.kind === "class" || type.kind === "record")
    .map((type) => ({ name: type.name, bases: (type.baseTypes ?? []).map(simpleName), line: type.location.startLine }));
}

/** A declaration starts at the annotation, attribute or decorator lines right above its head line. */
function declarationStart(lines: readonly string[], line: number): number {
  let start = line;
  while (start > 1) {
    const above = (lines[start - 2] ?? "").trim();
    if (!above.startsWith("@") && !above.startsWith("[")) break;
    start -= 1;
  }
  return start;
}

function indentOf(raw: string): number {
  let n = 0;
  while (n < raw.length && (raw[n] === " " || raw[n] === "\t")) n += 1;
  return n;
}

/** Last line of the class whose head is on `line`: the indented block (Python) or the matching brace. */
function classBodyEnd(ctx: PatternContext, lines: readonly string[], line: number): number {
  const head = line - 1;
  if (ctx.language === "python") {
    const indent = indentOf(lines[head] ?? "");
    let end = head;
    for (let i = head + 1; i < lines.length; i += 1) {
      const raw = lines[i]!;
      if (!raw.trim()) continue;
      if (indentOf(raw) <= indent) break;
      end = i;
    }
    return end + 1;
  }
  let depth = 0;
  let opened = false;
  for (let i = head; i < lines.length; i += 1) {
    for (const ch of lines[i]!) {
      if (ch === "{") {
        depth += 1;
        opened = true;
      } else if (ch === "}") {
        depth -= 1;
      }
    }
    if (opened && depth <= 0) return i + 1;
  }
  return line;
}

/**
 * Auth evidence inside a strategy class (a bearer header read, a password check) is that class's auth service, as the
 * bcrypt calls of a Rails model are its model's (components round 2): the finding takes the class's instance.
 */
export function joinStrategyClassMembers(ctx: PatternContext, strategies: readonly RawFinding[], findings: RawFinding[]): void {
  if (strategies.length === 0) return;
  const lines = (ctx.file.content ?? "").split("\n");
  const spans = strategies.map((strategy) => ({
    strategy,
    start: strategy.location.endLine ?? strategy.location.startLine,
    end: classBodyEnd(ctx, lines, strategy.location.endLine ?? strategy.location.startLine),
  }));
  for (const finding of findings) {
    if (finding.pattern !== "auth_middleware" || finding.location.filePath !== ctx.file.path) continue;
    if (finding.properties?.[INSTANCE_KEY_PROPERTY] !== undefined) continue;
    const line = finding.location.startLine;
    const span = spans.find((s) => line > s.start && line <= s.end);
    if (!span) continue;
    finding.properties = {
      ...(finding.properties ?? {}),
      [INSTANCE_KEY_PROPERTY]: span.strategy.properties?.[INSTANCE_KEY_PROPERTY],
      [INSTANCE_NAME_PROPERTY]: span.strategy.properties?.[INSTANCE_NAME_PROPERTY],
    };
  }
}

export function detectAuthExtensionClasses(ctx: PatternContext): RawFinding[] {
  const classes = declaredClasses(ctx);
  if (classes.length === 0) return [];
  const lines = (ctx.file.content ?? "").split("\n");
  const findings: RawFinding[] = [];
  for (const declared of classes) {
    const { value: base, ruleIds } = traceRules(() =>
      declared.bases.find((candidate) => detectorSignals().has(candidate, "auth_extension_point_base")),
    );
    if (!base) continue;
    findings.push({
      pattern: "auth_middleware",
      name: declared.name,
      confidence: 0.85,
      location: {
        filePath: ctx.file.path,
        startLine: declarationStart(lines, declared.line),
        endLine: declared.line,
        code: (lines[declared.line - 1] ?? "").trim(),
      },
      ...ruleIdField(ruleIds),
      properties: {
        strategy: FRAMEWORK_EXTENSION_STRATEGY,
        extensionPoint: base,
        ...instanceProperties({ key: `${ctx.file.path}#${declared.name}`, name: declared.name }),
      },
    });
  }
  return findings;
}
