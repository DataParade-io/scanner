import path from "path";
import type { FileInfo } from "../core/types/file";
import type { DetectedComponent } from "../core/types/component";
import type { NotUnderstood, StoredField, StoredFieldCoverage, StoredFieldRead, StoredFieldReason, StoredFieldState } from "../core/types/stored-field";
import type { SchemaFile } from "../ingest/schema-files";
import { ruleIdField } from "../rules/provenance";
import { piiRuleIdForConcept } from "../pii-signals/pii-signal-rules";
import { LineIndex } from "./line-index";
import { signalNameFires, splitWords } from "../pii-signals/signal-token";
import { strideComponentKind } from "../threats/stride";
import { countsTowardDataItem, type PiiSignalHit } from "../pii-signals/match-pii-signals";
import {
  collectStoredColumnCandidates,
  ownerEntity,
  type ColumnCandidate,
  type ColumnEvidence,
  type DynamicSchemaSite,
  type EmptyTable,
  type StoredCatalog,
} from "./column-catalog";
import {
  declarationBlock,
  type DeclarationBlock,
  declaredLength,
  declaredNullable,
  declaredReference,
  declaredValidators,
  hasDocComment,
} from "./stored-field-details";
import type { PartialSource } from "./stored-field-sources";
import { storedHas, storedValue, styleLabel, unreadSourceMatches, unreadSourceSignals } from "./stored-field-rules";
import { countWork } from "./stored-field-work";
import { ruleCoversName } from "./name-coverage";

/**
 * Stored fields (KDATAP-ac0e6f): the column catalog read for every type, one entry per field, with a
 * state, and the coverage totals. It adds no detection. A field is `personal` only when today's
 * detection matched a personal-data type on the field's declaration (its name line and the lines it continues on) and the field's own name is
 * an occurrence of that type by the detection's own name rule. Every other field is `unknown`,
 * which says the scanner has no result for it, unless the stored-field rules left the field open
 * (`possible`, with the types it may hold and the reason) or ruled it out (`not_personal`, with the reason).
 * A match of the detection wins over both. A possible field is never counted as found.
 */

/** Sources that declare a stored field. Record types, copy writes and configured keys are not fields. */
const STORAGE: ReadonlySet<ColumnEvidence> = new Set(["orm-field", "schema-object", "migration", "content-type", "prisma-model", "sql-ddl", "comment-schema"]);

/** Sources that declare a model or table themselves; migrations and DDL repeat what a model says. */
const PRIMARY: ReadonlySet<ColumnEvidence> = new Set(["orm-field", "schema-object", "content-type", "prisma-model"]);

export interface StoredFieldInput {
  files: readonly FileInfo[];
  schemaFiles: readonly SchemaFile[];
  hits: readonly PiiSignalHit[];
  components: readonly Pick<DetectedComponent, "id" | "name" | "type" | "subType">[];
  /** The all-types read of the stored columns, when the scan already made it. */
  catalog?: StoredCatalog;
  /** What the stored-field rules said of the fields they left open or ruled out. */
  decisions?: readonly FieldDecisionInput[];
}

/** One decision on a field, by the place of its main declaration. */
export interface FieldDecisionInput {
  state: "undecided" | "not_personal";
  name: string;
  /** The type the decision is about; absent when the field may hold any type. */
  concept?: string;
  file: string;
  line: number;
  ruleId: string;
  reason: string;
}

export interface StoredFieldResult {
  storedFields: StoredField[];
  coverage: StoredFieldCoverage;
}

/** The candidates that make fields: ghost-style objects count only on a table that also has a text column. */
export function fieldCandidates(candidates: readonly ColumnCandidate[]): ColumnCandidate[] {
  const evidenced = new Set(candidates.filter((c) => c.evidence === "schema-object" && !c.allTypesOnly).map((c) => `${c.file}\u0000${c.table}`));
  return candidates.filter((candidate) => {
    if (!STORAGE.has(candidate.evidence)) return false;
    // `{ type: 'integer' }` in an object with no text column is more likely a JSON schema than a table.
    if (candidate.evidence === "schema-object" && candidate.allTypesOnly) return evidenced.has(`${candidate.file}\u0000${candidate.table}`);
    return true;
  });
}

