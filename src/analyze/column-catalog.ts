import path from "path";
import type { FileInfo } from "../core/types/file";
import { loadPiiSignalRules, ruleNameWords } from "../pii-signals/pii-signal-rules";
import { signalTokenMatcher } from "../pii-signals/signal-token";
import { conceptProfile, normalizeTypeName } from "./concept-profile";
import type { Node } from "web-tree-sitter";
import type { AnalyzedFile } from "./engine/analyzed-file";
import { analyzeSource, withParseTree } from "./engine/engine";
import type { FieldDeclaration, KeyDeclaration } from "./engine/types";
import { packForFile } from "./languages";
import { recordFacts, type RecordFacts } from "./json-record-keys";
import { schemaFileKind, type SchemaFile } from "../ingest/schema-files";
import { classEntity } from "../pii-signals/occurrence-group";
import { contentHas, migrationLine, nameHas, nameValue } from "./column-rules";
import { wordList } from "../rules/word-list";
import { spanHits, storedHas, storedHasFor, storedValues } from "./stored-field-rules";
import { sourceCandidates, type PartialSource } from "./stored-field-sources";

/**
 * Catalog of the stored columns a repository declares (KDATAP-33da4c): the closed set of
 * "where can this concept be stored" that a decision model chooses from, and that
 * grouping can link occurrences to. Deterministic, no model calls.
 *
 * Declarations come from four sources, each found on the parse tree (the engine's
 * class-field, key and call listings), not on raw text:
 *   - `orm-field`: Django `models.*Field` class attributes, TypeORM `@Column` properties,
 *     Sequelize `define` / `init` attribute objects, Mongoose `Schema` keys;
 *   - `schema-object`: ghost-style objects, `members: { email: { type: 'string' } }`;
 *   - `migration`: knex `createTable` / `table` / `alterTable` column calls, and helper
 *     calls that take a table and a column name (`helper.changeToType('users', 'email')`,
 *     `addColumn`);
 *   - `content-type`: strapi content types, a `collectionName` with `attributes`, in
 *     source or in a `schema.json` read with `JSON.parse` (ingestion keeps JSON files);
 *   - `record-type` (KDATAP-e3ff3c): TypeScript record types, an `interface` or object type
 *     alias with an `id` member and a created or updated timestamp member, the rows a client
 *     SDK or service reads and writes (`interface User { id; email; new_email; created_at }`).
 *     Parameter and option types, which carry neither, are not records. Record types are a
 *     fallback: where a repository declares storage for the concept (any source above), the
 *     stored columns decide and its DTO and response types, views of them, are left out.
 *
 * Storage schema files (KDATAP-fded10), read beside the source and passed in as
 * `SchemaFile`s, add two more:
 *   - `prisma-model`: `model User { email String @unique }` in `*.prisma`, the table from
 *     `@@map`, the column from `@map`; only `String` fields, never relations;
 *   - `sql-ddl`: `CREATE TABLE` column definitions and `ALTER TABLE ... ADD COLUMN` in
 *     `*.sql` (schema.sql, structure.sql, generated migrations). Used only for columns no
 *     other source declares, so a Prisma or ORM model and its generated SQL are one column.
 *
 * With `include: "configured"` the catalog also lists configured address keys
 * (KDATAP-6661dd): places a site keeps an address it configures for itself, named by a
 * literal key. Their `table` is `settings`, `config` or `env` and `evidence` is `setting`,
 * `config` or `env`:
 *   - literal-key reads: `settingsCache.get('members_support_address')`,
 *     `config.get('mail:from')`, `getSetting('x')`, `os.getenv('X')`;
 *   - member reads of a settings, config or env object: `process.env.EMAIL_FROM`,
 *     `env['EMAIL_FROM']`, `os.environ['X']`, Django `settings.DEFAULT_FROM_EMAIL`;
 *   - assignments in a settings module (`DEFAULT_FROM_EMAIL = ...` in settings.py), keys of
 *     config and default-settings files, including `default-settings.json`.
 */

export type ColumnEvidence =
  | "orm-field"
  | "schema-object"
  | "migration"
  | "content-type"
  | "record-type"
  | "copy-write"
  | "prisma-model"
  | "sql-ddl"
  | "comment-schema"
  | "setting"
  | "config"
  | "env";

/** Evidence kinds of configured address keys, which the catalog lists only on request. */
const CONFIGURED_EVIDENCE: ReadonlySet<ColumnEvidence> = new Set(["setting", "config", "env"]);

export interface ColumnLocation {
  file: string;
  line: number;
}

/** One declared column. `file` and `line` are the first location; `locations` lists all. */
export interface ColumnEntry {
  /** The table or collection name when known, else the model class. */
  table?: string;
  /** The class or content-type name when known. */
  model?: string;
  column: string;
  /** Set by the all-types read when the property or field name in the source differs from the column. */
  property?: string;
  file: string;
  line: number;
  evidence: ColumnEvidence;
  /** The declared column type as written (`EmailField`, `string`, `varchar`), when known. */
  type?: string;
  /**
   * A column named for something else that is written from the concept's value
   * (KDATAP-aef652): the first such write, e.g. `ContactInbox.create(source_id:
   * contact.phone_number)`. The entry itself is the column's storage declaration.
   */
  writtenFrom?: { file: string; line: number; value: string };
  /**
   * The schema style of the declaration (`django-model`, `prisma-model`, `sql-ddl`), set by the
   * readers for the stored-field list (KDATAP-ac0e6f). The concept catalog does not use it.
   */
  style?: string;
  /** The table or model the declaration points at, when the reader saw it outside the field's own text. */
  references?: string;
  /**
   * Set only by the all-types read: the declaration is of a type the concept catalog skips (a number, a
   * date, a relation), so the concept catalog never sees it.
   */
  allTypesOnly?: true;
  locations: ColumnLocation[];
}

/** A declaration found in one file, before the concept filter and the collapse. */
export type ColumnCandidate = Omit<ColumnEntry, "locations">;

/** Knex column builder methods; the first argument is the column name. */
const KNEX_COLUMN_METHODS = wordList("column-catalog", "knex_column_method");

/** Knex calls that open a table; the first argument is the table name. */
const KNEX_TABLE_CALLS = wordList("column-catalog", "knex_table_call");

/** Helper calls taking a table and a column name as their first two string arguments. */
const SQL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The all-types read (KDATAP-ac0e6f) keeps the columns the concept catalog skips. While it runs,
 * `isNonText` answers false and remembers that it skipped a type, so the reader can mark the candidate
 * `allTypesOnly`. Outside it, nothing changes. The read is synchronous, so the flag cannot leak.
 */
let allTypesRead = false;
let skippedType = false;

/** Whether the all-types read skipped a type since the last call; clears the flag. */
function takeSkippedType(): boolean {
  const skipped = skippedType;
  skippedType = false;
  return skipped;
}

const ALL_TYPES: { readonly allTypesOnly: true } = { allTypesOnly: true };

/** A table a schema file opens and the catalog read no column of (KDATAP-ac0e6f). */
export interface EmptyTable {
  file: string;
  line: number;
  store: string;
  style: string;
}

/** Collects the empty tables while the all-types read runs; undefined otherwise. */
let emptyTables: EmptyTable[] | undefined;

function isNonText(type: string | undefined): boolean {
  if (type === undefined) return false;
  // A nullable union (`number | null`) is its non-null member.
  const members = type.split("|").map((t) => t.trim()).filter((t) => t && !/^(?:null|undefined)$/.test(t));
  const single = members.length === 1 ? members[0] : type;
  const nonText = nameHas(single.replace(/^.*\./, "").trim(), "non_text_type");
  if (nonText && allTypesRead) {
    skippedType = true;
    return false;
  }
  return nonText;
}

/** Column candidates declared in one analyzed file, for any concept. */
export function columnCandidates(file: AnalyzedFile, filePath: string): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  for (const field of file.fieldDeclarations()) out.push(...ormFieldCandidates(field, filePath));
  for (const key of file.keyDeclarations()) out.push(...keyCandidates(key, filePath));
  out.push(...migrationCandidates(file, filePath));
  out.push(...recordTypeCandidates(file, filePath));
  out.push(...copyWriteCandidates(file, filePath));
  out.push(...configuredCandidates(file, filePath));
  return out;
}

// ---- configured address keys (KDATAP-6661dd) ------------------------------------------

type ConfiguredTable = "settings" | "config" | "env";
const TABLE_EVIDENCE: Record<ConfiguredTable, ColumnEvidence> = { settings: "setting", config: "config", env: "env" };

/** Words of an identifier, split at case changes and non-alphanumerics: `mail:from` -> mail, from. */
function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
}

