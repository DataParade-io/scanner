/**
 * Calls on the client of an outside service (data flows, DATAP-1040).
 *
 * A detector that finds the SDK of a vendor cites the line that imports it. The data moves where the
 * code calls the client of that SDK. This module ties the two together: it reads the names that the
 * import binds, the names that hold a client built from them (a variable, a field, a client that
 * another file exports), and the calls on those names. The vendor always comes from the import, and
 * the syntax is in patterns/vendor-client-calls.rules.yaml.
 */
import type { RawFinding } from "../core/types/detection";
import type { FileInfo } from "../core/types/file";
import { getRuleEngine } from "../rules";
import { IMPORT_LINE } from "./flow-authentication";
import { importedNames } from "./flow-controls";
import { normalizeProjectPath } from "./import-graph";
import { signalsOf } from "./rule-signals";

export interface VendorClientCallOptions {
  isTestFile: (filePath: string) => boolean;
  isCommentLine: (line: string) => boolean;
}

/** A vendor that a name stands for, with the finding that names the vendor. */
type Receivers = Map<string, RawFinding>;

interface SourceFile {
  path: string;
  language: string;
  lines: string[];
}

const PACK = "vendor-client-calls";

/** Every value of a signal on a line, from left to right. */
export function valuesOn(packId: string, line: string, language: string, signal: string): string[] {
  return getRuleEngine()
    .pack(packId, "span_signal")
    .matchAll(line, { language, filter: (rule) => rule.outcome.signal === signal })
    .sort((left, right) => left.index - right.index)
    .flatMap((hit) => (hit.outcome.value === undefined ? [] : [hit.outcome.value]));
}

/** Letters and digits only, in lower case: `stripeAPI`, `stripe_api` and `StripeApi` read the same. */
function plainName(name: string): string {
  return [...name.toLowerCase()].filter((char) => (char >= "a" && char <= "z") || (char >= "0" && char <= "9")).join("");
}

function vendorName(finding: RawFinding): string {
  const name = finding.properties?.serviceName;
  return plainName(typeof name === "string" ? name : finding.name);
}

/** A type that makes the requests: named as a client, or named exactly for the vendor (`Stripe`, `ChatGroq`). */
function isClientType(typeName: string, finding: RawFinding): boolean {
  const vendor = vendorName(finding);
  return signalsOf(PACK).has(typeName, "client_type_name") || (vendor.length > 0 && plainName(typeName).endsWith(vendor));
}

export function splitPair(value: string): [string, string] {
  const colon = value.indexOf(":");
  return [value.slice(0, colon), value.slice(colon + 1)];
}

/** The names of a chain such as `s.stripe.GetCustomer` or `$this->stripe->customers->create`. */
export function chainNames(chain: string): string[] {
  const names: string[] = [];
  let current = "";
  for (const char of chain) {
    if (char === "." || char === "-" || char === ">" || char === ":" || char === "?" || char.trim() === "") {
      if (current) names.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current) names.push(current);
  return names;
}

function directoryOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(0, slash) : "";
}

/** True when an import of `module` can mean the file at `path`: the tail of the path without its ending is the module. */
function moduleNamesFile(module: string, path: string, language: string): boolean {
  const parts = (language === "python" ? module.split(".") : module.split("/")).filter(
    (part) => part !== "" && part !== "." && part !== ".." && part !== "@" && part !== "~",
  );
  if (parts.length === 0) return false;
  const file = path.split("/");
  const last = file.pop()!;
  const dot = last.indexOf(".");
  const base = dot > 0 ? last.slice(0, dot) : last;
  const full = base === "index" || base === "__init__" ? file : [...file, base];
  if (full.length < parts.length) return false;
  return parts.every((part, index) => full[full.length - parts.length + index] === part);
}

/** Lines below a declaration that ends at its equals sign where its value can still start. */
const OPEN_ASSIGNMENT_LINES = 3;

/** The client types of the repository that a file imports by name. */
function importedOwnTypes(source: SourceFile, types: ReadonlyMap<string, RawFinding>): Set<string> {
  const found = new Set<string>();
  for (const line of source.lines) {
    for (const value of valuesOn(PACK, line, source.language, "named_import")) {
      for (const name of value.slice(0, value.lastIndexOf("|")).split(",")) if (types.has(name.trim())) found.add(name.trim());
    }
  }
  return found;
}

/** The names that the import line of a finding binds. Empty when the finding is not on an import line. */
function boundNames(finding: RawFinding, lines: readonly string[], language: string): string[] {
  const start = (finding.location?.startLine ?? 1) - 1;
  const statement = lines.slice(start, Math.max(start + 1, finding.location?.endLine ?? 0)).join(" ");
  return [...importedNames(statement), ...valuesOn(PACK, statement, language, "bound_name")];
}

