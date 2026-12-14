import type { RawFinding } from "../../core/types/detection";
import { wordsOfName } from "../../classifier/api-group";
import { ruleIdField } from "../../rules/provenance";
import { traceRules } from "../../rules/trace";
import type { PatternContext } from "../engine";
import { detectorSignals } from "./detector-signals";
import { pythonModuleIndexGeneration, repoSourceFiles } from "./source-module-index";

/**
 * Rails mailers and Noticed notifiers are services (components round 5): a class that extends ActionMailer::Base or
 * a Noticed base, directly or through the application's own base class (`ApplicationMailer`, `BaseNotifier`), sends
 * messages to people. Each such class is one `asset:service`, located at its declaration. The bases are the
 * `ruby_service_base` signal of patterns/detector-signals.rules.yaml; the class hierarchy is read from every Ruby
 * file of the scan, because the application's base class lives in another file.
 */
let cachedGeneration = -1;
let cachedBases = new Map<string, string>();

function simpleName(name: string): string {
  const cut = name.lastIndexOf("::");
  return cut >= 0 ? name.slice(cut + 2) : name;
}

function declaredClass(text: string): { name: string; base: string } | undefined {
  if (!text.includes("class ")) return undefined;
  const name = detectorSignals().value(text, "ruby_class_declaration_name");
  const base = detectorSignals().value(text, "ruby_class_declaration_base");
  return name && base ? { name, base } : undefined;
}

/** The superclass of every Ruby class of the scan, by simple class name. */
function superclasses(): Map<string, string> {
  const generation = pythonModuleIndexGeneration();
  if (generation === cachedGeneration) return cachedBases;
  const bases = new Map<string, string>();
  for (const file of repoSourceFiles()) {
    if (file.language !== "ruby") continue;
    for (const line of (file.content ?? "").split("\n")) {
      const declared = declaredClass(line.trim());
      if (declared && !bases.has(simpleName(declared.name))) bases.set(simpleName(declared.name), declared.base);
    }
  }
  cachedGeneration = generation;
  cachedBases = bases;
  return bases;
}

/** The service base that `base` reaches through the class hierarchy, or undefined. */
function serviceBaseOf(base: string, bases: Map<string, string>, file: Map<string, string>): string | undefined {
  const seen = new Set<string>();
  let current: string | undefined = base;
  while (current !== undefined && !seen.has(current)) {
    if (detectorSignals().has(current, "ruby_service_base")) return current;
    seen.add(current);
    current = file.get(simpleName(current)) ?? bases.get(simpleName(current));
  }
  return undefined;
}

export function detectRubyServiceClasses(ctx: PatternContext): RawFinding[] {
  if (ctx.language !== "ruby") return [];
  const lines = (ctx.file.content ?? "").split("\n");
  const declaredHere = new Map<string, string>();
  const declarations: Array<{ index: number; name: string; base: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const declared = declaredClass(lines[i]!.trim());
    if (!declared) continue;
    declaredHere.set(simpleName(declared.name), declared.base);
    declarations.push({ index: i, ...declared });
  }
  if (declarations.length === 0) return [];
  const bases = superclasses();
  const findings: RawFinding[] = [];
  for (const declaration of declarations) {
    const { value: serviceBase, ruleIds } = traceRules(() => serviceBaseOf(declaration.base, bases, declaredHere));
    if (!serviceBase) continue;
    findings.push({
      pattern: "auth_middleware",
      name: wordsOfName(declaration.name).join(" "),
      confidence: 0.85,
      location: {
        filePath: ctx.file.path,
        startLine: declaration.index + 1,
        endLine: declaration.index + 1,
        code: lines[declaration.index]!.trim(),
      },
      ...ruleIdField(ruleIds),
      properties: { framework: "rails", componentSubType: "service", serviceBase },
    });
  }
  return findings;
}
