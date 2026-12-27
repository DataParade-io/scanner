import type { FileInfo } from "../core/types/file";
import { getRuleEngine } from "../rules";
import { normalizeProjectPath } from "./import-graph";
import { flowStructure } from "./transformation-patterns";

/**
 * Queries that start at a method of the repository's own Eloquent model.
 *
 * A Laravel model gives its queries names: a local scope (`scopePublished` is called as
 * `Article::published()`) or a static finder (`Thread::feedQuery()`). The framework rules cannot know
 * these names, so they are read from the code. A static finder counts only when its body makes a
 * query or calls another finder of the models. The syntax is in patterns/eloquent-models.rules.yaml.
 */

interface PhpFacts {
  path: string;
  lines: string[];
  /** 0-based line index of each function header to its name. */
  headers: Array<{ index: number; name: string }>;
  staticFinders: Map<number, string>;
}

function pack() {
  return getRuleEngine().pack("eloquent-models", "span_signal");
}

function valuesIn(text: string, signal: string): string[] {
  return pack()
    .matchAll(text, { language: "php", filter: (rule) => rule.outcome.signal === signal })
    .flatMap((hit) => (hit.outcome.value === undefined ? [] : [hit.outcome.value]));
}

/** `Published` of `scopePublished` is called as `published`. */
function lowerFirst(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** The model classes of the repository: those that extend a framework model, and those that extend one of these. */
function modelClasses(parents: Map<string, string>): Set<string> {
  const models = new Set<string>();
  for (let added = true; added; ) {
    added = false;
    for (const [name, parent] of parents) {
      if (models.has(name) || !(models.has(parent) || valuesIn(parent, "eloquent_base_class").length > 0)) continue;
      models.add(name);
      added = true;
    }
  }
  return models;
}

/** For each PHP file under Laravel, the 0-based lines that query through a named method of a model. */
export function buildEloquentModelCalls(
  files: readonly FileInfo[],
  options: { frameworksOf: (filePath: string) => string[]; isTestFile: (filePath: string) => boolean; isCommentLine: (line: string) => boolean },
): (filePath: string) => ReadonlySet<number> {
  const none: ReadonlySet<number> = new Set();
  const facts: PhpFacts[] = [];
  const parents = new Map<string, string>();
  const queryMethods = new Set<string>();
  for (const file of files) {
    if (file.language !== "php" || typeof file.content !== "string" || options.isTestFile(file.path)) continue;
    if (!options.frameworksOf(file.path).includes("laravel")) continue;
    const fact: PhpFacts = { path: file.path, lines: file.content.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line)), headers: [], staticFinders: new Map() };
    fact.lines.forEach((line, index) => {
      if (line.includes("class ")) {
        for (const pair of valuesIn(line, "class_extends")) parents.set(pair.slice(0, pair.indexOf(":")), pair.slice(pair.indexOf(":") + 1));
      }
      if (!line.includes("function ")) return;
      const name = valuesIn(line, "function_header")[0];
      if (name === undefined) return;
      fact.headers.push({ index, name });
      for (const scope of valuesIn(line, "local_scope")) queryMethods.add(lowerFirst(scope));
      if (valuesIn(line, "static_function").length > 0) fact.staticFinders.set(index, name);
    });
    facts.push(fact);
  }
  const models = modelClasses(parents);
  if (models.size === 0) return () => none;

  // Static finders, until no finder is added: a finder can call another one.
  const bodies = facts.flatMap((fact) => {
    if (fact.staticFinders.size === 0) return [];
    const queries = flowStructure().linesWith(fact.lines, "orm_query_call", "php", ["laravel"]);
    return fact.headers.flatMap(({ index, name }, position) => {
      if (!fact.staticFinders.has(index)) return [];
      const end = fact.headers[position + 1]?.index ?? fact.lines.length;
      const makesQuery = [...queries.keys()].some((line) => line > index && line < end);
      return [{ name, makesQuery, calls: valuesIn(fact.lines.slice(index + 1, end).join("\n"), "own_static_call") }];
    });
  });
  for (let added = true; added; ) {
    added = false;
    for (const body of bodies) {
      if (queryMethods.has(body.name) || !(body.makesQuery || body.calls.some((call) => queryMethods.has(call)))) continue;
      queryMethods.add(body.name);
      added = true;
    }
  }

  const byFile = new Map<string, Set<number>>();
  for (const fact of facts) {
    const calls = new Set<number>();
    fact.lines.forEach((line, index) => {
      if (!line.includes("::") || options.isCommentLine(line)) return;
      const found = valuesIn(line, "static_call").some((call) => {
        const split = call.indexOf(":");
        return models.has(call.slice(0, split)) && queryMethods.has(call.slice(split + 1));
      });
      if (found) calls.add(index);
    });
    if (calls.size > 0) byFile.set(normalizeProjectPath(fact.path), calls);
  }
  return (filePath) => byFile.get(normalizeProjectPath(filePath)) ?? none;
}
