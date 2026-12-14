/**
 * Hosts that reach a request through a hop (DATAP-1031, round 4).
 *
 * Two shapes that the literal and constant readers of external-hosts.ts do not follow:
 *
 * 1. A host handed to a client class. `CheckerClient(host=settings.CHECKER_HOST)` in one file and
 *    `requests.post(self.host + "/v1/reports")` in the class file: the class stores the argument in an attribute
 *    (`self.host = host`) and the request uses the attribute. The request line reports the host, with the
 *    host resolved from the constructions of the class across the repository.
 * 2. A generated SOAP client. The generated class (`checkVatPortTypeClient`) holds the endpoint address; the code
 *    that constructs it (`new EuropaCheckVatService.checkVatPortTypeClient()`) sends the request. The construction
 *    line reports the host.
 *
 * What a class definition, a constructor, an attribute assignment, a construction or an endpoint address looks like is
 * in patterns/external-hosts.rules.yaml. This file reads the rule matches and joins them across files.
 */
import { getRuleEngine } from "../../rules";
import { pythonModuleIndexGeneration, repoSourceFiles } from "./source-module-index";

export interface HopHit {
  line: number;
  url: string;
  path: string;
  name: string;
  ruleId: string;
}

/** The address a constant or a literal stands for. */
export interface ResolvedUrl {
  url: string;
  path: string;
  ruleId: string;
}

/** Looks up a constant of the repository by name, for the language of the file that reads it. */
export type ConstantResolver = (name: string, language: string) => ResolvedUrl | undefined;

function pack() {
  return getRuleEngine().pack("external-hosts", "external_host");
}

interface Construction {
  file: string;
  language: string;
  line: number;
  name: string;
  args: string;
}

const LANGUAGE_FAMILIES: ReadonlyArray<ReadonlySet<string>> = [
  new Set(["python"]),
  new Set(["typescript", "javascript"]),
  new Set(["ruby"]),
  new Set(["php"]),
  new Set(["csharp"]),
  new Set(["java", "kotlin", "jvm"]),
];

function sameFamily(a: string, b: string): boolean {
  return a === b || LANGUAGE_FAMILIES.some((family) => family.has(a) && family.has(b));
}

/** The constructions (`Name(args)`, `new Name(args)`, `Name.new(args)`) of the names in `wanted`, in the files of one language family. */
function constructionsOf(wanted: ReadonlySet<string>, language: string): Construction[] {
  if (wanted.size === 0) return [];
  const rules = pack();
  const found: Construction[] = [];
  for (const file of repoSourceFiles()) {
    if (!sameFamily(file.language, language) || typeof file.content !== "string") continue;
    if (![...wanted].some((name) => file.content.includes(name))) continue;
    const lines = file.content.split("\n");
    const indexes = lines.flatMap((line, index) => ([...wanted].some((name) => line.includes(name)) ? [index] : []));
    for (const match of rules.matchLines({ path: file.path, lines }, { language: file.language, indexes, filter: (rule) => rule.outcome.role === "construction" })) {
      if (match.outcome.role !== "construction" || !wanted.has(match.outcome.name)) continue;
      found.push({ file: file.path, language: file.language, line: match.evidence.startLine, name: match.outcome.name, args: match.outcome.args });
    }
  }
  return found;
}

/** The argument list of a call, split at the commas that are not inside brackets or quotes. */
function splitArguments(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const char of args) {
    if (quote) {
      if (char === quote) quote = "";
      current += char;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
      current += char;
    } else if (char === "(" || char === "[" || char === "{") {
      depth += 1;
      current += char;
    } else if (char === ")" || char === "]" || char === "}") {
      depth -= 1;
      current += char;
    } else if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}

/** The names of a parameter list, in order, without `self`, types, defaults and modifiers. */
function parameterNames(params: string): string[] {
  return splitArguments(params).flatMap((raw) => {
    const [name] = /^(?:(?:public|private|protected|readonly|final)\s+)*[*&$@]*(\w+)/.exec(raw.trim())?.slice(1) ?? [];
    return name === undefined || name === "self" || name === "cls" ? [] : [name];
  });
}

