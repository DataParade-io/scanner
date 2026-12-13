import type { RawFinding } from "../../core/types/detection";
import { matchPatterns, type ImportLike } from "../../patterns/engine";
import type { RubySourceFileModel } from "./parser";

/**
 * The import list of the engine: the requires, then the constants the code uses. A constant reaches
 * the import rules as `ruby-const:` and its path (`ruby-const:Twilio::REST::Client`), so a rule can
 * name the gem that defines it.
 */
function importsForEngine(model: RubySourceFileModel): ImportLike[] {
  const constants = model.constants.map((entry) => ({
    module: `${RUBY_CONSTANT_PREFIX}${entry.path}`,
    names: [entry.path],
    startLine: entry.location.startLine,
    endLine: entry.location.endLine,
  }));
  return [...requireImports(model), ...constants];
}

export const RUBY_CONSTANT_PREFIX = "ruby-const:";

function requireImports(model: RubySourceFileModel): ImportLike[] {
  return model.requires.map((entry) => {
    const importPath = entry.path;
    const segments = importPath.split(/[/\\]/).filter(Boolean);
    const names = Array.from(
      new Set([importPath, ...segments, pathBasename(importPath)]),
    ).filter(Boolean);

    return {
      module: importPath,
      names,
      moduleForms: [...segments, pathBasename(importPath)].filter(Boolean),
      startLine: entry.location.startLine,
      endLine: entry.location.endLine,
    };
  });
}

function pathBasename(p: string): string {
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1] ?? p;
}

export function detectRubyPatternsFromModel(
  model: RubySourceFileModel,
): RawFinding[] {
  return matchPatterns({
    language: "ruby",
    file: model.file,
    normalizedPath: model.normalizedPath,
    strippedContent: model.strippedContent,
    imports: importsForEngine(model),
    functions: model.methods.map((fn) => ({
      name: fn.name,
      decorators: [],
      location: fn.location,
    })),
    types: model.classes.map((type) => ({
      name: type.name,
      kind: type.kind,
      baseTypes: type.baseType ? [type.baseType] : [],
      decorators: [],
      location: type.location,
    })),
    moduleLevelCalls: model.calls.map((call) => ({
      callee: call.callee,
      argumentsSnippet: call.argumentsSnippet,
      location: call.location,
    })),
  });
}