/** Which kind of configuration a receiver or callee name stands for, or undefined. */
function configuredTable(name: string | undefined): ConfiguredTable | undefined {
  if (!name) return undefined;
  const words = wordsOf(name);
  if (words.some((word) => nameHas(word, "env_word"))) return "env";
  if (words.some((word) => nameHas(word, "settings_word"))) return "settings";
  if (words.some((word) => nameHas(word, "config_word"))) return "config";
  return undefined;
}

/**
 * Whether a source token (a column name, a settings key) is an occurrence of the concept.
 * It uses the scanner's own signal rules for the concept id (`pd:TelephoneNumber`: phone,
 * telephone, tel, mobile, cell, msisdn): the signal's token rule, and the rule's patterns
 * against the token's words, so `billing_phone` and `shippingPhone` match as well as `phone`.
 */
export function conceptNameMatcher(concept: string, filePath: string): (token: string) => boolean {
  const signal = signalTokenMatcher(concept, filePath);
  const patterns = loadPiiSignalRules().find((rule) => rule.id === concept)?.patterns ?? [];
  return (token) => {
    if (signal(token)) return true;
    const spaced = wordsOf(token).join(" ");
    return patterns.some((pattern) => pattern.test(spaced));
  };
}

/**
 * Whether a configured key is a value of the concept (KDATAP-6661dd, KDATAP-0df343). The
 * concept's profile (patterns/concept-profiles.yaml) supplies the rest. A key counts when
 * it names the concept as its last word (`ADMIN_EMAIL`, `SUPPORT_PHONE`), or names it
 * earlier and ends in a tail word (`EMAIL_FROM`, `PHONE_NUMBER`); or, when the profile
 * says role words suffice (email), it carries a role word (from, sender, reply_to,
 * support, noreply) on its own; otherwise a role word must come with the concept
 * (`SMS_PHONE`). A key ending in a negative word (`email_track_enabled`, `sender_name`)
 * is not one. Words are split at case changes and at `:`, `.`, `_`, `-`.
 */
function namesConceptValue(name: string, concept: string, filePath: string): boolean {
  const words = wordsOf(name);
  if (words.length === 0) return false;
  const isConcept = conceptNameMatcher(concept, filePath);
  const last = words[words.length - 1];
  return isConcept(last) || (words.slice(0, -1).some((word) => isConcept(word)) && conceptProfile(concept).tailWords.has(last));
}

export function isConfiguredAddressKey(key: string, concept: string, filePath: string): boolean {
  const words = wordsOf(key);
  if (words.length === 0) return false;
  const last = words[words.length - 1];
  const profile = conceptProfile(concept);
  const isConcept = conceptNameMatcher(concept, filePath);
  if (isConcept(last)) return true;
  const namesConcept = words.slice(0, -1).some((word) => isConcept(word));
  if (namesConcept && profile.tailWords.has(last)) return true;
  if (profile.negativeWords.has(last)) return false;
  // A role word names the address when it ends the key (`mail:from`) or the key ends in an
  // address word (`members_support_address`); `from_city`, `fromPackage` and
  // `hide_user_profiles_from_public` are not addresses.
  const roleEnds = profile.roleWords.has(last) || (profile.tailWords.has(last) && words.some((word) => profile.roleWords.has(word)));
  const hasRole = roleEnds || profile.roleRuns.some((run) => words.join("").includes(run));
  return hasRole && (profile.roleWordsSuffice || namesConcept);
}

/** A settings module (`settings.py`, `settings/base.py`) whose module variables are settings. */
function isPythonSettingsModule(filePath: string): boolean {
  return nameHas(filePath, "python_settings_module");
}

function isConfigFile(filePath: string): boolean {
  if (nameHas(filePath, "tool_config_file")) return false;
  return nameHas(filePath, "app_config_file");
}

/** Literal-key reads, env and settings member reads, settings-module variables, config keys. */
function configuredCandidates(file: AnalyzedFile, filePath: string): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  const add = (table: ConfiguredTable, column: string, line: number): void => {
    out.push({ table, column, file: filePath, line, evidence: TABLE_EVIDENCE[table] });
  };
  for (const access of file.memberAccesses()) {
    const table = configuredTable(access.receiverName);
    if (table && !access.called) add(table, access.name, access.line);
  }
  for (const call of file.invocations()) {
    const key = stringArgument(call.arguments[0]);
    if (key !== undefined && nameHas(call.callee, "setting_reader")) add(configuredTable(call.callee) ?? "settings", key, call.line);
  }
  if (isPythonSettingsModule(filePath)) {
    for (const variable of file.moduleVariables()) add("settings", variable.name, variable.line);
  }
  if (isConfigFile(filePath)) {
    for (const key of file.keyDeclarations()) if (key.value.kind !== "object") add("config", key.name, key.line);
  }
  return out;
}

/**
 * Default-settings JSON (ghost `default-settings.json`): groups of settings, each a key
 * with a `defaultValue` or a `type`. Returns nothing for other JSON.
 */
export function defaultSettingsCandidates(file: FileInfo): ColumnCandidate[] {
  if (!nameHas(file.path, "default_settings_json")) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.content);
  } catch {
    return [];
  }
  const lines = file.content.split(/\r?\n/);
  const out: ColumnCandidate[] = [];
  for (const group of Object.values(parsed as Record<string, unknown>)) {
    if (typeof group !== "object" || group === null) continue;
    for (const [key, setting] of Object.entries(group as Record<string, unknown>)) {
      if (typeof setting !== "object" || setting === null || !("defaultValue" in setting || "type" in setting)) continue;
      const line = lines.findIndex((text) => text.includes(`"${key}"`)) + 1;
      out.push({ table: "settings", column: key, file: file.path, line: Math.max(line, 1), evidence: "setting" });
    }
  }
  return out;
}

/** Django `models.*Field` attributes and TypeORM `@Column` properties. */
function ormFieldCandidates(field: FieldDeclaration, filePath: string): ColumnCandidate[] {
  takeSkippedType();
  const where = { file: filePath, line: field.line, evidence: "orm-field" as const };
  const init = field.initializer;
  // Pydantic `Field(...)` on a `BaseModel` is a message schema, not storage.
  if (init?.callee === "Field" || field.ownerBases.some((base) => nameHas(base, "pydantic_base"))) return [];
  // SQLAlchemy: `email: Mapped[str] = mapped_column(String)`, `phone = Column("phone_no", String)`.
  const mapped = /^Mapped\[(.*)\]$/.exec(field.typeAnnotation ?? "")?.[1];
  // `phone: Mapped[str | None]` with no `mapped_column` is a column too (the all-types read; a collection or a quoted class is a relation).
  if (allTypesRead && !init && mapped !== undefined && field.owner && field.ownerBases.length > 0) {
    if (storedHas(mapped, "sqlalchemy_relation_type")) return [];
    return [{ table: field.owner, model: field.owner, column: field.name, type: mapped, ...where, style: "sqlalchemy-mapped", ...ALL_TYPES }];
  }
  if (init && nameHas(init.callee, "sqlalchemy_column_call") && field.owner && field.ownerBases.length > 0) {
    const notText = mapped !== undefined && (isNonText(mapped.replace(/Optional\[(.*)\]/, "$1")) || !nameHas(mapped, "python_str_type"));
    if (notText && !allTypesRead) return [];
    const named = init.strings[0];
    const column = named && SQL_IDENTIFIER.test(named) ? named : field.name;
    return [{ table: field.owner, model: field.owner, column, ...(mapped ? { type: mapped } : {}), ...where, ...(allTypesRead ? { style: mapped ? "sqlalchemy-mapped" : "sqlalchemy-column" } : {}), ...(notText ? ALL_TYPES : {}) }];
  }
  // The all-types read also keeps Django foreign keys and one-to-one fields (ForeignKey does not end in "Field"),
  // and many-to-many fields (the model declares them, though their rows live in a join table), never the generic ones.
  // A many-to-many with `through=` keeps its rows in a model of its own, which is listed as that model's fields.
  const manyToMany = init !== undefined && storedHas(init.callee, "django_many_to_many") && init.options["through"] === undefined;
  const djangoRelation = allTypesRead && init !== undefined && nameHas(init.callee, "relation_field_class") && (manyToMany || !storedHas(init.callee, "not_a_column_type"));
  if (init && ((nameHas(init.callee, "orm_field_class") && !nameHas(init.callee, "relation_field_class")) || djangoRelation)) {
    // A model's field is `models.X`, or a bare imported field class (`PhoneNumberField`) on a
    // class with a base; `forms.X` and `serializers.X` are not columns.
    const qualified = init.calleeText.includes(".");
    const isModel = init.calleeText.startsWith("models.") || field.ownerBases.some((base) => nameHas(base, "model_base")) || (!qualified && field.ownerBases.some((base) => !nameHas(base, "non_model_base")));
    if (!isModel || isNonText(init.callee)) return [];
    // A relation that lives in another table (many-to-many) is not a field of this model.
    if (allTypesRead && !manyToMany && storedHas(init.callee, "not_a_column_type")) return [];
    return [{ ...(field.owner ? { table: field.owner, model: field.owner } : {}), column: field.name, type: init.callee, ...where, ...(allTypesRead ? { style: "django-model" } : {}), ...(takeSkippedType() || djangoRelation ? ALL_TYPES : {}) }];
  }
  let column = field.decorators.find((decorator) => nameHas(decorator.name, "typeorm_column_decorator"));
  // The all-types read also keeps the other column decorators (generated keys, date columns) and the
  // relations that own a foreign key column.
  let relation = false;
  if (!column && allTypesRead) {
    column = field.decorators.find((decorator) => storedHas(decorator.name, "typeorm_other_column_decorator"));
    if (!column) {
      const owner = field.decorators.find((decorator) => storedHas(decorator.name, "typeorm_relation_decorator"));
      const join = field.decorators.find((decorator) => decorator.name === "JoinColumn");
      if (owner && join) {
        column = { name: owner.name, strings: [], options: { name: join.options["name"] ?? join.strings[0] ?? `${field.name}Id`, type: "relation" } };
        relation = true;
      }
    }
  }
  if (!column) return [];
  const type = column.options["type"] ?? column.strings[0] ?? field.typeAnnotation;
  if (isNonText(type)) return [];
  const entity = field.ownerDecorators.find((decorator) => decorator.name === "Entity");
  const table = entity?.strings[0] ?? entity?.options["name"] ?? field.owner;
  return [
    {
      ...(table ? { table } : {}),
      ...(field.owner ? { model: field.owner } : {}),
      column: column.options["name"] ?? field.name,
      ...(type ? { type } : {}),
      ...where,
      ...(allTypesRead ? { style: "typeorm-entity", property: field.name } : {}),
      ...(takeSkippedType() || relation || !nameHas(column.name, "typeorm_column_decorator") ? ALL_TYPES : {}),
    },
  ];
}

