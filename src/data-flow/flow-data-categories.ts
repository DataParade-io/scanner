/**
 * Observed data categories on flows between two components (DATAP-856).
 *
 * Intra-component lineage names the categories of the code at its evidence line. A flow
 * between two components gets them the same way, from the code that sends the data: for
 * each evidence location, the request window around the call (see flow-authentication.ts).
 * When the location is an SDK import, the calls are the lines that use what the import
 * binds, and each of their request windows is read. Comments, Python docstrings and the
 * lists of fields that the app removes before sending (a scrubber's denylist, a `before_send`
 * filter) are not read.
 *
 * An empty list means no category was seen. It does not mean the flow carries no data.
 */
import { getRuleEngine } from "../rules";
import { addRuleIds } from "../rules/provenance";
import { traceRules } from "../rules/trace";
import type { DetectedComponent } from "../core/types/component";
import type { DetectedDataFlow } from "../core/types/data-flow";
import { appendPropertyEvidence, type PropertyEvidenceRef } from "../classifier/property-evidence";
import type { FileInfo, SourceLocation } from "../core/types/file";
import {
  IMPORT_LINE,
  flowAuthenticationRules,
  locationsOf,
  requestWindow,
  type FlowAuthenticationRules,
} from "./flow-authentication";
import { docstringLines, importedNames } from "./flow-controls";
import { argumentObjectText, chainedCallText, typeIndexOf, type TypeIndex } from "./argument-object-categories";
import { collectDataCategories, isCommentLine, withArgumentObjectCategories } from "./intra-component-lineage";
import { carriedCredentialLines, isCredentialCategory } from "./carried-credentials";
import { linesListingRemovedFields } from "./removed-field-lists";

const removedFieldLinesByFileLines = new WeakMap<string[], Set<number>>();

function removedFieldLinesOf(lines: string[]): Set<number> {
  let removedFieldLines = removedFieldLinesByFileLines.get(lines);
  if (!removedFieldLines) {
    removedFieldLines = linesListingRemovedFields(lines);
    removedFieldLinesByFileLines.set(lines, removedFieldLines);
  }
  return removedFieldLines;
}

