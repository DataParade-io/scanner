import type { FileInfo } from "../core/types/file";
import { getRuleEngine } from "../rules";
import { normalizeProjectPath } from "./import-graph";
import { signalsOf } from "./rule-signals";
import { flowStructure } from "./transformation-patterns";

/**
 * Calls into the repository's own data-access classes (DATAP-1040, data flows round G).
 *
 * A class whose methods make data-access calls (a store, repository, DAO, manager or cache-service
 * class) is a store wrapper. A call to one of its methods from other code is a data-access call to
 * the store, at the line of the call: the owner's convention is one flow per call site, and the
 * wrapper's own inner call is a flow of its own, at its own line.
 *
 * The mechanism reads the code structure only. A class is a store wrapper when the rules that find
 * data-access calls (`orm_query_call`) fire inside one of its methods. A call is a wrapper call when
 * its receiver is a name that the code declares with the wrapper's type (or an interface or base it
 * implements) or is the type itself, and the method is one of the wrapper's data-access methods.
 * No type name is listed anywhere. The declaration, typing and call syntax are rules in
 * patterns/flow-wrappers.rules.yaml.
 */

/** The lines of one method that makes data-access calls, and the data-access methods it calls. */
export interface MethodRegion {
  filePath: string;
  /** 1-based first and last line of the method. */
  startLine: number;
  endLine: number;
  /** Keys (`Type.method`) of the data-access methods of the same class that it calls. */
  callees: Set<string>;
  /** The store kind that the method's own calls reach, when it is not the database (`cache`). */
  store?: string;
}

interface StoreWrapper {
  typeName: string;
  /** The type and the interfaces or bases it names. */
  names: Set<string>;
  /** Methods whose body makes a data-access call, with the lines of each. */
  methods: Map<string, MethodRegion[]>;
}

interface FileFacts {
  file: FileInfo;
  lines: string[];
  language: string;
  /** 0-based line index to the name of the type that the line declares. */
  types: Map<number, string>;
  supertypes: Map<number, string[]>;
  /** 0-based line index to the method that the line declares (`Type.method` or `method`). */
  methods: Map<number, string>;
}

const DATA_ACCESS = "database_query";

function pack() {
  return getRuleEngine().pack("flow-wrappers", "span_signal");
}

function readFacts(file: FileInfo): FileFacts {
  const lines = file.content.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  const language = file.language ?? "";
  const facts: FileFacts = { file, lines, language, types: new Map(), supertypes: new Map(), methods: new Map() };
  const signals = new Set(["type_declaration", "type_supertype", "method_declaration"]);
  for (const match of pack().matchLines({ path: file.path, lines }, { language, filter: (rule) => signals.has(rule.outcome.signal) })) {
    const index = match.evidence.startLine - 1;
    const value = match.outcome.value;
    if (value === undefined) continue;
    if (match.outcome.signal === "type_declaration") facts.types.set(index, value);
    else if (match.outcome.signal === "method_declaration") facts.methods.set(index, value);
    else facts.supertypes.set(index, [...(facts.supertypes.get(index) ?? []), value]);
  }
  return facts;
}

/** Values of one span signal on one line, in the order of the line. */
function valuesOnLine(line: string, language: string, signal: string): string[] {
  return pack()
    .matchAll(line, { language, filter: (rule) => rule.outcome.signal === signal })
    .sort((left, right) => left.index - right.index)
    .flatMap((hit) => (hit.outcome.value === undefined ? [] : [hit.outcome.value]));
}

/** The largest of the ascending `lines` that is at or above `index`. */
function nearestAtOrAbove(lines: number[], index: number): number | undefined {
  let found: number | undefined;
  for (const line of lines) {
    if (line > index) break;
    found = line;
  }
  return found;
}

/** The type that a line belongs to: the nearest type declaration at or above it. */
function enclosingTypeAt(typeLines: number[], types: Map<number, string>, index: number): string | undefined {
  const found = nearestAtOrAbove(typeLines, index);
  return found === undefined ? undefined : types.get(found);
}