/** The argument of a construction that stands for the parameter: by keyword (`host=x`, `host: x`), else by position. */
function argumentFor(args: string, param: string, params: readonly string[]): string | undefined {
  const parts = splitArguments(args);
  for (const part of parts) {
    const keyword = /^(\w+)\s*[=:]\s*([^=].*)$/.exec(part);
    if (keyword && keyword[1] === param) return keyword[2].trim();
  }
  const index = params.indexOf(param);
  const positional = parts[index];
  return index >= 0 && positional !== undefined && !/^\w+\s*[=:](?!=)/.test(positional) ? positional : undefined;
}

/** The URL a constructor argument stands for: a literal URL, or a constant of the repository (a settings read, a capitalised name). */
function resolveArgument(expression: string, language: string, resolve: ConstantResolver): ResolvedUrl | undefined {
  const rules = pack();
  const [literal] = rules.matchString(expression, { filter: (rule) => rule.outcome.role === "config_url_value" });
  if (literal && literal.outcome.role === "config_url_value") return { url: literal.outcome.url, path: literal.outcome.path, ruleId: literal.rule.id };
  const [setting] = rules.matchString(expression, { filter: (rule) => rule.outcome.role === "settings_read" });
  return setting && setting.outcome.role === "settings_read" ? resolve(setting.outcome.name, language) : undefined;
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

interface ClassFacts {
  className: string;
  attribute: string;
  param: string;
  params: string[];
  useLines: Array<{ line: number; path: string; ruleId: string }>;
}

/** The classes of a file that store a constructor parameter in an attribute and use the attribute as the start of a request URL. */
function attributeClasses(path: string, language: string, lines: readonly string[]): ClassFacts[] {
  const rules = pack();
  const read = (role: string) => rules.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === role });
  const uses = read("attribute_url_use");
  if (uses.length === 0) return [];
  const assignments = read("attribute_assignment");
  const classes = read("class_definition");
  const constructors = read("constructor_params");
  if (assignments.length === 0 || classes.length === 0 || constructors.length === 0) return [];
  const before = <T extends { evidence: { startLine: number } }>(items: T[], line: number): T | undefined =>
    [...items].reverse().find((item) => item.evidence.startLine <= line);
  const indentOf = (text: string): number => text.length - text.trimStart().length;
  /**
   * The class that a line belongs to: the nearest class above it that has not closed. A class closes at a later line that is not
   * indented deeper than the class line (`end`, `}`, a dedented statement), so a nested class (an error class) does not own the
   * lines that follow it in the outer class.
   */
  const enclosing = (line: number): (typeof classes)[number] | undefined =>
    [...classes].reverse().find((candidate) => {
      const start = candidate.evidence.startLine;
      if (start > line) return false;
      const indent = indentOf(lines[start - 1] ?? "");
      for (let at = start; at < line - 1; at += 1) {
        const text = lines[at] ?? "";
        if (text.trim() !== "" && indentOf(text) <= indent) return false;
      }
      return true;
    });
  const facts = new Map<string, ClassFacts>();
  for (const use of uses) {
    if (use.outcome.role !== "attribute_url_use") continue;
    const owner = enclosing(use.evidence.startLine);
    if (!owner || owner.outcome.role !== "class_definition") continue;
    const attribute = use.outcome.attribute;
    const assignment = assignments.find(
      (candidate) =>
        candidate.outcome.role === "attribute_assignment" &&
        candidate.outcome.attribute === attribute &&
        enclosing(candidate.evidence.startLine) === owner,
    );
    if (!assignment || assignment.outcome.role !== "attribute_assignment") continue;
    const constructor = before(constructors, assignment.evidence.startLine);
    if (!constructor || constructor.outcome.role !== "constructor_params" || constructor.evidence.startLine < owner.evidence.startLine) continue;
    const key = `${owner.outcome.name}\u0000${use.outcome.attribute}`;
    const entry = facts.get(key) ?? {
      className: owner.outcome.name,
      attribute: use.outcome.attribute,
      param: assignment.outcome.param,
      params: parameterNames(constructor.outcome.params),
      useLines: [],
    };
    entry.useLines.push({ line: use.evidence.startLine, path: use.outcome.path, ruleId: use.ruleId });
    facts.set(key, entry);
  }
  return [...facts.values()];
}