// A client bound to a name at module level (`writer = OpenAI(...)`, `const crm = axios.create(...)`)
// or on the instance (`self.client = httpx.Client(...)`). The data goes out where the name is used.
const MODULE_BINDING = /^(?:export\s+)?(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:await\s+)?(?:new\s+)?[\w$.]+\s*\(/;
const MEMBER_BINDING = /^\s*(?:self|this)\.([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:await\s+)?(?:new\s+)?[\w$.]+\s*\(/;

/** Lines (0-based) that use the client a binding line creates, or none when the line binds no client. */
function clientUseLines(lines: string[], index: number): number[] {
  const line = lines[index]!;
  const member = line.match(MEMBER_BINDING)?.[1];
  const name = member ?? line.match(MODULE_BINDING)?.[1];
  if (!name) return [];
  const escaped = name.replace(/\$/g, "\\$");
  const use = member ? new RegExp(`\\b(?:self|this)\\.${escaped}\\b`) : new RegExp(`\\b${escaped}\\b`);
  const out: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (i !== index && use.test(lines[i]!)) out.push(i);
  }
  return out;
}

/** The request window of a line, and of each line that uses the client the line binds. */
function addCallWindows(read: Set<number>, lines: string[], index: number, windowRules: FlowAuthenticationRules): void {
  for (const i of requestWindow(lines, index, windowRules)) read.add(i);
  for (const use of clientUseLines(lines, index)) {
    for (const i of requestWindow(lines, use, windowRules)) read.add(i);
  }
}

/** Line indexes (0-based) of the code that sends data at one evidence location. */
function sendingLines(lines: string[], location: SourceLocation, windowRules: FlowAuthenticationRules, calls: number[] = []): Set<number> {
  const read = new Set<number>();
  const index = location.startLine - 1;
  if (index < 0 || index >= lines.length) return read;

  if (!IMPORT_LINE.test(lines[index]!)) {
    calls.push(index);
    addCallWindows(read, lines, index, windowRules);
    return read;
  }
  const uses = importedNames(lines[index]!).map((n) => new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`));
  for (let i = 0; i < lines.length; i += 1) {
    if (i === index || IMPORT_LINE.test(lines[i]!) || !uses.some((u) => u.test(lines[i]!))) continue;
    calls.push(i);
    addCallWindows(read, lines, i, windowRules);
  }
  return read;
}

/** The files of the repository, for the objects that a call passes: the language of each and the declared types. */
export interface ObjectRepo {
  types: TypeIndex;
  languages: ReadonlyMap<string, string>;
}

/**
 * Categories that the payload of a call to a third party names (patterns/payload-category.rules.yaml), and
 * for a payment provider those of a payment (patterns/payment-payload-category.rules.yaml).
 */
function payloadCategories(line: string, toPaymentProvider: boolean): string[] {
  const packs = toPaymentProvider ? ["payload-category", "payment-payload-category"] : ["payload-category"];
  return packs.flatMap((id) =>
    getRuleEngine()
      .pack(id, "data_category")
      .matchString(line)
      .map((match) => match.outcome.category),
  );
}

/** Categories that a database call carries because of the record that it reads or writes (patterns/stored-record.rules.yaml). */
function storedRecordCategories(text: string): string[] {
  return getRuleEngine()
    .pack("stored-record", "data_category")
    .matchAll(text)
    .map((match) => match.outcome.category);
}

/**
 * Observed data categories for one flow, or undefined when the flow is not checked. A flow into
 * a third party (`toThirdParty`) also reads the payload rules, and one into a payment provider the rules for payments.
 * A flow into a database or a message broker (`toDatabase`) also reads the rules for stored records, on the call and its objects only.
 */
export function flowDataCategories(
  flow: DetectedDataFlow,
  linesByPath: ReadonlyMap<string, string[]>,
  windowRules: FlowAuthenticationRules = flowAuthenticationRules(),
  toThirdParty = false,
  repo?: ObjectRepo,
  toPaymentProvider = false,
  toDatabase = false,
): string[] | undefined {
  if (flow.sourceComponentId === flow.targetComponentId) return undefined;
  const locations = [...locationsOf(flow), ...(flow.callerLocations ?? [])];
  if (locations.length === 0) return undefined;

  const categories = new Set<string>();
  for (const location of locations) {
    const lines = linesByPath.get(location.filePath);
    if (!lines) continue;
    const docstring = location.filePath.endsWith(".py") ? docstringLines(lines) : undefined;
    const removedFieldLines = removedFieldLinesOf(lines);
    const calls: number[] = [];
    for (const i of sendingLines(lines, location, windowRules, calls)) {
      const line = lines[i]!;
      if (isCommentLine(line) || docstring?.[i] || removedFieldLines.has(i)) continue;
      for (const category of collectDataCategories(line, "")) categories.add(category);
      if (toThirdParty) for (const category of payloadCategories(line, toPaymentProvider)) categories.add(category);
    }
    // The credentials that the client or a helper adds to the request.
    if (toThirdParty) {
      for (const i of carriedCredentialLines(lines, calls, repo?.languages.get(location.filePath) ?? "", windowRules)) {
        if (isCommentLine(lines[i]!) || docstring?.[i]) continue;
        for (const category of [...collectDataCategories(lines[i]!, ""), ...payloadCategories(lines[i]!, false)]) {
          if (isCredentialCategory(category)) categories.add(category);
        }
      }
    }
    // The objects that the calls pass: where they are built, or where their type is declared (DATAP-1040).
    if (repo) {
      const language = repo.languages.get(location.filePath) ?? "";
      const objectText = calls.map((i) => argumentObjectText(lines, i, language, repo.types)).join("\n");
      for (const category of withArgumentObjectCategories([], objectText)) categories.add(category);
      if (toDatabase) {
        const callText = calls.map((i) => chainedCallText(lines, i)).join("\n");
        for (const category of storedRecordCategories(`${callText}\n${objectText}`)) categories.add(category);
      }
    }
  }
  for (const category of flow.inheritedDataCategories ?? []) categories.add(category);
  return [...categories].sort((a, b) => a.localeCompare(b));
}

/**
 * Sets `dataCategories` on each flow between two components. Intra-component flows keep
 * the categories lineage gave them. Flows into a third party in `components` also read the
 * payload rules. Mutates the flows.
 */
export function annotateFlowDataCategories(
  flows: DetectedDataFlow[],
  files: FileInfo[],
  components: readonly DetectedComponent[] = [],
): void {
  if (flows.length === 0) return;
  const windowRules = flowAuthenticationRules();
  const thirdPartyIds = new Set(components.filter((component) => component.type === "third_party").map((component) => component.id));
  const paymentProviderIds = new Set(
    components.filter((component) => component.type === "third_party" && component.subType === "payment_processor").map((component) => component.id),
  );
  const databaseIds = new Set(components.filter((component) => component.type === "asset" && (component.subType === "database" || component.subType === "message_queue")).map((component) => component.id));
  const linesByPath = new Map<string, string[]>();
  const languages = new Map<string, string>();
  for (const file of files) {
    if (typeof file.content === "string") linesByPath.set(file.path, file.content.split(/\r?\n/));
    languages.set(file.path, file.language);
  }
  const repo: ObjectRepo = { types: typeIndexOf(files), languages };
  for (const flow of flows) {
    const toThirdParty = thirdPartyIds.has(flow.targetComponentId);
    const { value: categories, ruleIds } = traceRules(() => flowDataCategories(flow, linesByPath, windowRules, toThirdParty, repo, paymentProviderIds.has(flow.targetComponentId), databaseIds.has(flow.targetComponentId)));
    if (categories) {
      flow.dataCategories = categories;
      addRuleIds(flow, ruleIds);
    }
  }
}

/**
 * A public CDN (a script, a stylesheet or a font that the visitor's browser loads) receives the visitor's IP address and
 * the page URL with every load, whatever the code at the call site shows. Which categories those are is a setting of the
 * external-hosts pack. The flows into a component marked `cdn` get them. Mutates the flows.
 */
export function addPublicCdnDataCategories(components: readonly DetectedComponent[], flows: DetectedDataFlow[]): void {
  const cdnIds = new Set(components.filter((component) => component.type === "third_party" && component.cdn === true).map((component) => component.id));
  if (cdnIds.size === 0) return;
  const categories = getRuleEngine().pack("external-hosts", "external_host").settings.public_cdn_data_categories;
  for (const flow of flows) {
    if (!cdnIds.has(flow.targetComponentId)) continue;
    flow.dataCategories = [...new Set([...(flow.dataCategories ?? []), ...categories])].sort((a, b) => a.localeCompare(b));
  }
}

/**
 * A vendor receives the data categories its inbound flows carry. Each category on
 * `data_categories_received` cites the lines of the flow that sends it (DATAP-969).
 * Mutates the components.
 */
export function propagateFlowDataCategoriesToReceivingThirdParties(
  components: DetectedComponent[],
  flows: readonly DetectedDataFlow[],
): void {
  const thirdPartiesById = new Map(
    components.filter((component) => component.type === "third_party").map((component) => [component.id, component]),
  );
  const categoriesByThirdPartyId = new Map<string, Set<string>>();
  const evidenceByThirdPartyId = new Map<string, PropertyEvidenceRef[]>();
  for (const flow of flows) {
    if (!thirdPartiesById.has(flow.targetComponentId) || !flow.dataCategories?.length) continue;
    const categories = categoriesByThirdPartyId.get(flow.targetComponentId) ?? new Set<string>();
    for (const category of flow.dataCategories) categories.add(category);
    categoriesByThirdPartyId.set(flow.targetComponentId, categories);
    const evidence = evidenceByThirdPartyId.get(flow.targetComponentId) ?? [];
    for (const location of locationsOf(flow)) {
      evidence.push({
        filePath: location.filePath,
        startLine: location.startLine,
        endLine: location.endLine,
        reason: `data categories on the flow ${flow.id}`,
      });
    }
    evidenceByThirdPartyId.set(flow.targetComponentId, evidence);
  }
  for (const [thirdPartyId, categories] of categoriesByThirdPartyId) {
    const thirdParty = thirdPartiesById.get(thirdPartyId)!;
    const alreadyReceived = Array.isArray(thirdParty.properties.data_categories_received)
      ? thirdParty.properties.data_categories_received.filter((value): value is string => typeof value === "string")
      : [];
    thirdParty.properties.data_categories_received = [...new Set([...alreadyReceived, ...categories])].sort((a, b) =>
      a.localeCompare(b),
    );
    appendPropertyEvidence(thirdParty.properties, "data_categories_received", evidenceByThirdPartyId.get(thirdPartyId) ?? []);
  }
}