/** Ghost-style schema objects, Sequelize and Mongoose attribute objects, strapi content types. */
function keyCandidates(key: KeyDeclaration, filePath: string): ColumnCandidate[] {
  takeSkippedType();
  const base = { column: key.name, file: filePath, line: key.line };
  const typeText = key.value.strings["type"];
  const container = key.container;
  if (key.path[0] === "attributes" && key.ownerSiblings["collectionName"] !== undefined && key.value.kind === "object") {
    if (typeText === undefined || isNonText(typeText)) return [];
    if (allTypesRead && storedHas(typeText, "not_a_column_type")) return [];
    const model = key.ownerSiblings["info.name"] ?? key.ownerSiblings["info.displayName"] ?? key.ownerSiblings["info.singularName"];
    return [{ table: key.ownerSiblings["collectionName"], ...(model ? { model } : {}), type: typeText, evidence: "content-type", ...base, ...(allTypesRead ? { style: "content-type" } : {}), ...(takeSkippedType() ? ALL_TYPES : {}) }];
  }
  // Medusa DML: `model.define('customer', { phone: model.text().nullable() })`; the chain's
  // first call names the type, the define name is the table.
  if (container && key.path.length === 0 && container.callee === "define" && key.value.callRoot?.receiver === "model") {
    const type = key.value.callRoot.method;
    if (isNonText(type)) return [];
    // A link to another model (belongsTo, hasMany) is not a field of this one.
    if (allTypesRead && storedHas(type, "not_a_column_type")) return [];
    const table = container.strings[0] ?? container.options["tableName"] ?? container.options["name"];
    const model = container.assignedTo ?? table;
    return [{ ...(table ? { table } : {}), ...(model ? { model } : {}), type, evidence: "orm-field", ...base, ...(allTypesRead ? { style: "medusa-model" } : {}), ...(takeSkippedType() ? ALL_TYPES : {}) }];
  }
  // Drizzle: `pgTable('users', { email: text('email').unique() })`, the call's first string is the column.
  if (container && key.path.length === 0 && nameHas(container.callee, "drizzle_table_call") && container.position === 1) {
    const type = key.value.callRoot?.method;
    if (!type || key.value.callRoot?.receiver) return [];
    const notText = !nameHas(type, "drizzle_text_type");
    if (notText && !allTypesRead) return [];
    const column = /^[A-Za-z_]+\(\s*["'`]([A-Za-z0-9_]+)["'`]/.exec(key.value.text)?.[1] ?? key.name;
    const table = container.strings[0] ?? container.assignedTo;
    return [{ ...(table ? { table } : {}), ...(container.assignedTo ? { model: container.assignedTo } : {}), type, evidence: "orm-field", ...base, column, ...(allTypesRead ? { style: "drizzle-table" } : {}), ...(notText ? ALL_TYPES : {}) }];
  }
  // Mongoose sub-documents: `name: { first: String, last: String }` stores `name.first` and `name.last`. An object that
  // has a `type` key is one path with options, and an object under an option (`default: {...}`) is a value.
  const outer = key.outerContainer;
  if (allTypesRead && outer && !container && key.path.length > 0 && outer.callee === "Schema" && outer.constructed && outer.position === 0) {
    if (key.ownerKeys.includes("type") || storedHas(key.name, "mongoose_option_key") || key.path.some((step) => storedHas(step, "mongoose_option_key"))) return [];
    const leafType = key.value.kind === "object" ? typeText : key.value.text.slice(0, 80);
    if (leafType === undefined || isNonText(leafType)) return [];
    const table = outer.assignedTo;
    return [{ ...(table ? { table, model: table } : {}), column: [...key.path].reverse().concat(key.name).join("."), file: filePath, line: key.line, type: leafType, evidence: "orm-field", style: "mongoose-schema", ...ALL_TYPES }];
  }
  if (container && key.path.length === 0) {
    const sequelizeDefine = container.callee === "define" && container.position === 1 && container.strings.length > 0;
    const sequelizeInit = container.callee === "init" && container.position === 0 && !container.constructed;
    const mongoose = container.callee === "Schema" && container.constructed && container.position === 0;
    if (!sequelizeDefine && !sequelizeInit && !mongoose) return [];
    // A Mongoose key is `email: String` or `email: { type: String }`; Sequelize needs `type`.
    // The all-types read also keeps a Mongoose key that is an array or a nested object.
    const nested = allTypesRead && mongoose && key.value.kind !== "object" && key.value.kind !== "name";
    const type = key.value.kind === "object" ? typeText : mongoose && key.value.kind === "name" ? key.value.text : nested ? key.value.text.slice(0, 80) : undefined;
    if (type === undefined || isNonText(type)) return [];
    const model = sequelizeDefine
      ? container.strings[0]
      : sequelizeInit
        ? (container.options["modelName"] ?? container.receiver)
        : container.assignedTo;
    const table = sequelizeDefine
      ? (container.options["tableName"] ?? container.strings[0])
      : sequelizeInit
        ? (container.options["tableName"] ?? container.options["modelName"] ?? container.receiver)
        : container.assignedTo;
    return [{ ...(table ? { table } : {}), ...(model ? { model } : {}), type, evidence: "orm-field", ...base, ...(allTypesRead ? { style: mongoose ? "mongoose-schema" : "sequelize-model" } : {}), ...(takeSkippedType() || nested ? ALL_TYPES : {}) }];
  }
  // Ghost-style: a table key at the top of the object, whose column keys carry a string `type`.
  if (key.path.length === 1 && !container && key.value.kind === "object" && typeText !== undefined) {
    const references = key.value.keys.includes("references");
    const nonText = isNonText(typeText);
    if (nonText && !allTypesRead) return [];
    if (references && !allTypesRead) return [];
    return [{ table: key.path[0], type: typeText, evidence: "schema-object", ...base, ...(allTypesRead ? { style: "schema-object" } : {}), ...(takeSkippedType() || references || nonText ? ALL_TYPES : {}) }];
  }
  return [];
}

/** Members of TypeScript record types: named object types with an `id` and a row timestamp. */
function recordTypeCandidates(file: AnalyzedFile, filePath: string): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  if (nameHas(filePath, "generated_file")) return out;
  for (const record of file.recordTypes()) {
    const names = new Set(record.members.map((member) => member.name));
    if (!names.has("id") || ![...names].some((name) => nameHas(name, "row_timestamp_member"))) continue;
    for (const member of record.members) {
      // Timestamps typed as strings (`email_confirmed_at`) hold no address.
      takeSkippedType();
      if (member.name === "id" || nameHas(member.name, "timestamp_suffix") || isNonText(member.type)) continue;
      out.push({ table: record.name, model: record.name, column: member.name, ...(member.type ? { type: member.type } : {}), file: filePath, line: member.line, evidence: "record-type", ...(takeSkippedType() ? ALL_TYPES : {}) });
    }
  }
  return out;
}

// ---- storage schema files (KDATAP-fded10) -------------------------------------------

/**
 * `model X { ... }` blocks of a Prisma schema: `String` fields, with `@map` and `@@map` names. The
 * all-types read also keeps every other scalar and enum field, and gives a foreign key column the model
 * its `@relation` points at; the relation property itself is not a column.
 */
export function prismaCandidates(file: SchemaFile): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  const lines = file.content.split(/\r?\n/);
  const enums = new Set(allTypesRead ? lines.flatMap((raw) => /^enum\s+([A-Za-z_]\w*)/.exec(raw.trim())?.[1] ?? []) : []);
  let model: string | undefined;
  let modelLine = 0;
  let fields: Array<{ name: string; column: string; line: number; type: string; allTypesOnly: boolean }> = [];
  let targets = new Map<string, string>();
  let table: string | undefined;
  lines.forEach((raw, index) => {
    const line = raw.replace(/\/\/.*$/, "").trim();
    const open = /^model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/.exec(line);
    if (open) {
      model = open[1];
      modelLine = index + 1;
      fields = [];
      targets = new Map();
      table = undefined;
      return;
    }
    if (!model) return;
    if (line.startsWith("}")) {
      if (fields.length === 0) emptyTables?.push({ file: file.path, line: modelLine, store: table ?? model, style: "prisma-model" });
      for (const field of fields) {
        const references = targets.get(field.name);
        out.push({
          table: table ?? model,
          model,
          column: field.column,
          type: field.type,
          file: file.path,
          line: field.line,
          evidence: "prisma-model",
          ...(allTypesRead ? { style: "prisma-model", property: field.name } : {}),
          ...(references ? { references } : {}),
          ...(field.allTypesOnly ? ALL_TYPES : {}),
        });
      }
      model = undefined;
      return;
    }
    const mapped = /^@@map\(\s*(?:name\s*:\s*)?["']([^"']+)["']/.exec(line);
    if (mapped) {
      table = mapped[1];
      return;
    }
    const field = /^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*\??(?:\[\])?)(.*)$/.exec(line);
    if (!field) return;
    const base = field[2].replace(/\?$/, "").replace(/\[\]$/, "");
    const relation = field[3].includes("@relation");
    if (allTypesRead && relation) {
      // `author User @relation(fields: [authorId], references: [id])`: authorId points at User.
      const owned = /@relation\([^)]*\bfields\s*:\s*\[([^\]]*)\]/.exec(field[3])?.[1];
      for (const name of owned?.split(",") ?? []) if (name.trim()) targets.set(name.trim(), base);
      return;
    }
    const text = nameHas(field[2], "prisma_string_type") && !relation;
    if (!text && !(allTypesRead && (storedHas(base, "prisma_scalar_type") || enums.has(base)))) return;
    const column = /@map\(\s*(?:name\s*:\s*)?["']([^"']+)["']/.exec(field[3])?.[1] ?? field[1];
    fields.push({ name: field[1], column, line: index + 1, type: text ? "String" : base, allTypesOnly: !text });
  });
  return out;
}