/** One name for a store: case, plurals and underscores folded (`ActionLog`, `actionlog` and `action_logs`). */
function storeName(owner: string): string {
  return (ownerEntity(owner) ?? owner.toLowerCase()).split("_").join("");
}

function entityKey(candidate: ColumnCandidate): string {
  return storeName(candidate.table ?? candidate.model ?? "?");
}

export interface Group {
  key: string;
  /** The store and its service: every field of one table has one identity, whichever source declared it. */
  identity: string;
  primaryFile?: string;
  entries: ColumnCandidate[];
}

/**
 * The root of the service a file belongs to: the folder above its schema or migration folder, else its own
 * folder. `svc-a/db/schema.sql` and `svc-a/db/migrate/1.sql` are in `svc-a`; `backend/schema.sql` and
 * `backend/migrations/1.sql` are in `backend`. An empty root is the top of the repository.
 */
export function serviceRoot(file: string): string {
  countWork("rootLookups", 1);
  if (storedHas(file, "schema_root")) return storedValue(file, "schema_root") ?? "";
  const folder = path.posix.dirname(file.split("\\").join("/"));
  return folder === "." ? "" : folder;
}

/**
 * The service each root belongs to, by the root that stands for it: roots are joined when they are the same,
 * when one is the top of the repository, or when one is above the other. A root is looked up under each of its
 * own parents, so the work grows with the roots and not with their square. One answer for the groups of a field
 * and the identity of a store, so that both count the same services.
 */
export function joinRoots(roots: Iterable<string>): Map<string, string> {
  const distinct = [...new Set(roots)];
  const parent = new Map<string, string>(distinct.map((root) => [root, root]));
  const find = (root: string): string => {
    let top = root;
    while (parent.get(top) !== top) top = parent.get(top) as string;
    parent.set(root, top);
    return top;
  };
  const join = (a: string, b: string): void => {
    countWork("rootComparisons", 1);
    parent.set(find(a), find(b));
  };
  for (const root of distinct) {
    if (root === "") continue;
    if (parent.has("")) join(root, "");
    for (let at = root.lastIndexOf("/"); at > 0; at = root.lastIndexOf("/", at - 1)) {
      const above = root.slice(0, at);
      if (parent.has(above)) join(root, above);
    }
  }
  return new Map(distinct.map((root) => [root, find(root)]));
}

/** One group per field: a model and the migrations of its own service that create its column are one field. */
export function groupFields(candidates: readonly ColumnCandidate[]): Group[] {
  // The service of a file is read once, and the services of one store are joined once for all its columns.
  const rootOfFile = new Map<string, string>();
  const rootOf = (file: string): string => {
    let root = rootOfFile.get(file);
    if (root === undefined) {
      root = serviceRoot(file);
      rootOfFile.set(file, root);
    }
    return root;
  };
  const rootsOfStore = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const store = entityKey(candidate);
    const roots = rootsOfStore.get(store) ?? new Set<string>();
    roots.add(rootOf(candidate.file));
    rootsOfStore.set(store, roots);
  }
  const serviceOfStore = new Map<string, Map<string, string>>([...rootsOfStore].map(([store, roots]) => [store, joinRoots(roots)]));
  const serviceOf = (candidate: ColumnCandidate): string => serviceOfStore.get(entityKey(candidate))?.get(rootOf(candidate.file)) ?? "";

  const byKey = new Map<string, ColumnCandidate[]>();
  for (const candidate of candidates) {
    const key = `${entityKey(candidate)}\u0000${candidate.column.toLowerCase()}`;
    const list = byKey.get(key);
    if (list) list.push(candidate);
    else byKey.set(key, [candidate]);
  }
  const groups: Group[] = [];
  const byService = (key: string, entries: ColumnCandidate[]): void => {
    // Migrations and DDL of two services repeat one table name; they are two tables.
    const services = new Map<string, ColumnCandidate[]>();
    for (const entry of entries) {
      const service = serviceOf(entry);
      const list = services.get(service);
      if (list) list.push(entry);
      else services.set(service, [entry]);
    }
    for (const [service, own] of services) groups.push({ key, identity: `${key.slice(0, key.indexOf("\u0000"))}\u0000${service}`, entries: own });
  };
  for (const [key, entries] of byKey) {
    const primaryFiles = [...new Set(entries.filter((e) => PRIMARY.has(e.evidence)).map((e) => e.file))].sort();
    if (primaryFiles.length === 0) {
      byService(key, entries);
      continue;
    }
    // Several models of one name (Django apps) stay several fields; a migration joins the first model of its own service.
    const owned = new Map<string, ColumnCandidate[]>(primaryFiles.map((file) => [file, []]));
    for (const entry of entries) if (PRIMARY.has(entry.evidence)) owned.get(entry.file)?.push(entry);
    const homeOfService = new Map<string, string>();
    for (const file of primaryFiles) {
      const service = serviceOfStore.get(key.slice(0, key.indexOf("\u0000")))?.get(rootOf(file)) ?? "";
      if (!homeOfService.has(service)) homeOfService.set(service, file);
    }
    const loose: ColumnCandidate[] = [];
    for (const entry of entries) {
      if (PRIMARY.has(entry.evidence)) continue;
      const home = homeOfService.get(serviceOf(entry));
      if (home) owned.get(home)?.push(entry);
      else loose.push(entry);
    }
    for (const [file, own] of owned) groups.push({ key, identity: `${key.slice(0, key.indexOf("\u0000"))}\u0000${serviceOf(own[0] ?? entries[0])}`, primaryFile: file, entries: own });
    if (loose.length > 0) byService(key, loose);
  }
  return groups;
}

