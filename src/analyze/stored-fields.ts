import path from "path";
import type { FileInfo } from "../core/types/file";
import type { DetectedComponent } from "../core/types/component";
import type { NotUnderstood, StoredField, StoredFieldCoverage, StoredFieldRead, StoredFieldReason } from "../core/types/stored-field";
import type { SchemaFile } from "../ingest/schema-files";
import { ruleIdField } from "../rules/provenance";
import { piiRuleIdForConcept } from "../pii-signals/pii-signal-rules";
import { signalNameFires, splitWords } from "../pii-signals/signal-token";
import { strideComponentKind } from "../threats/stride";
import type { PiiSignalHit } from "../pii-signals/match-pii-signals";
import {
  collectStoredColumnCandidates,
  ownerEntity,
  type ColumnCandidate,
  type ColumnEvidence,
  type DynamicSchemaSite,
  type EmptyTable,
} from "./column-catalog";
import {
  declarationBlock,
  declaredLength,
  declaredNullable,
  declaredReference,
  declaredValidators,
  hasDocComment,
} from "./stored-field-details";
import { storedValue, unreadSourceMatches, unreadSourceSignals } from "./stored-field-rules";

/**
 * Stored fields (KDATAP-ac0e6f): the column catalog read for every type, one entry per field, with a
 * state, and the coverage totals. It adds no detection. A field is `personal` only when today's
 * detection matched a personal-data type on the field's declaration (its name line and the lines it continues on) and the field's own name is
 * an occurrence of that type by the detection's own name rule. Every other field is `unknown`,
 * which says the scanner has no result for it. The states `possible` and `not_personal` exist in the
 * shape and are never set here.
 */

/** Sources that declare a stored field. Record types, copy writes and configured keys are not fields. */
const STORAGE: ReadonlySet<ColumnEvidence> = new Set(["orm-field", "schema-object", "migration", "content-type", "prisma-model", "sql-ddl"]);

/** Sources that declare a model or table themselves; migrations and DDL repeat what a model says. */
const PRIMARY: ReadonlySet<ColumnEvidence> = new Set(["orm-field", "schema-object", "content-type", "prisma-model"]);

export interface StoredFieldInput {
  files: readonly FileInfo[];
  schemaFiles: readonly SchemaFile[];
  hits: readonly PiiSignalHit[];
  components: readonly Pick<DetectedComponent, "id" | "name" | "type" | "subType">[];
}

export interface StoredFieldResult {
  storedFields: StoredField[];
  coverage: StoredFieldCoverage;
}

/** The candidates that make fields: ghost-style objects count only on a table that also has a text column. */
function fieldCandidates(candidates: readonly ColumnCandidate[]): ColumnCandidate[] {
  const evidenced = new Set(candidates.filter((c) => c.evidence === "schema-object" && !c.allTypesOnly).map((c) => `${c.file}\u0000${c.table}`));
  return candidates.filter((candidate) => {
    if (!STORAGE.has(candidate.evidence)) return false;
    // `{ type: 'integer' }` in an object with no text column is more likely a JSON schema than a table.
    if (candidate.evidence === "schema-object" && candidate.allTypesOnly) return evidenced.has(`${candidate.file}\u0000${candidate.table}`);
    return true;
  });
}

function entityKey(candidate: ColumnCandidate): string {
  const owner = candidate.table ?? candidate.model ?? "?";
  return `${ownerEntity(owner) ?? owner.toLowerCase()}`;
}

interface Group {
  key: string;
  primaryFile?: string;
  entries: ColumnCandidate[];
}