/** True when a finding cites the import of an SDK, so the line itself sends nothing. */
export function isImportFinding(finding: RawFinding, file: FileInfo | undefined): boolean {
  if (typeof file?.content !== "string") return false;
  return boundNames(finding, file.content.split("\n"), file.language ?? "").length > 0;
}

/** True when a finding cites a request that the code makes: an HTTP client that sends to an address. */
export function isRequestFinding(finding: RawFinding): boolean {
  const { client, httpMethod, httpClientLibrary, url, sdkPackage } = finding.properties ?? {};
  if (typeof sdkPackage === "string" || typeof url !== "string") return false;
  return [client, httpMethod, httpClientLibrary].some((value) => typeof value === "string");
}

/**
 * True when a finding of an address in the code is a part of a request that an HTTP client detector
 * found: it is inside the arguments of that request, or it is the base address of the client.
 */
export function isPartOfAnotherRequest(finding: RawFinding, findings: readonly RawFinding[]): boolean {
  const { client, httpClientLibrary, serviceName } = finding.properties ?? {};
  if (typeof httpClientLibrary === "string" || !finding.location) return false;
  if (typeof client === "string" && signalsOf(PACK).has(client, "base_address")) return true;
  const { filePath, startLine, endLine } = finding.location;
  return findings.some(
    ({ location, properties }) =>
      typeof properties?.httpClientLibrary === "string" &&
      properties.serviceName === serviceName &&
      location?.filePath === filePath &&
      location.startLine < startLine &&
      location.endLine >= endLine,
  );
}

/**
 * One finding for each line that calls the client of an outside service. Each is a copy of the
 * finding that names the vendor, at the line of the call. Lines that already have a request finding
 * are left to it.
 */