const SOURCE_ORDER: ColumnEvidence[] = ["orm-field", "prisma-model", "content-type", "schema-object", "migration", "sql-ddl", "comment-schema"];

export function sourceRank(evidence: ColumnEvidence): number {
  const index = SOURCE_ORDER.indexOf(evidence);
  return index < 0 ? SOURCE_ORDER.length : index;
}

/** The lower-case words of a name joined, so `created_by` and `createdBy` are one name. */
function plainName(name: string): string {
  return splitWords(name).join("");
}

/** The word an alias match fired on: the reason of the hit reads `matched pii:<id> alias:<token>`. */
function hitAliasToken(hit: PiiSignalHit): string | undefined {
  const reason = hit.evidence.reason;
  const at = reason.indexOf(" alias:");
  if (at < 0) return undefined;
  const token = reason.slice(at + " alias:".length).split(";")[0].trim();
  return token === "" ? undefined : token;
}

/** The token is the whole name or a run of whole words of it: `email` in `user_email`, not `mail` in `email`. */
function isWordRun(name: string, token: string): boolean {
  const words = splitWords(name);
  const wanted = plainName(token);
  if (wanted.length < 3) return false;
  for (let from = 0; from < words.length; from += 1) {
    let joined = "";
    for (let to = from; to < words.length; to += 1) {
      joined += words[to];
      if (joined === wanted) return true;
      if (joined.length >= wanted.length) break;
    }
  }
  return false;
}

/**
 * The hit is about this field's name: it catalogued the column, or the word it matched is the name or a run of
 * whole words of it, or the detection's own rule fires on the name alone. A hit on another word of the field's
 * lines (a help text, a json key) is not.
 */
function hitNamesField(hit: PiiSignalHit, column: string, fires: (token: string) => boolean): boolean {
  const wanted = plainName(column);
  const last = (key: string): string => key.slice(key.lastIndexOf(".") + 1);
  const named = [hit.column, ...(hit.columnHints?.keys ?? []), ...(hit.columnHints?.writes ?? []).map((w) => w.name)];
  if (named.some((name) => name !== undefined && plainName(last(name)) === wanted)) return true;
  const token = hitAliasToken(hit);
  if (token !== undefined && isWordRun(column, token)) return true;
  return fires(column);
}