/** Words that open a table constraint, not a column, inside `CREATE TABLE (...)`. */
const SQL_CONSTRAINT = /^(?:constraint|primary|unique|foreign|key|index|check|exclude|fulltext|spatial|period|like)\b/i;

function sqlName(text: string): string {
  // `"public"."users"`, `` `users` ``, `[dbo].[users]` -> users
  const parts = text.split(".");
  return parts[parts.length - 1].replace(/^["`\[]|["`\]]$/g, "");
}

/** `CREATE TABLE` column definitions and `ALTER TABLE ... ADD [COLUMN]` in SQL DDL. */
export function sqlCandidates(file: SchemaFile): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  const NAME = String.raw`(?:"[^"]+"|\x60[^\x60]+\x60|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)`;
  const QUALIFIED = `${NAME}(?:\\s*\\.\\s*${NAME})*`;
  const createTable = new RegExp(`^\\s*create\\s+(?:(?:global\\s+|local\\s+)?(?:temporary|temp|unlogged)\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?(${QUALIFIED})\\s*\\(?`, "i");
  const columnDef = new RegExp(`^\\s*(${NAME})\\s+([A-Za-z_][A-Za-z0-9_ ]*?)(?:\\s*\\(|\\s|,|$)`, "i");
  const addColumn = new RegExp(`^\\s*alter\\s+table\\s+(?:only\\s+)?(?:if\\s+exists\\s+)?(${QUALIFIED})\\s+add\\s+(?:column\\s+)?(?:if\\s+not\\s+exists\\s+)?(${NAME})\\s+([A-Za-z_][A-Za-z0-9_ ]*)`, "i");
  const lines = file.content.split(/\r?\n/);
  let table: string | undefined;
  let tableStart = 0;
  let tableLine = 0;
  let opened = false;
  let depth = 0;
  // A column definition starts right after the opening bracket or after a comma at depth 1; any other
  // text at depth 1 continues the definition before it (`DEFAULT now()` on its own line).
  let expectColumn = false;
  // A table-level `FOREIGN KEY (col) REFERENCES target` names the target of a column defined before it.
  const foreignKey = new RegExp(`foreign\\s+key\\s*\\(\\s*(${NAME})\\s*\\)\\s*references\\s+(${QUALIFIED})`, "i");
  const referenceOf = new Map<string, string>();

  const finishTable = (): void => {
    if (table === undefined) return;
    for (const candidate of out.slice(tableStart)) {
      const target = referenceOf.get(candidate.column);
      if (target && !candidate.references) candidate.references = target;
    }
    if (opened && out.length === tableStart) emptyTables?.push({ file: file.path, line: tableLine, store: table, style: "sql-ddl" });
    table = undefined;
    opened = false;
    depth = 0;
    expectColumn = false;
  };

  const readSegment = (text: string, lineNo: number): void => {
    if (table === undefined) return;
    if (allTypesRead) {
      const fk = foreignKey.exec(text);
      if (fk) referenceOf.set(sqlName(fk[1]), sqlName(fk[2]));
    }
    const def = columnDef.exec(text);
    if (!def || SQL_CONSTRAINT.test(def[1])) return;
    const type = def[2].trim().split(/\s+/)[0];
    takeSkippedType();
    if (!isNonText(type)) out.push({ table, column: sqlName(def[1]), type, file: file.path, line: lineNo, evidence: "sql-ddl", ...(allTypesRead ? { style: "sql-ddl" } : {}), ...(takeSkippedType() ? ALL_TYPES : {}) });
  };

  /** Reads the text of a line inside a table; returns what follows the closing bracket, or "" while the table stays open. */
  const readBody = (text: string, lineNo: number): string => {
    let segment = -1;
    let quote: string | undefined;
    const flush = (end: number): void => {
      if (segment >= 0) readSegment(text.slice(segment, end), lineNo);
      segment = -1;
    };
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quote) {
        if (char === quote) quote = undefined;
        continue;
      }
      if (char === "'" || char === '"' || char === "`") {
        quote = char;
        if (depth === 1 && expectColumn && segment < 0) {
          segment = i;
          expectColumn = false;
        }
        continue;
      }
      if (char === "(") {
        depth += 1;
        if (depth === 1) {
          opened = true;
          expectColumn = true;
        }
        continue;
      }
      if (char === ")") {
        depth -= 1;
        if (depth <= 0) {
          flush(i);
          finishTable();
          return text.slice(i + 1);
        }
        continue;
      }
      if (char === ";" && depth === 0) {
        finishTable();
        return text.slice(i + 1);
      }
      if (depth !== 1) continue;
      if (char === ",") {
        flush(i);
        expectColumn = true;
      } else if (expectColumn && segment < 0 && !/\s/.test(char)) {
        segment = i;
        expectColumn = false;
      }
    }
    flush(text.length);
    return "";
  };

  lines.forEach((raw, index) => {
    let line = raw.replace(/--.*$/, "");
    for (let guard = 0; guard < 64 && line.trim() !== ""; guard += 1) {
      if (table !== undefined) {
        line = readBody(line, index + 1);
        continue;
      }
      const created = createTable.exec(line);
      if (created) {
        table = sqlName(created[1]);
        tableStart = out.length;
        tableLine = index + 1;
        referenceOf.clear();
        depth = 0;
        opened = false;
        expectColumn = false;
        line = line.slice(created[0].length - (created[0].endsWith("(") ? 1 : 0));
        // `CREATE TABLE t AS SELECT ...` and `... LIKE other` have no column list of their own.
        if (line.trim() !== "" && !line.trimStart().startsWith("(")) {
          table = undefined;
          const semicolon = line.indexOf(";");
          line = semicolon >= 0 ? line.slice(semicolon + 1) : "";
        }
        continue;
      }
      const added = addColumn.exec(line);
      if (added) {
        const type = added[3].trim().split(/\s+/)[0];
        takeSkippedType();
        if (!isNonText(type)) out.push({ table: sqlName(added[1]), column: sqlName(added[2]), type, file: file.path, line: index + 1, evidence: "sql-ddl", ...(allTypesRead ? { style: "sql-ddl" } : {}), ...(takeSkippedType() ? ALL_TYPES : {}) });
      }
      // Another statement after a `;` on the same line.
      const semicolon = line.indexOf(";");
      line = semicolon >= 0 ? line.slice(semicolon + 1) : "";
    }
  });
  return out;
}