/**
 * Hits at the request lines of client classes whose host is handed in by their constructors. A class counts when its
 * constructions in the repository resolve to one host.
 */
export function clientAttributeHits(path: string, language: string, content: string, resolve: ConstantResolver): HopHit[] {
  const lines = content.split("\n");
  const classes = attributeClasses(path, language, lines);
  if (classes.length === 0) return [];
  const hits: HopHit[] = [];
  for (const fact of classes) {
    const resolved = new Map<string, ResolvedUrl>();
    for (const construction of constructionsOf(new Set([fact.className]), language)) {
      if (construction.file === path) continue;
      const expression = argumentFor(construction.args, fact.param, fact.params);
      const found = expression === undefined ? undefined : resolveArgument(expression, construction.language, resolve);
      if (found) resolved.set(hostOfUrl(found.url), found);
    }
    if (resolved.size !== 1) continue;
    const [target] = [...resolved.values()];
    for (const use of fact.useLines) hits.push({ line: use.line, url: target.url, path: target.path, name: fact.attribute, ruleId: use.ruleId });
  }
  return hits;
}

interface SoapClient {
  file: string;
  url: string;
  path: string;
  ruleId: string;
}

let soapCache: { generation: number; byClass: Map<string, SoapClient[]> } | undefined;

/** The generated SOAP client classes of the repository, by class name: a file with one client class and one endpoint address. */
function soapClients(): Map<string, SoapClient[]> {
  const generation = pythonModuleIndexGeneration();
  if (soapCache?.generation === generation) return soapCache.byClass;
  const byClass = new Map<string, SoapClient[]>();
  const rules = pack();
  for (const file of repoSourceFiles()) {
    if (typeof file.content !== "string" || !file.content.includes("://")) continue;
    const lines = file.content.split("\n");
    const urlLines = lines.flatMap((line, index) => (line.includes("://") ? [index] : []));
    const endpoints = rules.matchLines({ path: file.path, lines }, { language: file.language, indexes: urlLines, filter: (rule) => rule.outcome.role === "soap_endpoint" });
    if (endpoints.length === 0) continue;
    const classes = rules.matchLines({ path: file.path, lines }, { language: file.language, filter: (rule) => rule.outcome.role === "soap_client_class" });
    const names = new Set(classes.map((match) => (match.outcome.role === "soap_client_class" ? match.outcome.name : "")));
    const hosts = new Set(endpoints.map((match) => (match.outcome.role === "soap_endpoint" ? hostOfUrl(match.outcome.url) : "")));
    if (names.size !== 1 || hosts.size !== 1) continue;
    const [endpoint] = endpoints;
    if (endpoint.outcome.role !== "soap_endpoint") continue;
    const [name] = [...names];
    const list = byClass.get(name) ?? [];
    list.push({ file: file.path, url: endpoint.outcome.url, path: endpoint.outcome.path, ruleId: endpoint.ruleId });
    byClass.set(name, list);
  }
  soapCache = { generation, byClass };
  return byClass;
}

/** Hits at the lines that construct a generated SOAP client of another file, which sends its requests to the endpoint address it holds. */
export function soapClientUseHits(path: string, language: string, content: string): HopHit[] {
  const classes = soapClients();
  if (classes.size === 0) return [];
  const wanted = new Set([...classes.keys()].filter((name) => content.includes(name)));
  if (wanted.size === 0) return [];
  const lines = content.split("\n");
  const indexes = lines.flatMap((line, index) => ([...wanted].some((name) => line.includes(name)) ? [index] : []));
  const hits: HopHit[] = [];
  for (const match of pack().matchLines({ path, lines }, { language, indexes, filter: (rule) => rule.outcome.role === "construction" })) {
    if (match.outcome.role !== "construction" || !wanted.has(match.outcome.name)) continue;
    const definitions = (classes.get(match.outcome.name) ?? []).filter((definition) => definition.file !== path);
    if (new Set(definitions.map((definition) => hostOfUrl(definition.url))).size !== 1) continue;
    const [definition] = definitions;
    hits.push({ line: match.evidence.startLine, url: definition.url, path: definition.path, name: match.outcome.name, ruleId: definition.ruleId });
  }
  return hits;
}
