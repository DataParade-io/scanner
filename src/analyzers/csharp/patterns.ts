import type { RawFinding } from "../../core/types/detection";
import { getRuleEngine } from "../../rules";
import { matchPatterns, type ImportLike } from "../../patterns/engine";
import type {
  CSharpAttributeEntry,
  CSharpCompilationUnitModel,
} from "./parser";

/**
 * Represent a `using` as a language-agnostic import. The shared third-party
 * catalog matches lowercase fragments (`stripe`, `sendgrid`), while .NET
 * namespaces are PascalCase, so the lowercased forms are carried alongside.
 */
export function usingEntryToImport(entry: {
  namespace: string;
  location: { startLine: number; endLine: number };
}): ImportLike {
  const namespaceName = entry.namespace;
  const segments = namespaceName.split(".").filter(Boolean);
  const names = Array.from(
    new Set([
      namespaceName,
      namespaceName.toLowerCase(),
      ...segments,
      ...segments.map((segment) => segment.toLowerCase()),
    ]),
  ).filter(Boolean);

  return {
    module: namespaceName,
    names,
    moduleForms: names,
    startLine: entry.location.startLine,
    endLine: entry.location.endLine,
  };
}

function usingsAsImports(model: CSharpCompilationUnitModel): ImportLike[] {
  return model.usings.map((entry) => usingEntryToImport(entry));
}

/** Attributes are carried as decorator strings: both `HttpGet("x")` and `HttpGet`. */
function attributesAsDecorators(attributes: CSharpAttributeEntry[]): string[] {
  const decorators = new Set<string>();
  for (const attribute of attributes) {
    decorators.add(attribute.raw);
    decorators.add(attribute.name);
  }
  return Array.from(decorators);
}

/**
 * Types that the file names with their whole namespace (`Google.Cloud.Translation.V2.TranslationClient`) stand for the import
 * that a `using` would make. What counts as such a name is a rule of the external-hosts pack.
 */
function qualifiedReferencesAsImports(model: CSharpCompilationUnitModel): ImportLike[] {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const lines = model.strippedContent.split("\n");
  const found: ImportLike[] = [];
  for (const match of pack.matchLines({ path: model.file.path, lines }, { language: "csharp", filter: (rule) => rule.outcome.role === "qualified_reference" })) {
    if (match.outcome.role !== "qualified_reference") continue;
    const line = match.evidence.startLine;
    found.push(usingEntryToImport({ namespace: match.outcome.name, location: { startLine: line, endLine: line } }));
  }
  return found;
}

export function detectCSharpPatternsFromModel(
  model: CSharpCompilationUnitModel,
  projectGlobalImports: ImportLike[] = [],
): RawFinding[] {
  const imports = usingsAsImports(model);
  imports.push(...qualifiedReferencesAsImports(model));
  for (const extra of projectGlobalImports) {
    if (!imports.some((imp) => imp.module === extra.module)) {
      imports.push(extra);
    }
  }

  return matchPatterns({
    language: "csharp",
    file: model.file,
    normalizedPath: model.normalizedPath,
    strippedContent: model.strippedContent,
    imports,
    functions: model.methods.map((method) => ({
      name: method.name,
      decorators: attributesAsDecorators(method.attributes),
      location: method.location,
    })),
    types: model.types.map((type) => ({
      name: type.name,
      kind: type.kind,
      baseTypes: type.baseTypes,
      decorators: attributesAsDecorators(type.attributes),
      location: type.location,
    })),
    moduleLevelCalls: model.calls.map((call) => ({
      callee: call.callee,
      argumentsSnippet: call.argumentsSnippet,
      location: call.location,
    })),
  });
}