// ---- JPA entities and Go structs, read from parse-only trees (KDATAP-fded10) ---------

type Annotation = { name: string; args: Record<string, string>; text: string; row: number };

function annotationsOf(modifiers: Node | null | undefined): Annotation[] {
  const out: Annotation[] = [];
  for (const child of modifiers?.namedChildren ?? []) {
    if (!child || (child.type !== "annotation" && child.type !== "marker_annotation")) continue;
    const name = child.childForFieldName("name")?.text.split(".").pop() ?? "";
    const args: Record<string, string> = {};
    for (const pair of child.childForFieldName("arguments")?.namedChildren ?? []) {
      if (pair?.type !== "element_value_pair") continue;
      const key = pair.childForFieldName("key")?.text;
      const value = pair.childForFieldName("value");
      if (key && value?.type === "string_literal") args[key] = value.text.replace(/^"|"$/g, "");
    }
    out.push({ name, args, text: child.text, row: child.startPosition.row });
  }
  return out;
}

/** JPA `@Entity` classes: `String` fields, the column from `@Column(name)`, the table from `@Table(name)`. */
export function jpaCandidates(file: FileInfo): ColumnCandidate[] {
  if (!file.content.includes("@Entity") && !(allTypesRead && file.content.includes("@MappedSuperclass"))) return [];
  return (
    withParseTree("java", file.content, (root) => {
      const out: ColumnCandidate[] = [];
      for (const cls of root.descendantsOfType("class_declaration")) {
        if (!cls) continue;
        const classAnnotations = annotationsOf(cls.namedChildren.find((c) => c?.type === "modifiers"));
        const annotated = (list: readonly Annotation[], signal: string): Annotation | undefined => list.find((a) => storedHas(a.name, signal));
        // The all-types read also keeps the fields of a mapped superclass (a base class whose columns every
        // subclass table has); the concept catalog never read them.
        const mappedSuperclass = allTypesRead && annotated(classAnnotations, "jpa_mapped_superclass") !== undefined;
        if (!mappedSuperclass && !annotated(classAnnotations, "jpa_entity")) continue;
        const model = cls.childForFieldName("name")?.text;
        if (!model) continue;
        const table = annotated(classAnnotations, "jpa_table")?.args["name"] ?? model;
        for (const field of cls.childForFieldName("body")?.namedChildren ?? []) {
          if (field?.type !== "field_declaration") continue;
          const typeText = field.childForFieldName("type")?.text ?? "";
          const modifiers = field.namedChildren.find((c) => c?.type === "modifiers");
          const annotations = annotationsOf(modifiers);
          const text = typeText === "String" && !mappedSuperclass;
          // A many-to-many relation stores no column on this table; its join table holds two (all-types read).
          const joinTable = allTypesRead ? annotated(annotations, "jpa_join_table") : undefined;
          if (joinTable) {
            for (const match of spanHits(joinTable.text, "jpa_join_column_name", "java")) {
              if (match.value === undefined) continue;
              out.push({
                table: joinTable.args["name"] ?? `${table}_${field.childForFieldName("declarator")?.childForFieldName("name")?.text ?? ""}`,
                column: match.value,
                type: "relation",
                file: file.path,
                line: joinTable.row + 1 + joinTable.text.slice(0, match.index).split("\n").length - 1,
                evidence: "orm-field",
                style: "jpa-entity",
                ...ALL_TYPES,
              });
            }
          }
          // The all-types read keeps fields of the other scalar types, fields a JPA annotation marks as
          // persisted, and the owning side of a relation, whose column is its join column.
          const owning = allTypesRead && annotations.some((a) => storedHas(a.name, "jpa_owning_relation"));
          const persisted =
            allTypesRead &&
            !text &&
            (owning || annotations.some((a) => storedHas(a.name, "jpa_field_annotation")) || storedHas(typeText, "jpa_scalar_type"));
          if (!text && !persisted) continue;
          if (annotated(annotations, "jpa_transient")) continue;
          // A static field is a constant of the class, never a column. The concept catalog has always kept a
          // static `String`; only the all-types read leaves it out.
          const constant = /\bstatic\b/.test(modifiers?.text ?? "");
          if (constant && (persisted || allTypesRead)) continue;
          const join = annotated(annotations, "jpa_join_column")?.args["name"];
          const declarators = field.namedChildren.filter((c): c is NonNullable<typeof c> => c?.type === "variable_declarator");
          // `private String first, last;` declares two fields; the concept catalog read the first only.
          declarators.forEach((declarator, position) => {
            const name = declarator.childForFieldName("name");
            if (!name) return;
            const column = owning
              ? (join ?? `${name.text}_id`)
              : (annotated(annotations, "jpa_column")?.args["name"] ?? name.text);
            out.push({
              table,
              model,
              column,
              type: text ? "String" : typeText,
              file: file.path,
              line: name.startPosition.row + 1,
              evidence: "orm-field",
              ...(allTypesRead ? { style: "jpa-entity", property: name.text } : {}),
              ...(owning ? { references: typeText } : {}),
              ...(text && position === 0 ? {} : ALL_TYPES),
            });
          });
        }
      }
      return out;
    }) ?? []
  );
}

/** The `key:"body"` pairs of a Go struct tag; which keys an ORM reads is in patterns/column-catalog.rules.yaml. */
const TAG_PAIR = /\b([A-Za-z_]\w*)\s*:\s*"([^"]*)"/g;

function snakeCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z])([A-Z][a-z])/g, "$1_$2").toLowerCase();
}

/** The column a Go struct tag names: `gorm:"column:x"`, `db:"x"`, `bun:"x"`, `xorm:"'x'"`; else the field in snake case. */
function goTagColumn(tag: string, field: string): string | undefined {
  for (const [, key, body] of tag.matchAll(TAG_PAIR)) {
    if (!nameHas(key, "go_orm_tag_key")) continue;
    if (body === "-" || body.startsWith("-;")) return undefined;
    const explicit = /(?:^|;)\s*column:([A-Za-z0-9_]+)/.exec(body)?.[1] ?? /'([A-Za-z0-9_]+)'/.exec(body)?.[1];
    if (explicit) return explicit;
    const first = body.split(",")[0];
    if (/^[a-z][a-z0-9_]*$/.test(first) && !nameHas(first, "go_orm_tag_keyword")) return first;
  }
  return snakeCase(field);
}

/** Go structs mapped by an ORM or SQL mapper tag: string fields, one column each. */
export function goStructCandidates(file: FileInfo): ColumnCandidate[] {
  if (!contentHas(file.content, "go_orm_struct_source")) return [];
  return (
    withParseTree("go", file.content, (root) => {
      const out: ColumnCandidate[] = [];
      for (const spec of root.descendantsOfType("type_spec")) {
        const model = spec?.childForFieldName("name")?.text;
        const struct = spec?.childForFieldName("type");
        if (!model || struct?.type !== "struct_type") continue;
        const fields = struct.namedChildren.find((c) => c?.type === "field_declaration_list")?.namedChildren ?? [];
        if (!fields.some((f) => f?.childForFieldName("tag") && nameHas(f.childForFieldName("tag")?.text ?? "", "go_orm_tag"))) continue;
        // A relation field (`User User gorm:"foreignKey:UserID"`) names the model its foreign key column points at.
        const targets = new Map<string, string>();
        if (allTypesRead) {
          for (const field of fields) {
            const tag = field?.childForFieldName("tag")?.text ?? "";
            const foreign = /\bforeignKey\s*:\s*([A-Za-z0-9_]+)/i.exec(tag)?.[1];
            const target = field?.childForFieldName("type")?.text.replace(/^[*\[\]]+/, "");
            if (foreign && target && storedHas(tag, "go_relation_tag_word")) targets.set(foreign, target);
          }
        }
        for (const field of fields) {
          const name = field?.childForFieldName("name");
          const type = field?.childForFieldName("type")?.text.replace(/^\*/, "");
          if (!field || !name || !type) continue;
          const text = nameHas(type, "go_string_type");
          const tag = field.childForFieldName("tag")?.text ?? "";
          // The all-types read keeps a scalar type, and any field whose tag names its column (`db:"x"` on a
          // JSON map or a nullable wrapper), unless the tag says the field is a relation.
          const stored = allTypesRead && !storedHas(tag, "go_relation_tag_word") && (storedHas(type, "go_scalar_type") || storedHas(tag, "go_column_tag"));
          if (!text && !stored) continue;
          const column = goTagColumn(tag, name.text);
          if (!column) continue;
          const references = targets.get(name.text);
          out.push({
            table: model,
            model,
            column,
            type,
            file: file.path,
            line: name.startPosition.row + 1,
            evidence: "orm-field",
            ...(allTypesRead ? { style: "go-struct", property: name.text } : {}),
            ...(references ? { references } : {}),
            ...(text ? {} : ALL_TYPES),
          });
        }
      }
      return out;
    }) ?? []
  );
}