/** One group per field: a model and the migrations that create its column are one field. */
function groupFields(candidates: readonly ColumnCandidate[]): Group[] {
  const byKey = new Map<string, ColumnCandidate[]>();
  for (const candidate of candidates) {
    const key = `${entityKey(candidate)}\u0000${candidate.column.toLowerCase()}`;
    const list = byKey.get(key) ?? [];
    list.push(candidate);
    byKey.set(key, list);
  }
  const groups: Group[] = [];
  for (const [key, entries] of byKey) {
    const primaryFiles = [...new Set(entries.filter((e) => PRIMARY.has(e.evidence)).map((e) => e.file))].sort();
    if (primaryFiles.length === 0) {
      // Migrations and DDL of two services repeat one table name; they are two tables.
      const byRoot = new Map<string, ColumnCandidate[]>();
      for (const entry of entries) {
        const root = storedValue(entry.file, "schema_root") ?? "";
        byRoot.set(root, [...(byRoot.get(root) ?? []), entry]);
      }
      for (const own of byRoot.values()) groups.push({ key, entries: own });
      continue;
    }
    // Several models of one name (Django apps) stay several fields; the migrations join the first.
    primaryFiles.forEach((file, index) => {
      const own = entries.filter((e) => PRIMARY.has(e.evidence) && e.file === file);
      groups.push({ key, primaryFile: file, entries: index === 0 ? [...own, ...entries.filter((e) => !PRIMARY.has(e.evidence))] : own });
    });
  }
  return groups;
}

const SOURCE_ORDER: ColumnEvidence[] = ["orm-field", "prisma-model", "content-type", "schema-object", "migration", "sql-ddl"];