export interface WrapperCallIndex {
  /** 0-based lines of the file that call a data-access method of a store wrapper, with the regions of the methods called. */
  callsIn(filePath: string): Map<number, MethodRegion[]>;
  /**
   * The categories that the data-access flows inside the regions carry, and those of the
   * data-access methods that the regions call in turn. The caller says which categories the flows
   * at `filePath` between the two lines carry.
   */
  inheritedCategories(regions: MethodRegion[], categoriesIn: (filePath: string, startLine: number, endLine: number) => string[]): string[];
}

/**
 * For each file, the 0-based lines that call a data-access method of a store wrapper of the
 * repository, with the flow type (database_query). `isTestFile` skips test files.
 */
export function buildWrapperCallIndex(
  files: FileInfo[],
  options: {
    frameworksOf: (filePath: string) => string[];
    isTestFile: (filePath: string) => boolean;
    isCommentLine: (line: string) => boolean;
  },
): WrapperCallIndex {
  const none = new Map<number, MethodRegion[]>();
  const empty: WrapperCallIndex = { callsIn: () => none, inheritedCategories: () => [] };
  const facts: FileFacts[] = [];
  for (const file of files) {
    if (typeof file.content !== "string" || options.isTestFile(file.path)) continue;
    facts.push(readFacts(file));
  }

  // 1. Store wrappers: types with a method that makes a data-access call.
  const wrappers = new Map<string, StoreWrapper>();
  for (const fact of facts) {
    if (fact.methods.size === 0) continue;
    const frameworks = options.frameworksOf(fact.file.path);
    const calls = flowStructure().linesWith(fact.lines, "orm_query_call", fact.language, frameworks);
    const cacheCalls = flowStructure().linesWith(fact.lines, "cache_call", fact.language, frameworks);
    for (const index of cacheCalls.keys()) calls.set(index, DATA_ACCESS);
    if (calls.size === 0) continue;
    const typeLines = [...fact.types.keys()].sort((a, b) => a - b);
    const methodLines = [...fact.methods.keys()].sort((a, b) => a - b);
    for (const [index, flowType] of calls) {
      if (flowType !== DATA_ACCESS) continue;
      // The method that holds the call is the nearest method header above it, unless a type
      // header comes after that header (code between two types belongs to no method).
      const header = nearestAtOrAbove(methodLines, index);
      if (header === undefined) continue;
      const typeHeader = nearestAtOrAbove(typeLines, index);
      if (typeHeader !== undefined && typeHeader > header) continue;
      const method = fact.methods.get(header);
      if (!method) continue;
      let typeName: string | undefined;
      let methodName = method;
      const dot = method.indexOf(".");
      if (dot > 0) {
        typeName = method.slice(0, dot);
        methodName = method.slice(dot + 1);
      } else {
        typeName = enclosingTypeAt(typeLines, fact.types, header);
      }
      if (!typeName) continue;
      const wrapper = wrappers.get(typeName) ?? { typeName, names: new Set([typeName]), methods: new Map<string, MethodRegion[]>() };
      const regions = wrapper.methods.get(methodName) ?? [];
      // A method ends where the next method or type header begins.
      const next = [...methodLines, ...typeLines].filter((line) => line > header).sort((a, b) => a - b)[0];
      if (!regions.some((region) => region.startLine === header + 1)) {
        regions.push({
          filePath: fact.file.path,
          startLine: header + 1,
          endLine: next ?? fact.lines.length,
          callees: new Set<string>(),
          ...(cacheCalls.has(index) ? { store: "cache" } : {}),
        });
      }
      wrapper.methods.set(methodName, regions);
      wrappers.set(typeName, wrapper);
    }
  }
  if (wrappers.size === 0) return empty;

  // The interfaces and bases that a wrapper names are other names for it.
  for (const fact of facts) {
    for (const [index, typeName] of fact.types) {
      const wrapper = wrappers.get(typeName);
      if (wrapper) for (const name of fact.supertypes.get(index) ?? []) wrapper.names.add(name);
    }
  }
  // Layered code has many classes that reach a store through another class. Only a class that
  // plays the access role (by its own name or the name of an interface or base it implements) is
  // the wrapper of the store.
  const roleSignals = signalsOf("flow-wrappers");
  for (const [typeName, wrapper] of [...wrappers]) {
    if (![...wrapper.names].some((name) => roleSignals.has(name, "store_role_name"))) wrappers.delete(typeName);
  }
  if (wrappers.size === 0) return empty;
  const wrappersByName = new Map<string, StoreWrapper[]>();
  for (const wrapper of wrappers.values()) {
    for (const name of wrapper.names) addWrapper(wrappersByName, name, wrapper);
  }

  // 2. Names that the code declares with the type of a wrapper: fields, parameters, assignments.
  // A name is read in the file that declares it first, then in the files of the same directory
  // (a Go package, a Java package): a short name such as `s` means different types elsewhere.
  const wrappersOfReceiver = new Map<string, Set<StoreWrapper>>();
  const receiverKeys = (fact: FileFacts, name: string) => ({
    inFile: `${normalizeProjectPath(fact.file.path)}\t${name}`,
    inDirectory: `${directoryOf(fact.file.path)}\t${name}`,
  });
  const receiversFor = (fact: FileFacts, name: string): Set<StoreWrapper> | undefined => {
    const keys = receiverKeys(fact, name);
    return wrappersOfReceiver.get(keys.inFile) ?? wrappersOfReceiver.get(keys.inDirectory);
  };
  for (const fact of facts) {
    for (let index = 0; index < fact.lines.length; index += 1) {
      const line = fact.lines[index]!;
      if (options.isCommentLine(line)) continue;
      for (const member of valuesOnLine(line, fact.language, "typed_member")) {
        const split = member.lastIndexOf(":");
        if (split <= 0) continue;
        const found = wrappersByName.get(member.slice(split + 1));
        if (!found) continue;
        const keys = receiverKeys(fact, member.slice(0, split));
        for (const key of [keys.inFile, keys.inDirectory]) {
          const set = wrappersOfReceiver.get(key) ?? new Set<StoreWrapper>();
          for (const wrapper of found) set.add(wrapper);
          wrappersOfReceiver.set(key, set);
        }
      }
    }
  }

  // A method that calls a data-access method of its own class, through the receiver of the
  // method or through this or self, makes data-access calls too. Repeat until no method is added.
  const selfWord = (word: string) => signalsOf("flow-wrappers").has(word, "self_reference");
  const calledOwnMethods = (line: string, fact: FileFacts, wrapper: StoreWrapper): string[] => {
    const called = valuesOnLine(line, fact.language, "own_call");
    for (const call of valuesOnLine(line, fact.language, "member_call")) {
      const split = call.indexOf(".");
      const receiver = call.slice(0, split);
      if (selfWord(receiver) || receiversFor(fact, receiver)?.has(wrapper)) called.push(call.slice(split + 1));
    }
    return called;
  };
  for (let added = true; added; ) {
    added = false;
    for (const fact of facts) {
      const typeLines = [...fact.types.keys()].sort((a, b) => a - b);
      const methodLines = [...fact.methods.keys()].sort((a, b) => a - b);
      if (methodLines.length === 0) continue;
      for (let index = 0; index < fact.lines.length; index += 1) {
        const line = fact.lines[index]!;
        if (!line.includes("(") || options.isCommentLine(line) || fact.methods.has(index)) continue;
        const header = nearestAtOrAbove(methodLines, index);
        if (header === undefined) continue;
        const typeHeader = nearestAtOrAbove(typeLines, index);
        if (typeHeader !== undefined && typeHeader > header) continue;
        const method = fact.methods.get(header)!;
        const dot = method.indexOf(".");
        const owner = dot > 0 ? method.slice(0, dot) : enclosingTypeAt(typeLines, fact.types, header);
        const methodName = dot > 0 ? method.slice(dot + 1) : method;
        if (!owner) continue;
        // A base class shares its methods with the wrapper that extends it, so a method of the base
        // that calls a data-access method of the wrapper is a method of the wrapper too.
        const own = wrappers.get(owner);
        for (const wrapper of own ? [own] : wrappersByName.get(owner) ?? []) {
          if (wrapper.methods.get(methodName)?.some((region) => region.filePath === fact.file.path && region.startLine === header + 1)) continue;
          const called = calledOwnMethods(line, fact, wrapper).find((name) => wrapper.methods.has(name));
          if (called === undefined) continue;
          const regions = wrapper.methods.get(methodName) ?? [];
          const next = [...methodLines, ...typeLines].filter((candidate) => candidate > header).sort((a, b) => a - b)[0];
          const store = wrapper.methods.get(called)?.[0]?.store;
          regions.push({
            filePath: fact.file.path,
            startLine: header + 1,
            endLine: next ?? fact.lines.length,
            callees: new Set([`${wrapper.typeName}.${called}`]),
            ...(store ? { store } : {}),
          });
          wrapper.methods.set(methodName, regions);
          added = true;
        }
      }
    }
  }

  // 3. Calls on those names, or on the type itself, to a data-access method of the wrapper.
  const byFile = new Map<string, Map<number, MethodRegion[]>>();
  for (const fact of facts) {
    const typeLines = [...fact.types.keys()].sort((a, b) => a - b);
    let calls: Map<number, MethodRegion[]> | undefined;
    for (let index = 0; index < fact.lines.length; index += 1) {
      const line = fact.lines[index]!;
      if (!line.includes("(") || options.isCommentLine(line)) continue;
      if (fact.methods.has(index) || fact.types.has(index)) continue;
      for (const call of valuesOnLine(line, fact.language, "member_call")) {
        const dot = call.indexOf(".");
        const receiver = call.slice(0, dot);
        const method = call.slice(dot + 1);
        const candidates = new Set<StoreWrapper>([...(receiversFor(fact, receiver) ?? []), ...(wrappersByName.get(receiver) ?? [])]);
        const target = [...candidates].find((wrapper) => wrapper.methods.has(method));
        if (!target) continue;
        // Inside the wrapper itself a call is part of its own implementation.
        const owner = enclosingTypeAt(typeLines, fact.types, index);
        if (owner && target.names.has(owner)) continue;
        calls ??= new Map<number, MethodRegion[]>();
        calls.set(index, target.methods.get(method) ?? []);
        break;
      }
    }
    if (calls) byFile.set(normalizeProjectPath(fact.file.path), calls);
  }
  const regionsByKey = new Map<string, MethodRegion[]>();
  for (const wrapper of wrappers.values()) {
    for (const [method, regions] of wrapper.methods) regionsByKey.set(`${wrapper.typeName}.${method}`, regions);
  }
  return {
    callsIn: (filePath) => byFile.get(normalizeProjectPath(filePath)) ?? none,
    inheritedCategories(regions, categoriesIn) {
      const categories = new Set<string>();
      const seen = new Set<MethodRegion>();
      const visit = (region: MethodRegion): void => {
        if (seen.has(region)) return;
        seen.add(region);
        for (const category of categoriesIn(region.filePath, region.startLine, region.endLine)) categories.add(category);
        for (const callee of region.callees) for (const next of regionsByKey.get(callee) ?? []) visit(next);
      };
      for (const region of regions) visit(region);
      return [...categories].sort((a, b) => a.localeCompare(b));
    },
  };
}

function directoryOf(filePath: string): string {
  const path = normalizeProjectPath(filePath);
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(0, slash) : "";
}

function addWrapper(map: Map<string, StoreWrapper[]>, name: string, wrapper: StoreWrapper): void {
  const list = map.get(name) ?? [];
  list.push(wrapper);
  map.set(name, list);
}