// ---- copy columns (KDATAP-aef652) ------------------------------------------------------

/** Model methods that write attributes given as keywords. */
const MODEL_WRITE_METHODS = wordList("column-catalog", "model_write_method");

/**
 * Keyword arguments anywhere (`ContactInbox.create(source_id: contact.phone_number)`,
 * `ContactInboxWithContactBuilder.new(source_id: sender_email)`): candidate copy columns,
 * concept-free. `collapseColumns` keeps one only when the value names the concept and the
 * keyword is a storage column the call can be tied to.
 */
function copyWriteCandidates(file: AnalyzedFile, filePath: string): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  for (const call of file.invocations()) {
    for (const argument of call.arguments) {
      if (!argument.keyword || !SQL_IDENTIFIER.test(argument.keyword) || nameHas(argument.keyword, "generic_keyword")) continue;
      out.push({
        ...((call.receiverClass ?? call.receiverConstant ?? call.receiverAssociation)
          ? { model: call.receiverClass ?? call.receiverConstant ?? call.receiverAssociation }
          : {}),
        column: argument.keyword, file: filePath, line: call.line,
        evidence: "copy-write", writtenFrom: { file: filePath, line: call.line, value: argument.text },
      });
    }
  }
  return out;
}

/** The value a copy write stores names the concept: its last identifier (`contact.phone_number`, `phone`). */
function writesConceptValue(value: string, concept: string, _filePath: string): boolean {
  // One value: a variable or member chain, optionally indexed and transformed
  // (`@contact.phone_number.delete('+')`, `phone[:phone].to_s`); not a hash, list or literal.
  const text = value.trim();
  if (!VALUE_CHAIN.test(text)) return false;
  // The value read is the chain's last segment once transforms are dropped:
  // `mailing_list_user.email` is an email, `@incoming_email.message_id` is not.
  const segments = [...text.replace(/\([^()]*\)/g, "").replace(/\[[^\]]*\]/g, "").matchAll(/[A-Za-z_][A-Za-z0-9_]*[?!]?/g)].map((m) => m[0]);
  while (segments.length > 1 && VALUE_TRANSFORMS.has(segments[segments.length - 1])) segments.pop();
  const name = segments[segments.length - 1] ?? "";
  // A constant names a kind, not a value (`CustomerEvents.EMAIL_CHANGE_REQUEST`).
  if (nameHas(name, "not_a_value_name") || name === name.toUpperCase()) return false;
  // The concept's own head word names it (`sender_email`, `phone_identity`); the detection
  // matcher's looser tokens (`mail`, `address`) are not enough to call a column a copy.
  const head = ruleNameWords(concept)[0];
  return wordsOf(name).some((word) => word === head || word === `${head}s`);
}

/** Methods that transform a value without changing what it is. */
const VALUE_TRANSFORMS = wordList("column-catalog", "value_transform_method");

/** A variable or member chain with optional calls and index reads. */
const VALUE_CHAIN = /^[@$]{0,2}[A-Za-z_]\w*[?!]?(?:\[[^\]]*\]|\([^()]*\)|(?:\.|&\.|::|->)[A-Za-z_]\w*[?!]?)*$/;

/**
 * Rails `create_table :users do |t| t.string :email` and `add_column :users, :email, :string`;
 * Laravel `Schema::create('users', function (Blueprint $table) { $table->string('email') })`
 * and `Schema::table`. One table block at a time, by indentation-free brace or `do`/`end`
 * tracking of the opening call only: a column call names the table opened before it.
 */
export function migrationFileCandidates(file: SchemaFile): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  const source = file.kind === "rails" ? "rails" : "laravel";
  let table: string | undefined;
  let tableLine = 0;
  let tableColumns = 0;
  const closeTable = (): void => {
    if (allTypesRead && table !== undefined && tableColumns === 0) {
      emptyTables?.push({ file: file.path, line: tableLine, store: table, style: source === "rails" ? "rails-migration" : "laravel-migration" });
    }
  };
  const style = source === "rails" ? "rails-migration" : "laravel-migration";
  // `t.references :user` creates the column `user_id`, pointing at the association.
  const named = (type: string, column: string): { column: string; references?: string } =>
    allTypesRead && storedHas(type, "rails_reference_type") ? { column: `${column}_id`, references: column } : { column };
  const columnOf = (line: string, index: number, tag: boolean): ColumnCandidate | undefined => {
    // The all-types read keeps every column type but not the calls that are no column (an index, a drop).
    const kept = (type: string): boolean => nameHas(type, "migration_text_type") || (allTypesRead && !storedHas(type, "not_a_column_call") && endsAtBoundary(line, type));
    const def = migrationLine(line, source, "column");
    if (def?.type === undefined || def.column === undefined || !kept(def.type)) return undefined;
    const found = named(def.type, def.column);
    return { table, ...found, type: def.type, file: file.path, line: index + 1, evidence: "migration", ...(allTypesRead ? { style } : {}), ...(nameHas(def.type, "migration_text_type") && !tag ? {} : ALL_TYPES) };
  };
  file.content.split(/\r?\n/).forEach((line, index) => {
    const opened = migrationLine(line, source, "open_table");
    if (opened) {
      closeTable();
      table = opened.table;
      tableLine = index + 1;
      tableColumns = 0;
      return;
    }
    const added = source === "rails" ? migrationLine(line, source, "add_column") : undefined;
    const kept = (type: string): boolean => nameHas(type, "migration_text_type") || (allTypesRead && !storedHas(type, "not_a_column_call") && endsAtBoundary(line, type));
    if (added?.type !== undefined && added.table !== undefined && added.column !== undefined && kept(added.type)) {
      const found = named(added.type, added.column);
      out.push({ table: added.table, ...found, type: added.type, file: file.path, line: index + 1, evidence: "migration", ...(allTypesRead ? { style } : {}), ...(nameHas(added.type, "migration_text_type") ? {} : ALL_TYPES) });
      return;
    }
    if (table === undefined) return;
    const first = columnOf(line, index, false);
    if (first) {
      tableColumns += 1;
      out.push(first);
    }
    if (!allTypesRead) return;
    // More declarations on the same line: `t.string :a, :b` and `$table->string('a'); $table->string('b');`. Only the all-types read lists them.
    const seen = new Set(first ? [first.column] : []);
    const more: ColumnCandidate[] = [];
    const second = source === "rails" ? migrationLine(line, source, "second_column") : undefined;
    if (second?.type !== undefined && second.column !== undefined && !storedHas(second.type, "not_a_column_call")) {
      more.push({ table, ...named(second.type, second.column), type: second.type, file: file.path, line: index + 1, evidence: "migration", style, ...ALL_TYPES });
    }
    const statements = line.split(";");
    if (statements.length > 1) for (const statement of statements.slice(1)) {
      const next = columnOf(statement, index, true);
      if (next) more.push(next);
    }
    for (const candidate of more) {
      if (seen.has(candidate.column)) continue;
      seen.add(candidate.column);
      tableColumns += 1;
      out.push(candidate);
    }
  });
  closeTable();
  return out;
}

/**
 * Whether the type the migration rule captured is a whole word of the line, not a prefix of a longer one
 * (`t.index ["x"]` also matches the rule as the type `inde` and the column `x`).
 */
function endsAtBoundary(line: string, type: string): boolean {
  const index = line.indexOf(type);
  const next = line[index + type.length];
  return index >= 0 && (next === undefined || next === " " || next === "\t" || next === "(");
}