function sourceRank(evidence: ColumnEvidence): number {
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

export function buildStoredFields(input: StoredFieldInput): StoredFieldResult {
  const { candidates, dynamicSchemas, emptyTables } = collectStoredColumnCandidates(input.files, input.schemaFiles);
  const filesByPath = new Map<string, FileInfo | SchemaFile>();
  for (const file of input.schemaFiles) filesByPath.set(file.path, file);
  for (const file of input.files) filesByPath.set(file.path, file);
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

  // Hits by file, for the classification: the detection's own matches on declaration lines.
  const hitsByFile = new Map<string, PiiSignalHit[]>();
  for (const hit of input.hits) {
    if (hit.location === "comment") continue;
    const list = hitsByFile.get(hit.evidence.filePath) ?? [];
    list.push(hit);
    hitsByFile.set(hit.evidence.filePath, list);
  }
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

  const fields: StoredField[] = groupFields(fieldCandidates(candidates)).map((group) => {
    const entries = [...group.entries].sort((a, b) => sourceRank(a.evidence) - sourceRank(b.evidence) || a.file.localeCompare(b.file) || a.line - b.line);
    const main = entries[0];
    const locations = [...new Map(entries.map((e) => [`${e.file}:${e.line}`, { file: e.file, line: e.line }])).values()].sort(
      (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
    );
    const lines = linesOf(main.file);
    const block = lines ? declarationBlock(lines, main.line) : undefined;
    const text = block?.text ?? "";
    const style = entries.find((e) => e.style !== undefined)?.style;
    const type = entries.find((e) => e.type !== undefined)?.type;
    let length = declaredLength(text);
    for (const entry of entries) {
      const entryLines = length === undefined ? linesOf(entry.file) : undefined;
      if (entryLines) length = declaredLength(declarationBlock(entryLines, entry.line).text);
    }
    const references = entries.find((e) => e.references !== undefined)?.references ?? declaredReference(text);
    const validators = declaredValidators(text);
    const nullable = declaredNullable(text, style);

    // Classification: a match of the detection on a declaration line, whose type the field's own name names.
    const classification = new Map<string, { type: string; ruleId?: string }>();
    for (const location of locations) {
      // The declaration from its name line to its last line (a call that continues on the next lines).
      const locationLines = linesOf(location.file);
      const last = locationLines ? declarationBlock(locationLines, location.line).end : location.line;
      // A typed Django model declares the foreign key column on the next line (`user_id: int`).
      const companion = locationLines && references !== undefined ? storedValue(locationLines[last] ?? "", "django_id_annotation") : undefined;
      const companionLine = companion === `${main.column}_id` ? last + 1 : undefined;
      for (const hit of hitsByFile.get(location.file) ?? []) {
        const onCompanion = companionLine !== undefined && hit.evidence.startLine <= companionLine && hit.evidence.endLine >= companionLine;
        if (!onCompanion && (hit.evidence.startLine > last || hit.evidence.endLine < location.line)) continue;
        const names = onCompanion ? [`${main.column}_id`] : [...new Set([main.column, ...entries.flatMap((e) => (e.property ? [e.property] : []))])];
        if (classification.has(hit.id) || !names.some((name) => hitNamesField(hit, name, (token) => isConcept(hit.id, location.file, token)))) continue;
        const ruleId = piiRuleIdForConcept(hit.id);
        classification.set(hit.id, { type: hit.id, ...(ruleId ? { ruleId } : {}) });
      }
    }
    const classified = [...classification.values()].sort((a, b) => a.type.localeCompare(b.type));
    const store = main.table ?? main.model ?? "?";
    const model = main.model !== undefined && main.model !== store ? main.model : undefined;
    const reasons: StoredFieldReason[] = classified.map((c) => ({ ...(c.ruleId ? { ruleId: c.ruleId } : {}), text: `The name of the field is an occurrence of ${c.type}.` }));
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
      state: classified.length > 0 ? ("personal" as const) : ("unknown" as const),
      types: classified.map((c) => c.type),
      possibleTypes: [],
      reasons,
      decidedBy: "scanner",
      ...ruleIdField(classified.map((c) => c.ruleId).filter((id): id is string => id !== undefined)),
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

  return { storedFields: fields, coverage: coverageOf(fields, input, dynamicSchemas, emptyTables) };
}

function coverageOf(
  fields: readonly StoredField[],
  input: StoredFieldInput,
  dynamicSchemas: readonly DynamicSchemaSite[],
  emptyTables: readonly EmptyTable[],
): StoredFieldCoverage {
  const storeKey = (store: string): string => ownerEntity(store) ?? store.toLowerCase();
  const stores = new Map<string, { personal: number }>();
  for (const field of fields) {
    const entry = stores.get(storeKey(field.store)) ?? { personal: 0 };
    if (field.state === "personal") entry.personal += 1;
    stores.set(storeKey(field.store), entry);
  }
  const notUnderstood: NotUnderstood[] = [];

  // Tables a schema file opens whose columns the catalog read none of.
  for (const table of emptyTables) {
    if (stores.has(storeKey(table.store))) continue;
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

  // Schema sources of a kind the catalog does not read, unless the fields of that store were read from another source.
  for (const signal of unreadSourceSignals()) {
    const style = signal.slice("unread_".length).replace(/_/g, "-");
    for (const file of input.files) {
      const matches = unreadSourceMatches(file, signal);
      if (matches.length === 0) continue;
      // A source is covered when the fields of every store it names were read from another source.
      const hint = (match: { value?: string }): string => match.value ?? path.basename(file.path, path.extname(file.path));
      const open = matches.filter((match) => !stores.has(storeKey(hint(match))));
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
      stores: new Set(own.map((field) => storeKey(field.store))).size,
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
    note: coverageNote(fields.length, stores.size, read, dataStores.length),
    notUnderstood,
  };
}

/**
 * What the list covers, in one sentence. The total number of fields of a repository is not known, so the
 * sentence names what was read and never gives a share.
 */
function coverageNote(fields: number, stores: number, read: readonly StoredFieldRead[], dataStores: number): string {
  const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
  const said =
    fields === 0
      ? "No stored field was read."
      : `${plural(fields, "stored field")} in ${plural(stores, "table or collection")}, read from ${read.map((entry) => `${entry.style} (${plural(entry.files, "file")})`).join(", ")}.`;
  const linked =
    dataStores > 0
      ? ` The scan found ${plural(dataStores, "data store")} and the list has ${plural(stores, "table or collection")}; the scanner does not link the two.`
      : "";
  return `${said} Other ways of declaring data in this repository may not be listed.${linked}`;
}