export function detectVendorClientCalls(
  files: readonly FileInfo[],
  findings: readonly RawFinding[],
  options: VendorClientCallOptions,
): RawFinding[] {
  const sources = new Map<string, SourceFile>();
  for (const file of files) {
    if (typeof file.content !== "string" || options.isTestFile(file.path)) continue;
    const path = normalizeProjectPath(file.path);
    sources.set(path, { path, language: file.language ?? "", lines: file.content.split("\n") });
  }

  // 1. The names that the import lines bind, and the request lines that have a finding.
  const boundByFile = new Map<string, Receivers>();
  const requestLines = new Set<string>();
  for (const finding of findings) {
    if (finding.pattern !== "external_api_call" || !finding.location) continue;
    const source = sources.get(normalizeProjectPath(finding.location.filePath));
    if (!source) continue;
    const names = boundNames(finding, source.lines, source.language);
    if (names.length === 0) {
      requestLines.add(`${source.path}\t${finding.location.startLine - 1}`);
      continue;
    }
    const bound = boundByFile.get(source.path) ?? new Map<string, RawFinding>();
    for (const name of names) if (!bound.has(name)) bound.set(name, finding);
    boundByFile.set(source.path, bound);
  }
  if (boundByFile.size === 0) return [];

  // 2. The names that hold a client.
  const receiversByFile = new Map<string, Receivers>();
  const receiversByDirectory = new Map<string, Receivers>();
  const addReceiver = (source: SourceFile, name: string, finding: RawFinding): void => {
    const inFile = receiversByFile.get(source.path) ?? new Map<string, RawFinding>();
    inFile.set(name, finding);
    receiversByFile.set(source.path, inFile);
    // The files of a Go package share its struct fields. A short name such as `client` can be
    // anything in another file, so only a name that names the vendor is shared.
    if (source.language !== "go" || !plainName(name).includes(vendorName(finding))) return;
    const directory = directoryOf(source.path);
    const shared = receiversByDirectory.get(directory) ?? new Map<string, RawFinding>();
    shared.set(name, finding);
    receiversByDirectory.set(directory, shared);
  };

  // A type of the repository that is named for the vendor and as a client (`stripeAPI`) stands for the vendor.
  const ownClientTypes = new Map<string, RawFinding>();
  const ownClientTypesByName = new Map<string, RawFinding>();
  for (const [path, bound] of boundByFile) {
    const source = sources.get(path)!;
    for (const line of source.lines) {
      const typeName = signalsOf("flow-wrappers").value(line, "type_declaration") ?? signalsOf(PACK).value(line, "type_alias");
      if (!typeName || !signalsOf(PACK).has(typeName, "client_type_name")) continue;
      const finding = [...bound.values()].find((candidate) => plainName(typeName).includes(vendorName(candidate)));
      if (!finding) continue;
      ownClientTypes.set(`${directoryOf(path)}\t${typeName}`, finding);
      ownClientTypesByName.set(typeName, finding);
    }
  }

  for (const source of sources.values()) {
    const bound = boundByFile.get(source.path);
    const ownTypesHere = [...ownClientTypes.keys()].some((key) => key.startsWith(`${directoryOf(source.path)}\t`));
    // Such a type can also come from another file, by its name.
    const importedTypes = ownClientTypesByName.size > 0 ? importedOwnTypes(source, ownClientTypesByName) : new Set<string>();
    if (!bound && !ownTypesHere && importedTypes.size === 0) continue;
    let openName: { name: string; line: number } | undefined;
    for (const [index, line] of source.lines.entries()) {
      if (options.isCommentLine(line)) continue;
      const isMethodHeader = signalsOf("flow-wrappers").value(line, "method_declaration") !== undefined;
      for (const member of valuesOn("flow-wrappers", line, source.language, "typed_member")) {
        const [name, typeName] = splitPair(member);
        // In a method of the type, the receiver stands for the type's own fields, not for the vendor.
        const own = isMethodHeader ? undefined : ownClientTypes.get(`${directoryOf(source.path)}\t${typeName}`) ?? (importedTypes.has(typeName) ? ownClientTypesByName.get(typeName) : undefined);
        const imported = bound?.get(typeName);
        const finding = own ?? (imported && isClientType(typeName, imported) ? imported : undefined);
        if (finding) addReceiver(source, name, finding);
      }
      if (!bound) continue;
      const opened = signalsOf(PACK).value(line, "open_assignment");
      if (opened) openName = { name: opened, line: index };
      const continued = openName && index > openName.line && index - openName.line <= OPEN_ASSIGNMENT_LINES ? openName.name : undefined;
      for (const member of [
        ...(continued ? valuesOn(PACK, line, source.language, "bare_construction").map((callee) => `${continued}:${callee}`) : []),
        ...valuesOn(PACK, line, source.language, "client_construction"),
        ...valuesOn(PACK, line, source.language, "packaged_member"),
      ]) {
        const [name, callee] = splitPair(member);
        const names = chainNames(callee);
        const finding = bound.get(names[0]!);
        if (finding && isClientType(names[names.length - 1]!, finding)) addReceiver(source, name, finding);
      }
    }
  }

  // A client that one file builds and another file imports by name.
  const imports: Array<{ source: SourceFile; names: string[]; module: string }> = [];
  const clientNames = new Set([...receiversByFile.values()].flatMap((receivers) => [...receivers.keys()]));
  for (const source of sources.values()) {
    if (clientNames.size === 0) break;
    for (const line of source.lines) {
      for (const value of valuesOn(PACK, line, source.language, "named_import")) {
        const bar = value.lastIndexOf("|");
        const names = value.slice(0, bar).split(",").map((name) => name.trim()).filter((name) => clientNames.has(name));
        if (names.length > 0) imports.push({ source, names, module: value.slice(bar + 1) });
      }
    }
  }
  const builtIn = [...receiversByFile].map(([path, receivers]) => ({ path, receivers: new Map(receivers) }));
  for (const { source, names, module } of imports) {
    for (const { path, receivers } of builtIn) {
      if (path === source.path || !moduleNamesFile(module, path, source.language)) continue;
      for (const name of names) {
        const finding = receivers.get(name);
        if (finding) addReceiver(source, name, finding);
      }
    }
  }

  // 3. The calls on those names.
  const calls: RawFinding[] = [];
  const signals = signalsOf(PACK);
  for (const source of sources.values()) {
    const bound = boundByFile.get(source.path);
    const inFile = receiversByFile.get(source.path);
    const inDirectory = source.language === "go" ? receiversByDirectory.get(directoryOf(source.path)) : undefined;
    if (!bound && !inFile && !inDirectory) continue;
    source.lines.forEach((line, index) => {
      if (!line.includes("(") || options.isCommentLine(line) || IMPORT_LINE.test(line)) return;
      if (requestLines.has(`${source.path}\t${index}`)) return;
      for (const chain of valuesOn(PACK, line, source.language, "call_chain")) {
        const names = chainNames(chain);
        const method = names.pop()!;
        const receiver = names.map((name) => inFile?.get(name) ?? inDirectory?.get(name)).find((found) => found !== undefined);
        const viaModule = bound?.get(names[0]!);
        const vendor =
          receiver && (!signals.has(method, "local_operation") || signals.has([...names, method].join("."), "profile_write"))
            ? receiver
            : viaModule && signals.has(method, "remote_operation")
              ? viaModule
              : undefined;
        if (!vendor) continue;
        calls.push({
          ...vendor,
          location: { filePath: source.path, startLine: index + 1, endLine: index + 1, code: line.trim() },
        });
        break;
      }
    });
  }
  return calls;
}