/** Candidates of one storage schema file. */
export function schemaFileCandidates(file: SchemaFile): ColumnCandidate[] {
  const candidates =
    file.kind === "prisma" ? prismaCandidates(file) : file.kind === "sql" ? sqlCandidates(file) : migrationFileCandidates(file);
  return candidates.filter((candidate) => !nameHas(candidate.table ?? "", "migration_scratch_table"));
}

/** Knex column calls inside a table call, and helpers taking a table and a column name. */
function migrationCandidates(file: AnalyzedFile, filePath: string): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  for (const call of file.invocations()) {
    const first = stringArgument(call.arguments[0]);
    if (first === undefined) continue;
    const where = { file: filePath, line: call.line, evidence: "migration" as const };
    if (KNEX_COLUMN_METHODS.has(call.callee)) {
      const table = call.ancestors?.find((ancestor) => KNEX_TABLE_CALLS.has(ancestor.callee) && ancestor.firstString !== undefined);
      takeSkippedType();
      if (!table || isNonText(call.callee === "specificType" ? stringArgument(call.arguments[1]) : call.callee)) continue;
      out.push({ table: table.firstString, column: first, type: call.callee, ...where, ...(allTypesRead ? { style: "knex-migration" } : {}), ...(takeSkippedType() ? ALL_TYPES : {}) });
    } else if (nameHas(call.callee, "migration_column_helper") && !nameHas(call.callee, "destructive_migration_helper")) {
      const column = stringArgument(call.arguments[1]);
      // Table and column names are identifiers; a label and a dotted path
      // (`CsvColumn("Employee email", "employee.email")`) name a report column, not storage.
      if (column === undefined || !SQL_IDENTIFIER.test(first) || !SQL_IDENTIFIER.test(column)) continue;
      // `addColumn('t', 'c', 'string')`, `createAddColumnMigration('t', 'c', { type: 'integer' })`.
      const type = stringArgument(call.arguments[2]) ?? call.options?.["type"];
      const references = call.options !== undefined && "references" in call.options;
      if (references && !allTypesRead) continue;
      takeSkippedType();
      if (isNonText(type)) continue;
      out.push({ table: first, column, ...(type ? { type } : {}), ...where, ...(allTypesRead ? { style: "knex-migration" } : {}), ...(takeSkippedType() || references ? ALL_TYPES : {}) });
    }
  }
  return out;
}

function stringArgument(argument: { text: string } | undefined): string | undefined {
  const match = argument ? /^(["'`])([^"'`\\]*)\1$/.exec(argument.text.trim()) : null;
  return match ? match[2] : undefined;
}

/**
 * Strapi content-type `schema.json`: `collectionName`, `info`, and `attributes` whose keys
 * carry a `type`. Returns nothing for JSON that is not a content type.
 */
export function contentTypeCandidates(file: FileInfo): ColumnCandidate[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.content);
  } catch {
    return [];
  }
  const schema = parsed as { collectionName?: unknown; info?: { displayName?: unknown; name?: unknown; singularName?: unknown }; attributes?: unknown };
  if (typeof schema?.collectionName !== "string" || typeof schema.attributes !== "object" || schema.attributes === null) return [];
  const model = [schema.info?.displayName, schema.info?.name, schema.info?.singularName].find((name): name is string => typeof name === "string");
  const lines = file.content.split(/\r?\n/);
  const out: ColumnCandidate[] = [];
  for (const [column, attribute] of Object.entries(schema.attributes as Record<string, unknown>)) {
    const type = (attribute as { type?: unknown } | null)?.type;
    takeSkippedType();
    if (typeof type !== "string" || isNonText(type)) continue;
    if (allTypesRead && storedHas(type, "not_a_column_type")) continue;
    const line = lines.findIndex((text) => text.includes(`"${column}"`)) + 1;
    out.push({ table: schema.collectionName, ...(model ? { model } : {}), column, type, file: file.path, line: Math.max(line, 1), evidence: "content-type", ...(allTypesRead ? { style: "content-type" } : {}), ...(takeSkippedType() ? ALL_TYPES : {}) });
  }
  return out;
}

/** Candidates of one file, whatever its language: parsed source, or a `schema.json`. */
export function candidatesForFile(file: FileInfo, analyzed: AnalyzedFile | undefined): ColumnCandidate[] {
  if (file.language === "java") return jpaCandidates(file);
  if (file.language === "go") return goStructCandidates(file);
  if (file.language === "json") {
    return path.basename(file.path) === "schema.json" ? contentTypeCandidates(file) : defaultSettingsCandidates(file);
  }
  const found = analyzed ? columnCandidates(analyzed, file.path) : [];
  return allTypesRead ? withModelNames(file, found) : found;
}

/** A Mongoose schema variable is stored under the name `mongoose.model("Name", schema)` gives it, not under the variable. */
function withModelNames(file: FileInfo, candidates: ColumnCandidate[]): ColumnCandidate[] {
  if (!candidates.some((candidate) => candidate.style === "mongoose-schema") || !file.content.includes("model")) return candidates;
  const names = spanHits(file.content, "mongoose_model_name", file.language);
  const schemas = spanHits(file.content, "mongoose_model_schema", file.language);
  const nameOf = new Map<string, string>();
  schemas.forEach((hit, index) => {
    const name = names[index]?.value;
    if (hit.value !== undefined && name !== undefined) nameOf.set(hit.value, name);
  });
  return candidates.map((candidate) => {
    const model = candidate.style === "mongoose-schema" && candidate.table !== undefined ? nameOf.get(candidate.table) : undefined;
    return model === undefined ? candidate : { ...candidate, table: model, model };
  });
}

/**
 * Whether a column is an occurrence of the concept: its name matches the concept's signal
 * rules (`email`, `sender_email`, `customerEmail`; `phone`, `billing_phone`), or its declared
 * type settles the concept in the concept's profile (`EmailField`, strapi `type: 'email'`,
 * `PossiblePhoneNumberField`).
 */
export function matchesConcept(candidate: ColumnCandidate, concept: string): boolean {
  if (candidate.evidence === "copy-write") return false;
  if (CONFIGURED_EVIDENCE.has(candidate.evidence)) return isConfiguredAddressKey(candidate.column, concept, candidate.file);
  // A schema file's column names the value itself: the concept is its last word, or comes
  // before an address word (`contact_email`, `phone_number`; not `mobile_footer`,
  // `phone_number_health_error`).
  if (schemaFileKind(candidate.file)) return namesConceptValue(candidate.column, concept, candidate.file);
  if (namesConceptValue(candidate.column, concept, candidate.file)) return true;
  return candidate.type !== undefined && conceptProfile(concept).typeHints.has(normalizeTypeName(candidate.type));
}

/** `include: "configured"` adds the configured address keys to the declared columns. */
export interface CatalogOptions {
  include?: "configured";
}

/**
 * Filter candidates by concept and collapse duplicates: the same table and column from the
 * same kind of evidence is one entry that lists every location (a column touched by many
 * migrations). Sorted by table, column, then file.
 */
export function collapseColumns(candidates: readonly ColumnCandidate[], concept: string, options: CatalogOptions = {}): ColumnEntry[] {
  const byKey = new Map<string, ColumnEntry>();
  for (const candidate of candidates) {
    if (CONFIGURED_EVIDENCE.has(candidate.evidence) && options.include !== "configured") continue;
    if (!matchesConcept(candidate, concept)) continue;
    const key = [candidate.evidence, candidate.table ?? "", candidate.model ?? "", candidate.column].join("\u0000");
    const location = { file: candidate.file, line: candidate.line };
    const known = byKey.get(key);
    if (!known) {
      byKey.set(key, { ...candidate, locations: [location] });
    } else if (!known.locations.some((l) => l.file === location.file && l.line === location.line)) {
      known.locations.push(location);
    }
  }
  // A storage column named for something else joins when the concept's value is written into it.
  for (const copy of copyColumns(candidates, concept)) {
    const key = [copy.evidence, copy.table ?? "", copy.model ?? "", copy.column].join("\u0000");
    if (!byKey.has(key)) byKey.set(key, { ...copy, locations: [{ file: copy.file, line: copy.line }] });
  }
  const entries = [...byKey.values()];
  const declaresStorage = entries.some((entry) => entry.evidence !== "record-type" && !CONFIGURED_EVIDENCE.has(entry.evidence));
  // SQL DDL fills in columns no model declares; a model and its generated SQL are one column.
  // Tables compare as entities: a Prisma model `User` and its SQL table `users` are one.
  const fold = (entry: ColumnEntry): string => `${ownerEntity(entry.table ?? "") ?? ""}.${entry.column.toLowerCase()}`;
  const modelled = new Set(
    entries.filter((entry) => entry.evidence !== "sql-ddl" && entry.evidence !== "record-type" && !CONFIGURED_EVIDENCE.has(entry.evidence)).map(fold),
  );
  return entries
    .filter((entry) => !declaresStorage || entry.evidence !== "record-type")
    .filter((entry) => entry.evidence !== "sql-ddl" || !modelled.has(fold(entry)))
    .map((entry) => {
      const locations = [...entry.locations].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
      return { ...entry, file: locations[0].file, line: locations[0].line, locations };
    })
    .sort((a, b) => (a.table ?? "").localeCompare(b.table ?? "") || a.column.localeCompare(b.column) || a.file.localeCompare(b.file));
}

