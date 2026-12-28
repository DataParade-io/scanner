import type { DetectedComponent } from "../core/types/component";
import type { DetectedDataFlow } from "../core/types/data-flow";
import type { FileInfo, SourceLocation } from "../core/types/file";
import { getRuleEngine } from "../rules";
import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import { argumentObjectText, chainedCallText, declarationText, typeIndexOf, type TypeIndex } from "./argument-object-categories";
import { resolveRequestReceiver } from "./data-access-endpoints";
import { REQUEST_INPUT_REASON } from "./dedupe";
import { collectDataCategories, enclosingScopeFinder } from "./intra-component-lineage";
import { sectionIdForFile } from "./source-resolution";

/**
 * Personal data that a person sends to the application (DATAP-1040).
 *
 * A handler that reads an email address from the body of a request receives it from a person. Each handler
 * with such a read is one flow, from the customer to the API that holds the handler. A handler whose input
 * names no personal data gets no flow: it says nothing about privacy, and an application has hundreds.
 * What reads a request in each language is in patterns/request-input.rules.yaml.
 */

const REQUEST_INPUT_CONFIDENCE = 0.7;
/** Reads that are at most this many lines apart belong to one handler. */
const NEIGHBOUR_LINES = 3;
/** Longest statement that is read, and how far above the read it can start, in lines. */
const MAX_STATEMENT_LINES = 60;
const MAX_LINES_BEFORE = 8;
const OPENERS = "([{";
const CLOSERS = ")]}";

interface Handler {
  scopeStart: number;
  scopeEnd: number;
  locations: SourceLocation[];
  /** The statements that read the request, with the declarations of what they read. */
  text: string;
}

/** The personal data that the input of a handler names. */
function inputCategories(text: string): string[] {
  const engine = getRuleEngine();
  const together = engine.pack("request-input-category", "data_category").matchAll(text).map((match) => match.outcome.category);
  // The fields of a form have the names of the fields of a record. A key of a person comes from the field names
  // alone: a handler that looks a user up by an email address receives the address, not the key.
  const fields = engine
    .pack("stored-record", "data_category")
    .matchAll(text, { filter: (rule) => rule.outcome.category !== "pd:UID" })
    .map((match) => match.outcome.category);
  return [...new Set([...collectDataCategories(text, ""), ...together, ...fields])].sort((a, b) => a.localeCompare(b));
}

/** Net number of the brackets that a line leaves open. */
function openBrackets(line: string, openers: string, closers: string): number {
  let depth = 0;
  for (const ch of line) {
    if (openers.includes(ch)) depth += 1;
    else if (closers.includes(ch)) depth -= 1;
  }
  return depth;
}

/**
 * First and last line (0-based) of the statement that reads the request on line `index`: back to the call or the
 * destructuring that holds the read, and on to the end of its argument list. A block (`{` at the end of a line)
 * is not a part of the statement.
 */
function statementRange(lines: readonly string[], index: number): { start: number; end: number } {
  let start = index;
  let open = openBrackets(lines[index]!.slice(0, lines[index]!.search("=") + 1 || undefined), OPENERS, CLOSERS);
  for (let i = index - 1, depth = Math.min(open, 0); i >= Math.max(0, index - MAX_LINES_BEFORE); i -= 1) {
    const line = lines[i]!.trimEnd();
    if (line.endsWith(";") || line === "" || (depth === 0 && line.endsWith("{"))) break;
    depth += openBrackets(line, OPENERS, CLOSERS);
    if (depth > 0 || (depth === 0 && open < 0)) {
      start = i;
      break;
    }
  }
  let end = index;
  open = 0;
  for (let i = start; i < Math.min(lines.length, start + MAX_STATEMENT_LINES); i += 1) {
    open += openBrackets(lines[i]!, "([", ")]");
    end = i;
    if (open <= 0 && i >= index) break;
  }
  return { start, end };
}

/** The declared fields of the schema or type that a statement reads the request into. */
function inputShapes(files: readonly FileInfo[], types: TypeIndex): { textOf: (statement: string, language: string) => string } {
  const pack = getRuleEngine().pack("request-input", "span_signal");
  const valuesOf = (text: string, signal: string, language: string): string[] =>
    pack.matchAll(text, { language, filter: (rule) => rule.outcome.signal === signal }).flatMap((hit) => hit.outcome.value ?? []);
  let schemas: Map<string, string[]> | undefined;
  const schemasOf = (name: string): string[] => {
    if (!schemas) {
      schemas = new Map();
      for (const file of files) {
        if (typeof file.content !== "string" || !file.content.includes("chema")) continue;
        const lines = file.content.split("\n");
        lines.forEach((line, index) => {
          for (const declared of valuesOf(line, "schema_declaration", file.language)) {
            schemas!.set(declared, [...(schemas!.get(declared) ?? []), declarationText(lines, index)]);
          }
        });
      }
    }
    return schemas.get(name) ?? [];
  };
  return {
    textOf: (statement, language) =>
      valuesOf(statement, "input_shape", language)
        .flatMap((name) => {
          const declared = [...schemasOf(name), ...types.declarations(name).map(({ lines, line }) => declarationText(lines, line))];
          // A name that is declared in several places does not say which fields are read.
          return declared.length === 1 ? declared : [];
        })
        .join("\n"),
  };
}