/** The lines of a file, and the declaration of a field from its name line (several names on one line: the part of each). */
export function declarationReader(
  files: readonly FileInfo[],
  schemaFiles: readonly SchemaFile[],
  used: readonly ColumnCandidate[],
): { linesOf: (file: string) => string[] | undefined; blockOf: (file: string, line: number, candidate: ColumnCandidate) => DeclarationBlock | undefined } {
  const filesByPath = new Map<string, FileInfo | SchemaFile>();
  for (const file of schemaFiles) filesByPath.set(file.path, file);
  for (const file of files) filesByPath.set(file.path, file);
  const contents = new Map<string, string[]>();
  const linesOf = (file: string): string[] | undefined => {
    let lines = contents.get(file);
    if (lines) return lines;
    const content = filesByPath.get(file)?.content;
    if (content === undefined) return undefined;
    lines = content.split(/\r?\n/);
    contents.set(file, lines);
    return lines;
  };
  // The names declared on each line, in order: with several on one line, the text of each is cut to its own part.
  const namesOnLine = new Map<string, string[]>();
  for (const candidate of used) {
    const key = `${candidate.file}\u0000${candidate.line}`;
    const name = candidate.property ?? candidate.column;
    const list = namesOnLine.get(key) ?? [];
    if (!list.includes(name)) list.push(name);
    namesOnLine.set(key, list);
  }
  const blockOf = (file: string, line: number, candidate: ColumnCandidate): DeclarationBlock | undefined => {
    const fileLines = linesOf(file);
    if (!fileLines) return undefined;
    const names = namesOnLine.get(`${file}\u0000${line}`) ?? [];
    return declarationBlock(fileLines, line, names.length > 1 ? { name: candidate.property ?? candidate.column, names } : undefined);
  };
  return { linesOf, blockOf };
}

