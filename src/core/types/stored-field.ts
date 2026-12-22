import type { RuleProvenance } from "./provenance";

/**
 * Stored fields (KDATAP-ac0e6f): every column, property or key that a schema declares, with a result.
 *
 * A state never claims more than the scanner checked:
 *   - `classified`: today's detection names a personal-data type for the field, and the entry says
 *     what supports it;
 *   - `unclassified`: the scanner read the field and has no result for it. This is not a statement
 *     that the field is not personal.
 *   - `candidate` ("this may be personal, ask") and `not_personal` are in the type so that later steps
 *     can set them with their reasons. No code sets them yet. A candidate is never counted as found.
 */
export type StoredFieldState = "classified" | "unclassified" | "candidate" | "not_personal";

/** What supports a classification. Only `name` exists today: a name rule of the detection matched the field. */
export type StoredFieldSupport = "name";

export interface StoredFieldClassification {
  /** Taxonomy id of the personal-data type, such as `pd:EmailAddress`. */
  type: string;
  supportedBy: StoredFieldSupport[];
  /** The rule of the detection that gave the type. */
  ruleId?: string;
}

/** Where the catalog read the field from. */
export type StoredFieldSource =
  | "orm-field"
  | "schema-object"
  | "migration"
  | "content-type"
  | "prisma-model"
  | "sql-ddl";

export interface StoredFieldLocation {
  file: string;
  line: number;
}

export interface StoredField extends RuleProvenance {
  /** `stored_field:<store>.<name>`; two models of one name in different files get `@<file>` added. */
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
  source: StoredFieldSource;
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
  /** Set when `state` is `classified`. */
  classification?: StoredFieldClassification[];
}

/** Something the scanner found and could not turn into stored fields. */
export type NotUnderstoodKind =
  | "store_without_schema"
  | "table_without_fields"
  | "dynamic_schema"
  | "unread_schema_source";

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

export interface StoredFieldCoverage {
  /** Stores (tables, collections, models) that have at least one stored field. */
  stores: number;
  fields: number;
  classified: number;
  /** Fields in `unclassified`. `candidate` and `not_personal` are counted apart and never as found. */
  unclassified: number;
  candidate: number;
  notPersonal: number;
  /** Stores with fields and no classified field. */
  storesWithNoClassifiedField: number;
  /** Data store components of the scan (databases, caches, queues of data). */
  dataStoreComponents: number;
  /** What the scanner found and did not understand. Not counted as covered. */
  notUnderstood: NotUnderstood[];
}