function sectionOf(component: DetectedComponent): string {
  const id = component.properties?.section_id;
  return typeof id === "string" ? id.trim() : "";
}

/** The person outside the organization that uses the section, or the one of the project. */
function customerOf(components: readonly DetectedComponent[], sectionId: string | undefined): DetectedComponent | undefined {
  const customers = components
    .filter((component) => component.type === "actor" && component.subType === "customer")
    .sort((left, right) => left.id.localeCompare(right.id));
  return customers.find((customer) => sectionId !== undefined && sectionOf(customer) === sectionId) ?? customers[0];
}

export function detectRequestInputFlows(
  files: FileInfo[],
  components: DetectedComponent[],
  startIndex: number,
  options: { sections?: ServiceSection[]; isTestFile: (filePath: string) => boolean; isCommentLine: (line: string) => boolean },
): { flows: DetectedDataFlow[]; nextIndex: number } {
  const flows: DetectedDataFlow[] = [];
  let nextIndex = startIndex;
  if (!components.some((component) => component.type === "actor" && component.subType === "customer")) return { flows, nextIndex };
  const pack = getRuleEngine().pack("request-input", "span_signal");
  const types = typeIndexOf(files);
  const shapes = inputShapes(files, types);

  for (const file of files) {
    if (options.isTestFile(file.path) || typeof file.content !== "string") continue;
    if (pack.matchAll(file.path, { language: file.language, filter: (rule) => rule.outcome.signal === "no_handler_file" }).length > 0) continue;
    const lines = file.content.split("\n");
    const reads = lines.flatMap((line, index) =>
      !options.isCommentLine(line) && pack.matchAll(line, { language: file.language, filter: (rule) => rule.outcome.signal === "request_input" }).length > 0 ? [index] : [],
    );
    if (reads.length === 0) continue;

    // One handler, one flow: reads in one function belong together, and so do reads on neighbouring lines (the
    // annotated parameters of one method, or code whose function header the scope finder does not read).
    const scopeOf = enclosingScopeFinder(lines);
    const handlers: Handler[] = [];
    for (const index of reads) {
      const range = statementRange(lines, index);
      const statement = [lines.slice(range.start, range.end + 1).join("\n"), chainedCallText(lines, index)].join("\n");
      const scope = scopeOf(index);
      const location = { filePath: file.path, startLine: range.start + 1, endLine: range.end + 1 };
      const text = [statement, argumentObjectText(lines, index, file.language, types), shapes.textOf(statement, file.language)].join("\n");
      const previous = handlers[handlers.length - 1];
      if (previous && (previous.scopeStart === scope.startLine || location.startLine - previous.locations[previous.locations.length - 1]!.endLine <= NEIGHBOUR_LINES)) {
        previous.locations.push(location);
        previous.text += `\n${text}`;
      } else {
        handlers.push({ scopeStart: scope.startLine, scopeEnd: scope.endLine, locations: [location], text });
      }
    }

    const sectionId = sectionIdForFile(options.sections, file.path);
    const customer = customerOf(components, sectionId);
    if (!customer) continue;
    for (const handler of handlers) {
      const categories = inputCategories(handler.text);
      if (categories.length === 0) continue;
      const first = handler.locations[0]!;
      const receiver = resolveRequestReceiver(components, {
        filePath: file.path,
        line: first.startLine,
        scopeStartLine: handler.scopeStart,
        scopeEndLine: handler.scopeEnd,
        sectionId,
      });
      if (!receiver) continue;
      nextIndex += 1;
      flows.push({
        id: `flow_${nextIndex}`,
        sourceComponentId: customer.id,
        targetComponentId: receiver.id,
        type: "api_call",
        confidence: REQUEST_INPUT_CONFIDENCE,
        sourceLocation: { ...first, code: lines[first.startLine - 1]!.trim() },
        ...(handler.locations.length > 1 ? { sourceLocations: handler.locations } : {}),
        dataCategories: categories,
        inheritedDataCategories: categories,
        targetScope: "local",
        targetScopeConfidence: "high",
        targetScopeReason: REQUEST_INPUT_REASON,
      });
    }
  }
  return { flows, nextIndex };
}