export function buildStoredFields(input: StoredFieldInput): StoredFieldResult {
  const { candidates, dynamicSchemas, emptyTables, partialSources } = input.catalog ?? collectStoredColumnCandidates(input.files, input.schemaFiles);
  // Hits by file, for the classification: the matches that count toward a data item (code, and comments on a line that declares the field).
  const countedByFile = new Map<string, PiiSignalHit[]>();
  for (const hit of input.hits) {
    if (!countsTowardDataItem(hit)) continue;
    const list = countedByFile.get(hit.evidence.filePath) ?? [];
    list.push(hit);
    countedByFile.set(hit.evidence.filePath, list);
  }
  // Each file's hits by line, so a field reads the hits of its own lines and not all of the file's (a SQL file of
  // thousands of columns would otherwise cost the square of its columns).
  const hitLines = new Map([...countedByFile].map(([file, list]) => [file, new LineIndex(list, (hit) => hit.evidence)] as const));
  const matchers = new Map<string, (token: string) => boolean>();
  const isConcept = (id: string, file: string, token: string): boolean => {
    const key = `${id}\u0000${file}`;
    let matcher = matchers.get(key);
    if (!matcher) {
      matcher = signalNameFires(id, file);
      matchers.set(key, matcher);
    }
    return matcher(token);
  };

  const decisionKey = (d: { file: string; line: number; name: string }): string => `${d.file}\u0000${d.line}\u0000${d.name}`;
  const decisionsOf = new Map<string, FieldDecisionInput[]>();
  for (const decision of input.decisions ?? []) {
    const list = decisionsOf.get(decisionKey(decision)) ?? [];
    list.push(decision);
    decisionsOf.set(decisionKey(decision), list);
  }

  const used = fieldCandidates(candidates);
  const { linesOf, blockOf } = declarationReader(input.files, input.schemaFiles, used);
  const grouped = groupFields(used);
  // One text for a table in the whole list: the one that the best source of the table gives (`Tenant` or `tenants`).
  const storeText = new Map<string, { rank: number; file: string; line: number; text: string }>();
  for (const group of grouped) {
    for (const entry of group.entries) {
      const rank = sourceRank(entry.evidence);
      const known = storeText.get(group.identity);
      if (!known || rank < known.rank || (rank === known.rank && (entry.file.localeCompare(known.file) || entry.line - known.line) < 0)) {
        storeText.set(group.identity, { rank, file: entry.file, line: entry.line, text: entry.table ?? entry.model ?? "?" });
      }
    }
  }
  const fields: StoredField[] = grouped.map((group) => {
    const entries = [...group.entries].sort((a, b) => sourceRank(a.evidence) - sourceRank(b.evidence) || a.file.localeCompare(b.file) || a.line - b.line);
    const main = entries[0];
    const locations = [...new Map(entries.map((e) => [`${e.file}:${e.line}`, { file: e.file, line: e.line }])).values()].sort(
      (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
    );
    const lines = linesOf(main.file);
    const block = blockOf(main.file, main.line, main);
    const text = block?.text ?? "";
    const style = entries.find((e) => e.style !== undefined)?.style;
    const type = entries.find((e) => e.type !== undefined)?.type;
    let length = declaredLength(text);
    for (const entry of entries) {
      const entryBlock = length === undefined ? blockOf(entry.file, entry.line, entry) : undefined;
      if (entryBlock) length = declaredLength(entryBlock.text);
    }
    const references = entries.find((e) => e.references !== undefined)?.references ?? declaredReference(text);
    const validators = declaredValidators(text);
    // An absent detail means "not known": nothing is said from text that was not read, not even a default of the style.
    const nullable = block?.read ? declaredNullable(text, style, block.shared) : undefined;

    // Classification: a match of the detection on a declaration line, whose type the field's own name names.
    const classification = new Map<string, { type: string; ruleId?: string; reason?: string }>();
    for (const location of locations) {
      // The declaration from its name line to its last line (a call that continues on the next lines).
      const locationLines = linesOf(location.file);
      const last = locationLines ? declarationBlock(locationLines, location.line).end : location.line;
      // A typed Django model declares the foreign key column on the next line (`user_id: int`).
      const companion = locationLines && references !== undefined ? storedValue(locationLines[last] ?? "", "django_id_annotation") : undefined;
      const companionLine = companion === `${main.column}_id` ? last + 1 : undefined;
      const lastLine = companionLine !== undefined ? Math.max(last, companionLine) : last;
      for (const hit of hitLines.get(location.file)?.overlapping(location.line, lastLine) ?? []) {
        const onCompanion = companionLine !== undefined && hit.evidence.startLine <= companionLine && hit.evidence.endLine >= companionLine;
        if (!onCompanion && (hit.evidence.startLine > last || hit.evidence.endLine < location.line)) continue;
        const names = onCompanion ? [`${main.column}_id`] : [...new Set([main.column, ...entries.flatMap((e) => (e.property ? [e.property] : []))])];
        if (classification.has(hit.id)) continue;
        const declared = locationLines && !onCompanion ? locationLines.slice(location.line - 1, last) : [];
        if (!names.some((name) => hitNamesField(hit, name, (token) => isConcept(hit.id, location.file, token)) || (declared.length > 0 && ruleCoversName(hit.id, name, declared)))) continue;
        const ruleId = hit.decidedBy?.ruleId ?? piiRuleIdForConcept(hit.id);
        classification.set(hit.id, { type: hit.id, ...(ruleId ? { ruleId } : {}), ...(hit.decidedBy ? { reason: hit.decidedBy.reason } : {}) });
      }
    }
    const classified = [...classification.values()].sort((a, b) => a.type.localeCompare(b.type));
    const store = storeText.get(group.identity)?.text ?? main.table ?? main.model ?? "?";
    const model = main.model !== undefined && main.model !== store ? main.model : undefined;
    // Without a match, a field the rules left open is `possible`, and one they only ruled out is `not_personal`.
    const decisions = classified.length > 0 ? [] : (decisionsOf.get(decisionKey({ file: main.file, line: main.line, name: main.column })) ?? []);
    const open = decisions.filter((d) => d.state === "undecided");
    const shown = open.length > 0 ? open : decisions;
    const state: StoredFieldState = classified.length > 0 ? "personal" : open.length > 0 ? "possible" : decisions.length > 0 ? "not_personal" : "unknown";
    const found: StoredFieldReason[] = classified.map((c) => ({ ...(c.ruleId ? { ruleId: c.ruleId } : {}), text: c.reason ?? `The name of the field is an occurrence of ${c.type}.` }));
    const reasons = [...found, ...shown.map((d) => ({ ruleId: d.ruleId, text: d.reason }))];
    return {
      id: `stored_field:${store}.${main.column}@${main.file}`,
      store,
      ...(model ? { model } : {}),
      name: main.column,
      file: main.file,
      line: main.line,
      locations,
      source: style ?? main.evidence,
      ...(type !== undefined ? { declaredType: type } : {}),
      ...(length !== undefined ? { length } : {}),
      ...(nullable !== undefined ? { nullable } : {}),
      ...(references !== undefined ? { references } : {}),
      ...(validators.length > 0 ? { validators } : {}),
      docComment: lines && block ? hasDocComment(lines, block, main.line) : false,
      state,
      types: classified.map((c) => c.type),
      possibleTypes: [...new Set(open.flatMap((d) => (d.concept ? [d.concept] : [])))].sort(),
      reasons,
      decidedBy: "scanner",
      ...ruleIdField([...classified, ...shown].map((c) => c.ruleId).filter((id): id is string => id !== undefined)),
    };
  });

  // The id holds the file of the declaration; a second field of one store, name and file (two classes of one
  // name in a file) says its line too.
  const taken = new Map<string, number>();
  for (const field of fields) taken.set(field.id, (taken.get(field.id) ?? 0) + 1);
  for (const field of fields) {
    if ((taken.get(field.id) ?? 0) > 1) field.id = `${field.id}:${field.line}`;
  }
  fields.sort((a, b) => a.store.localeCompare(b.store) || a.name.localeCompare(b.name) || a.file.localeCompare(b.file) || a.line - b.line);

  return { storedFields: fields, coverage: coverageOf(fields, input, dynamicSchemas, emptyTables, partialSources) };
}

/** The store each field belongs to: its name, and the service whose root is related to the file of the field. */
export function storeIdentities(fields: readonly StoredField[], storeKey: (store: string) => string): Map<StoredField, string> {
  const byName = new Map<string, StoredField[]>();
  for (const field of fields) {
    const name = storeKey(field.store);
    const list = byName.get(name);
    if (list) list.push(field);
    else byName.set(name, [field]);
  }
  const roots = new Map<string, string>();
  const rootOf = (file: string): string => {
    let root = roots.get(file);
    if (root === undefined) {
      root = serviceRoot(file);
      roots.set(file, root);
    }
    return root;
  };
  const out = new Map<StoredField, string>();
  for (const [name, own] of byName) {
    const clusterOf = joinRoots(own.map((field) => rootOf(field.file)));
    for (const field of own) out.set(field, `${name}\u0000${clusterOf.get(rootOf(field.file))}`);
  }
  return out;
}

function coverageOf(
  fields: readonly StoredField[],
  input: StoredFieldInput,
  dynamicSchemas: readonly DynamicSchemaSite[],
  emptyTables: readonly EmptyTable[],
  partialSources: readonly PartialSource[],
): StoredFieldCoverage {
  const storeKey = storeName;
  // A store is one table or model of one service: the same name under two unrelated service roots is two stores,
  // as it is two ids.
  const identityOf = storeIdentities(fields, storeKey);
  const stores = new Map<string, { personal: number }>();
  const storeNames = new Set<string>();
  for (const field of fields) {
    const identity = identityOf.get(field) as string;
    const entry = stores.get(identity) ?? { personal: 0 };
    if (field.state === "personal") entry.personal += 1;
    stores.set(identity, entry);
    storeNames.add(storeKey(field.store));
  }
  const notUnderstood: NotUnderstood[] = [];

  // Tables a schema file opens whose columns the catalog read none of.
  for (const table of emptyTables) {
    if (storeNames.has(storeKey(table.store))) continue;
    notUnderstood.push({
      kind: "table_without_fields",
      detail: `The table "${table.store}" is declared (${table.style}), and no column of it could be read.`,
      file: table.file,
      line: table.line,
      store: table.store,
      style: table.style,
    });
  }

  // Schemas the code builds at run time.
  for (const site of dynamicSchemas) {
    notUnderstood.push({
      kind: "dynamic_schema",
      detail:
        site.reason === "spread"
          ? `A ${site.callee}(...) schema spreads other objects into its definition, so some of its columns are not listed.`
          : `A ${site.callee}(...) schema is built in code, so its columns are not listed.`,
      file: site.file,
      line: site.line,
    });
  }

  // Schema sources the catalog reads, and read only in part.
  for (const source of partialSources) {
    if (source.onlyWithoutFields && source.store !== undefined && storeNames.has(storeKey(source.store))) continue;
    notUnderstood.push({ kind: "partly_read_schema_source", detail: source.detail, file: source.file, line: source.line, ...(source.store ? { store: source.store } : {}), style: source.style });
  }

  // Schema sources of a kind the catalog does not read, unless the fields of that store were read from another source.
  const filesWithFields = new Set(fields.flatMap((field) => field.locations.map((location) => location.file)));
  for (const signal of unreadSourceSignals()) {
    const style = signal.slice("unread_".length).replace(/_/g, "-");
    for (const file of input.files) {
      // A file that gave fields is read, whatever else it says.
      if (filesWithFields.has(file.path)) continue;
      // A doc comment that lists properties is a note only in a model folder; elsewhere it describes a DTO or a configuration.
      if (signal === "unread_phpdoc_property_comment" && !storedHas(file.path, "model_folder_path")) continue;
      const matches = unreadSourceMatches(file, signal);
      if (matches.length === 0) continue;
      // A source is covered when the fields of every store it names were read from another source.
      const hint = (match: { value?: string }): string => match.value ?? path.basename(file.path, path.extname(file.path));
      const open = matches.filter((match) => !storeNames.has(storeKey(hint(match))));
      if (open.length === 0) continue;
      notUnderstood.push({
        kind: "unread_schema_source",
        detail: `This file declares stored fields as ${style.replace(/-/g, " ")}, which the scanner does not read.`,
        file: file.path,
        line: open[0].line,
        ...(open[0].value !== undefined ? { store: open[0].value } : {}),
        style,
      });
    }
  }

  // Data stores of the scan that no field is known for. A field is not linked to a store component yet,
  // so the list is made only when the scan has no field at all.
  const dataStores = input.components.filter((component) => strideComponentKind(component) === "data_store");
  if (fields.length === 0) {
    for (const component of dataStores) {
      notUnderstood.push({
        kind: "store_without_schema",
        detail: `The data store "${component.name}" was found and no schema of it could be read.`,
        store: component.name,
      });
    }
  }

  notUnderstood.sort(
    (a, b) => a.kind.localeCompare(b.kind) || (a.file ?? "").localeCompare(b.file ?? "") || (a.line ?? 0) - (b.line ?? 0) || (a.store ?? "").localeCompare(b.store ?? ""),
  );

  const personal = fields.filter((field) => field.state === "personal").length;
  const read: StoredFieldRead[] = [...new Set(fields.map((field) => field.source))].sort().map((style) => {
    const own = fields.filter((field) => field.source === style);
    return {
      style,
      stores: new Set(own.map((field) => identityOf.get(field))).size,
      fields: own.length,
      files: new Set(own.flatMap((field) => field.locations.map((location) => location.file))).size,
    };
  });
  return {
    stores: stores.size,
    fields: fields.length,
    personal,
    unknown: fields.filter((field) => field.state === "unknown").length,
    possible: fields.filter((field) => field.state === "possible").length,
    notPersonal: fields.filter((field) => field.state === "not_personal").length,
    storesWithNoPersonalField: [...stores.values()].filter((store) => store.personal === 0).length,
    read,
    dataStoreComponents: dataStores.length,
    note: coverageNote(fields.length, stores.size, read),
    notUnderstood,
  };
}

/**
 * What the list covers, in one sentence. The total number of fields of a repository is not known, so the
 * sentence names what was read and never gives a share.
 */
function coverageNote(fields: number, stores: number, read: readonly StoredFieldRead[]): string {
  const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
  const said =
    fields === 0
      ? "No stored field was read."
      : `${plural(fields, "stored field", "stored fields")} in ${plural(stores, "table or collection", "tables or collections")}, read from ${read
          .map((entry) => `${styleLabel(entry.style)} (${plural(entry.files, "file", "files")})`)
          .join(", ")}.`;
  return `${said} Other ways of declaring data in this repository may not be listed.`;
}
