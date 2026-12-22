# Stored fields

`scan()` lists every stored field it read and says how many fields it covers. The list and the totals are in two keys of the scan
result, next to `occurrences` and `dataItems`:

| Key | Type | Meaning |
| --- | --- | --- |
| `storedFields` | `StoredField[]` | One entry per column, property or key that a schema declares, of every type |
| `storedFieldCoverage` | `StoredFieldCoverage` | Totals, and what was found but not understood |

Types: `src/core/types/stored-field.ts`. Code: `src/analyze/stored-fields.ts` (the list), `src/analyze/column-catalog.ts` (the readers),
`src/analyze/stored-field-details.ts` (length, nullability, references, validators, comments) and `patterns/stored-fields.rules.yaml`
(what those words mean in each schema style).

## Why

The scanner reports a field when its name carries a personal-data word. Before this list, a field with no such word produced nothing, so
silence meant two things: "we looked and the scanner has no result" and "we did not understand the schema". The list gives every field a
result, and the coverage totals say how much of the schema was read.

## A field

```json
{
  "id": "stored_field:people.email",
  "store": "people",
  "model": "Person",
  "name": "email",
  "file": "src/person.entity.ts",
  "line": 6,
  "locations": [{ "file": "src/person.entity.ts", "line": 6 }],
  "source": "orm-field",
  "declaredType": "varchar",
  "length": 254,
  "nullable": false,
  "validators": ["IsEmail"],
  "docComment": true,
  "state": "classified",
  "classification": [{ "type": "pd:EmailAddress", "supportedBy": ["name"], "ruleId": "pii-signals/email-address" }],
  "producedByRules": ["pii-signals/email-address"]
}
```

| Property | Meaning |
| --- | --- |
| `id` | `stored_field:<store>.<name>`. Two models of one name in different files get `@<file>` added |
| `store`, `model` | The table or collection, else the model class; `model` is set when it differs |
| `name` | The column name (the `@map`, `@Column(name)`, tag or join column name when the schema gives one) |
| `file`, `line`, `locations` | Where the field is declared, and every declaration of it (a model and the migrations that create its column are one field) |
| `source` | `orm-field`, `schema-object`, `migration`, `content-type`, `prisma-model` or `sql-ddl` |
| `declaredType` | The type as the schema writes it |
| `length` | The declared length, when the declaration gives one |
| `nullable` | `true` or `false` when the declaration, or the default of its schema style, settles it; absent when unknown (Go struct tags) |
| `references` | The table or model the field points at, as written |
| `validators` | Names of validators, checks and validation decorators on the declaration (`IsEmail`, `validate_email`, `check`) |
| `docComment` | `true` when a comment is on the declaration line or directly above it (decorators and annotations between the two are skipped). `false` means none was found there |
| `state` | See below |
| `classification` | Set for `classified`: the personal-data type, `supportedBy` and the detection's `ruleId` |

Only properties the declaration settles are present, except `docComment`. A field that is not declared in a place the catalog reads is not listed.

### States

| State | Set today | Meaning |
| --- | --- | --- |
| `classified` | yes | The detection matched a personal-data type on the field's declaration line, and the field's own name is an occurrence of that type by the same name rule |
| `unclassified` | yes | The scanner read the field and has no result for it. This does not say the field is not personal |
| `candidate` | no | Later steps set it, with its reasons: "this may be personal, ask". It is a result of its own and is never counted as found |
| `not_personal` | no | Later steps set it, with its reason |

A state never claims more than was checked. Fields of `.sql` files are never `classified`: the detection does not read `.sql` files.

## Coverage

```json
{
  "stores": 12,
  "fields": 118,
  "classified": 9,
  "unclassified": 109,
  "candidate": 0,
  "notPersonal": 0,
  "storesWithNoClassifiedField": 7,
  "dataStoreComponents": 1,
  "notUnderstood": [
    {
      "kind": "unread_schema_source",
      "detail": "This file declares stored fields as rails annotate comment, which the scanner does not read.",
      "file": "app/models/invoice.rb",
      "line": 3,
      "store": "invoices",
      "style": "rails-annotate-comment"
    },
    {
      "kind": "dynamic_schema",
      "detail": "A Schema(...) schema is built in code, so its columns are not listed.",
      "file": "server/models.js",
      "line": 3
    }
  ]
}
```

- `stores` counts the stores (tables, collections, models) that have a field, by name with case and plurals folded.
- `classified`, `unclassified`, `candidate` and `notPersonal` add up to `fields`. A candidate is shown apart, never as found.
- `storesWithNoClassifiedField` counts the stores with fields and no classified field.
- `dataStoreComponents` counts the data store components of the scan (databases, caches). A field is not linked to a store component yet.
- `notUnderstood` is never counted as covered. Its kinds:
  - `table_without_fields`: a table is declared (`CREATE TABLE`, a Prisma model, `create_table`, `Schema::create`) and no column of it was read;
  - `dynamic_schema`: a schema call whose definition is built in code or spreads other objects (Mongoose `Schema`, Sequelize `define`, Drizzle tables);
  - `unread_schema_source`: a file in a schema style the catalog does not read, with the style named. A file is not listed when the stores it names have fields from another source (a Rails annotate comment for a table that `db/schema.rb` declares);
  - `store_without_schema`: a data store component of the scan, listed when the scan has no stored field at all.

## What the catalog reads

| Style | Fields | Not read |
| --- | --- | --- |
| TypeORM entities | `@Column`, `@PrimaryColumn`, `@PrimaryGeneratedColumn`, date columns, `@ManyToOne`/`@OneToOne` with `@JoinColumn` | `@ManyToMany`, `@OneToMany`, migrations (`unread_schema_source`) |
| Prisma | Scalar and enum fields, foreign key columns with their `@relation` target | Relation properties, types from another file |
| Django models | Every field class, `ForeignKey`, `OneToOneField`, `ManyToManyField` without `through` | A many-to-many with `through`, implicit `id`; a migration that names a model whose fields were not read from a models file (`unread_schema_source`) |
| Rails | `db/schema.rb` and `db/migrate` columns, `t.references` (as `<name>_id`) | Annotate comments (`unread_schema_source`), model validators |
| Laravel | `database/migrations` columns, `foreignId` with `constrained` | PHPDoc `@property` lines (`unread_schema_source`), `morphs`, request validation |
| JavaScript schema objects | Ghost-style table objects, Sequelize, Mongoose, Strapi content types, Medusa models, Drizzle tables, knex migrations | A schema built in code (`dynamic_schema`), Sequelize and TypeORM migration table objects |
| Go struct tags | Scalar fields of structs with a `gorm`, `db`, `bun`, `xorm`, `sql` or `pg` tag, and any field whose tag names its column (`db:"payload"` on a JSON map) | Relation fields, embedded structs, a struct that has only `json` tags and is stored as one JSON column |
| JPA | `@Entity` and `@MappedSuperclass` fields: scalars, annotated fields, owning relations, the two columns of a `@JoinTable` | Collections, `@Transient`, embedded types |
| Plain SQL | `CREATE TABLE` and `ALTER TABLE ... ADD COLUMN` | Anything but column definitions; `.sql` fields are never classified |
| C# Entity Framework | none | The whole style (`unread_schema_source`) |

The list is a mechanism, not a detector. It adds no detection heuristic; a field is `classified` only through what the detection already
finds.
