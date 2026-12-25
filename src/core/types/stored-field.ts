import type { RuleProvenance } from "./provenance";

/**
 * Stored fields (KDATAP-ac0e6f): every column, property or key that a schema declares, with a result.
 *
 * One vocabulary with the evaluation of the scanner. A state never claims more than was checked:
 *   - `personal`: today's detection names a personal-data type for the field; `types` and `reasons` say which
 *     and why;
 *   - `possible`: a rule says the field may hold personal data and the code does not settle it; `reasons` says
 *     why, and `possibleTypes` names the types when the rule can (a free text can hold any). A possible field is
 *     never counted as found;
 *   - `not_personal`: a rule ruled the field out (a setting about email, the name of a product);
 *   - `unknown`: the scanner read the field and has no result for it. This is not a statement that the field
 *     is not personal.
 */
export type StoredFieldState = "personal" | "possible" | "not_personal" | "unknown";

/** Why a field has its state: the rule that decided and one plain sentence. */
export interface StoredFieldReason {
  ruleId?: string;
  text: string;
}

export interface StoredFieldLocation {
  file: string;
  line: number;
}

export interface StoredField extends RuleProvenance {
  /**
   * `stored_field:<store>.<name>@<file>`: the store is the model or table, never a variable, and the file of
   * the declaration always tells two models of one name apart (two services with a table of the same name).
   */
  id: string;
  /** The table or collection, else the model class. */
  store: string;
  /** The class or content-type name, when it differs from the store. */
  model?: string;
  name: string;
  /** Where the field is declared: its model if there is one, else its first migration or DDL. */
  file: string;
  line: number;
  /** Every place the field is declared (a model and its migrations are one field), sorted by path. */
  locations: StoredFieldLocation[];
  /**
   * The schema style the field was read from (`django-model`, `prisma-model`, `sql-ddl`, `mongoose-schema`). An
   * open string: patterns/stored-fields.rules.yaml names the styles, and a new reader adds new ones.
   */
  source: string;
  /** The type as the schema writes it (`EmailField`, `varchar`, `String`, `@Column` type), when it says one. */
  declaredType?: string;
  /** The declared length in characters, when the declaration gives one. */
  length?: number;
  /** True or false when the declaration, or the default of its schema style, settles it; absent when unknown. */
  nullable?: boolean;
  /** The table or model the field points at, as written. */
  references?: string;
  /** Names of the validators, checks and validation decorators on the declaration. */
  validators?: string[];
  /**
   * True when a comment sits on the declaration line or directly above it (decorators and annotations
   * between the two are skipped). False means no comment was found there, not that none exists elsewhere.
   */
  docComment: boolean;
  state: StoredFieldState;
  /** Taxonomy ids of the personal-data types, such as `pd:EmailAddress`; set when `state` is `personal`. */
  types: string[];
  /** Taxonomy ids the field may hold; set when `state` is `possible` and the rule names a type. */
  possibleTypes: string[];
  /** The reasons of the state, rule id and a short text. Empty for `unknown`. */
  reasons: StoredFieldReason[];
  /** Who set the state: `scanner` today; a person or the knowledge base later. */
  decidedBy: string;
}

/** Something the scanner found and could not turn into stored fields. */
export type NotUnderstoodKind =
  | "store_without_schema"
  | "table_without_fields"
  | "dynamic_schema"
  | "unread_schema_source"
  | "partly_read_schema_source";

export interface NotUnderstood {
  kind: NotUnderstoodKind;
  /** What was found, in one plain sentence. */
  detail: string;
  file?: string;
  line?: number;
  /** The table or component the note is about, when known. */
  store?: string;
  /** For `unread_schema_source`: the schema style the catalog cannot read. */
  style?: string;
}

/** One schema style the scan read, with what it gave. */
export interface StoredFieldRead {
  style: string;
  stores: number;
  fields: number;
  files: number;
}

export interface StoredFieldCoverage {
  /** Stores (tables, collections, models) that have at least one stored field. */
  stores: number;
  fields: number;
  personal: number;
  /** Fields in `unknown`. `possible` and `not_personal` are counted apart and never as found. */
  unknown: number;
  possible: number;
  notPersonal: number;
  /** Stores with fields and no personal field. */
  storesWithNoPersonalField: number;
  /**
   * What was read: the schema styles and the files they came from. Nothing here says what share of the
   * data of the repository this is, because the total is not known.
   */
  read: StoredFieldRead[];
  /** Data store components of the scan (databases, caches, queues of data), to set beside `stores`. */
  dataStoreComponents: number;
  /** One plain sentence on what the list covers and what it may leave out. */
  note: string;
  /** What the scanner found and did not understand. Not counted as covered. */
  notUnderstood: NotUnderstood[];
}