/** Storage evidence: kinds that declare a stored column. */
const STORAGE_EVIDENCE: ReadonlySet<ColumnEvidence> = new Set([
  "orm-field", "schema-object", "migration", "content-type", "prisma-model", "sql-ddl",
]);

/**
 * Storage columns whose names do not name the concept but into which a model write stores
 * a value that does (`ContactInbox.create(source_id: contact.phone_number)` ->
 * contact_inboxes.source_id). The column's own storage declaration is returned, with the
 * write as `writtenFrom`; model and table are matched as entities (ContactInbox ~
 * contact_inboxes).
 */
/** An owner's entity, with `-es` plurals of -x/-ch/-sh/-ss/-z stems singular (contact_inboxes -> contact_inbox). */
export function ownerEntity(name: string): string | undefined {
  return classEntity(name)?.replace(/(x|ch|sh|ss|z)e$/, "$1");
}

function copyColumns(candidates: readonly ColumnCandidate[], concept: string): ColumnCandidate[] {
  // Storage columns not named for the concept, by column name, with their owners' entities.
  const storage = new Map<string, Array<{ candidate: ColumnCandidate; entities: Set<string> }>>();
  for (const candidate of candidates) {
    if (!STORAGE_EVIDENCE.has(candidate.evidence) || matchesConcept(candidate, concept)) continue;
    const entities = new Set([candidate.table, candidate.model].flatMap((owner) => (owner ? [ownerEntity(owner)] : [])).filter((e): e is string => !!e));
    const list = storage.get(candidate.column.toLowerCase()) ?? [];
    if (!list.some((known) => [...known.entities].some((e) => entities.has(e)))) list.push({ candidate, entities });
    storage.set(candidate.column.toLowerCase(), list);
  }
  const out = new Map<string, ColumnCandidate>();
  for (const write of candidates) {
    if (write.evidence !== "copy-write" || !write.writtenFrom) continue;
    if (!writesConceptValue(write.writtenFrom.value, concept, write.file)) continue;
    const owners = storage.get(write.column.toLowerCase());
    if (!owners) continue;
    // The call's model names the table, else the column name belongs to one table only.
    // A builder, creator or factory named after a model writes that model
    // (ContactInboxWithContactBuilder -> contact_inbox).
    const entity = write.model ? ownerEntity((nameValue(write.model, "model_writer_suffix") ?? write.model)) : undefined;
    const ownsEntity = (o: { entities: Set<string> }): boolean =>
      entity !== undefined && [...o.entities].some((e) => entity === e || entity.startsWith(`${e}_`));
    const tied = owners.filter(ownsEntity);
    const owner = tied.length === 1 ? tied[0] : tied.length === 0 && owners.length === 1 ? owners[0] : undefined;
    if (!owner) continue;
    const declared = owner.candidate;
    const key = `${declared.table}.${declared.column}`;
    if (!out.has(key)) out.set(key, { ...declared, evidence: "copy-write", writtenFrom: write.writtenFrom });
  }
  return [...out.values()];
}

/**
 * The stored columns the files declare for a concept (`email`). Parses each file with a
 * language pack and reads `schema.json` content types; the analysis engine must be
 * initialized (`initAnalysisEngine`).
 */
export function declaredColumns(
  files: readonly FileInfo[],
  concept: string,
  options: CatalogOptions = {},
  schemaFiles: readonly SchemaFile[] = [],
): ColumnEntry[] {
  return collapseColumns(collectColumnCandidates(files, schemaFiles), concept, options);
}

/**
 * The column candidates of every file, for any concept: parse once, then `collapseColumns`
 * per concept (KDATAP-7a094c). The analysis engine must be initialized.
 */
export function collectColumnCandidates(files: readonly FileInfo[], schemaFiles: readonly SchemaFile[] = []): ColumnCandidate[] {
  return collectColumnFacts(files, schemaFiles).candidates;
}

/**
 * Candidates and record-key facts (KDATAP-fb8019) in one parse of every file. The facts
 * say where object literals and function parameters flow, for `recordKeyColumns`.
 */
export function collectColumnFacts(
  files: readonly FileInfo[],
  schemaFiles: readonly SchemaFile[] = [],
): { candidates: ColumnCandidate[]; facts: RecordFacts } {
  const candidates: ColumnCandidate[] = schemaFiles.flatMap(schemaFileCandidates);
  const facts: RecordFacts = { keyFlows: [], sinks: [] };
  for (const file of files) {
    const pack = packForFile(file.language, file.path);
    const analyzed = pack ? analyzeSource(pack, file.content) : undefined;
    try {
      candidates.push(...candidatesForFile(file, analyzed));
      if (analyzed) {
        const found = recordFacts(analyzed, file.path);
        facts.keyFlows.push(...found.keyFlows);
        facts.sinks.push(...found.sinks);
      }
    } finally {
      analyzed?.dispose();
    }
  }
  return { candidates, facts };
}

// ---- the all-types read (KDATAP-ac0e6f) -------------------------------------------------

/** A schema the code builds at run time, so the catalog cannot read its columns. */
export interface DynamicSchemaSite {
  file: string;
  line: number;
  /** The call that declares the schema (`Schema`, `define`, `pgTable`). */
  callee: string;
  reason: "object-built-in-code" | "spread";
}

/** A call that declares a schema from an object that is not written out (a variable, a call, a spread). */
function dynamicSchemaSites(analyzed: AnalyzedFile, file: FileInfo): DynamicSchemaSite[] {
  const out: DynamicSchemaSite[] = [];
  if (file.language !== "javascript" && file.language !== "typescript") return out;
  for (const call of analyzed.invocations()) {
    if (!storedHasFor(call.callee, "dynamic_schema_call", file.language)) continue;
    // `define` names a table only in a file that uses Sequelize.
    if (call.arguments.length === 0) continue;
    const definition = call.arguments.find((argument) => !/^(["'`])/.test(argument.text.trim()) && argument.keyword === undefined);
    if (!definition) continue;
    if (call.callee === "define" && !storedHas(file.content, "sequelize_source")) continue;
    const text = definition.text.trim();
    if (text.startsWith("{")) {
      if (/(?:^|[{,]\s*)\.\.\./.test(text)) out.push({ file: file.path, line: call.line, callee: call.callee, reason: "spread" });
    } else if (/^[A-Za-z_$][\w$.]*(?:\(.*\))?$/s.test(text)) {
      out.push({ file: file.path, line: call.line, callee: call.callee, reason: "object-built-in-code" });
    }
  }
  return out;
}

/**
 * The column candidates of every file with every column type kept, for the stored-field list. It reads
 * the same sources as `collectColumnFacts`; the candidates it adds are marked `allTypesOnly`, and the
 * others are the ones `collectColumnFacts` returns. It also lists the schema calls that are built in
 * code. The analysis engine must be initialized.
 */
/** What the all-types read of the stored columns gives; the scan reads it once and shares it. */
export type StoredCatalog = ReturnType<typeof collectStoredColumnCandidates>;

export function collectStoredColumnCandidates(
  files: readonly FileInfo[],
  schemaFiles: readonly SchemaFile[] = [],
): { candidates: ColumnCandidate[]; dynamicSchemas: DynamicSchemaSite[]; emptyTables: EmptyTable[]; partialSources: PartialSource[] } {
  allTypesRead = true;
  skippedType = false;
  emptyTables = [];
  try {
    const candidates: ColumnCandidate[] = schemaFiles.flatMap(schemaFileCandidates);
    const dynamicSchemas: DynamicSchemaSite[] = [];
    for (const file of files) {
      const pack = packForFile(file.language, file.path);
      const analyzed = pack ? analyzeSource(pack, file.content) : undefined;
      try {
        candidates.push(...candidatesForFile(file, analyzed));
        if (analyzed) dynamicSchemas.push(...dynamicSchemaSites(analyzed, file));
      } finally {
        analyzed?.dispose();
      }
    }
    const sources = sourceCandidates(files);
    candidates.push(...sources.candidates);
    return { candidates, dynamicSchemas, emptyTables: emptyTables ?? [], partialSources: sources.partial };
  } finally {
    allTypesRead = false;
    skippedType = false;
    emptyTables = undefined;
  }
}
