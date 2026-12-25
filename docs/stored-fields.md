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
  "id": "stored_field:people.email@src/person.entity.ts",
  "store": "people",
  "model": "Person",
  "name": "email",
  "file": "src/person.entity.ts",
  "line": 6,
  "locations": [{ "file": "src/person.entity.ts", "line": 6 }],
  "source": "typeorm-entity",
  "declaredType": "varchar",
  "length": 254,
  "nullable": false,
  "validators": ["IsEmail"],
  "docComment": true,
  "state": "personal",
  "types": ["pd:EmailAddress"],
  "possibleTypes": [],
  "reasons": [{ "ruleId": "pii-signals/email-address", "text": "The name of the field is an occurrence of pd:EmailAddress." }],
  "decidedBy": "scanner",
  "producedByRules": ["pii-signals/email-address"]
}
```

| Property | Meaning |
| --- | --- |
| `id` | `stored_field:<store>.<name>@<file>`. The store is the model or table, never a variable. The file of the declaration is always in the id, so two services with a table of one name stay two fields |
| `store`, `model` | The table or collection, else the model class; `model` is set when it differs |
| `name` | The column name (the `@map`, `@Column(name)`, tag or join column name when the schema gives one) |
| `file`, `line`, `locations` | Where the field is declared, and every declaration of it (a model and the migrations that create its column are one field) |
| `source` | The schema style the field was read from (`django-model`, `prisma-model`, `sql-ddl`, `mongoose-schema`). An open string: the pack names the styles and a new reader adds new ones |
| `declaredType` | The type as the schema writes it |
| `length` | The declared length, when the declaration gives one |
| `nullable` | `true` or `false` when the declaration, or the default of its schema style, settles it; absent when unknown (Go struct tags) |
| `references` | The table or model the field points at, as written |
| `validators` | Names of validators, checks and validation decorators on the declaration (`IsEmail`, `validate_email`, `check`) |
| `docComment` | `true` when a comment is on the declaration line or directly above it (decorators and annotations between the two are skipped). `false` means none was found there |
| `state` | See below |
| `types` | The personal-data types of a `personal` field (`pd:EmailAddress`) |
| `possibleTypes` | The types a `possible` field may hold. Empty when it can hold any type (free text, open JSON) |
| `reasons` | One entry for each reason of the state: the `ruleId` and a short text. Empty for `unknown` |
| `decidedBy` | Who set the state: `scanner` today; a person or the knowledge base later |

The text of a doc comment is never copied: it may hold personal data, so `docComment` is only a flag. **An absent detail means "not known"**, everywhere: `length`, `nullable`, `references` and `validators` are left out when the declaration does not say them, and also when its text could not be read for this field (a line over 2000 characters, or a line with several declarations whose own words cannot be told apart). A style's default (`nullable` in a Django model) is then not used either. Only properties the declaration settles are present, except `docComment`, `types`, `possibleTypes`, `reasons` and `decidedBy`. A field that is not declared in a place the catalog reads is not listed.

### States

The words are the ones of the evaluation of the scanner.

| State | Set today | Meaning |
| --- | --- | --- |
| `personal` | yes | The detection matched a personal-data type on the field's declaration, and the field's own name is an occurrence of that type by the same name rule |
| `possible` | yes | A rule of `patterns/stored-field-decisions.rules.yaml` says the field may hold personal data and the code does not settle it. It is a result of its own: it adds no occurrence and no data item, and is never counted as found |
| `not_personal` | yes | A rule ruled the field out, such as a flag about email notices or the name of a product. Only a few kinds of field get it |
| `unknown` | yes | The scanner read the field and has no result for it. This does not say the field is not personal |

A match of the detection wins over the other states, and `possible` wins over `not_personal`. A state never claims more than was checked.

A field is `possible` when it is:

- free text, by its name (`notes`, `description`, `reason`), except in tables whose text is published or describes a kind of thing (products, translations, roles);
- open JSON, except a column named for settings, a list or a schema;
- the page a visitor came from or saw, or a search term;
- the value of a key that is itself data (a settings or custom-property table);
- a name that can be personal and whose table does not say, such as an `ip` or a text `created_by`.

A name that fits a type but whose table points to a thing or a status (`payments.state`, the country of a tax rate) stays `unknown`.

## Coverage

```json
{
  "stores": 12,
  "fields": 118,
  "personal": 9,
  "unknown": 97,
  "possible": 12,
  "notPersonal": 0,
  "storesWithNoPersonalField": 7,
  "read": [
    { "style": "django-model", "stores": 9, "fields": 90, "files": 4 },
    { "style": "prisma-model", "stores": 3, "fields": 28, "files": 1 }
  ],
  "dataStoreComponents": 2,
  "note": "118 stored fields in 12 tables or collections, read from Django models (4 files), Prisma schema (1 file). Other ways of declaring data in this repository may not be listed.",
  "notUnderstood": [
    {
      "kind": "unread_schema_source",
      "detail": "This file declares stored fields as diesel table, which the scanner does not read.",
      "file": "src/schema.rs",
      "line": 3,
      "store": "donors",
      "style": "diesel-table"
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

The coverage says what was read. It never gives a share of coverage, because the number of data fields of a repository is not known.

- `stores` counts the stores (tables, collections, models) that have a field, by name with case and plurals folded. The same name under two unrelated service roots is two stores, as it is two ids. The root of a service is the folder above its `db`, `migrations` or `schema` folder, or above `src/main` in a Maven or Gradle layout, else the folder of the file. Roots that are the same, or one above the other, are one service; the entries of a field and the count of stores use the same rule.
- `personal`, `unknown`, `possible` and `notPersonal` add up to `fields`. A possible field is shown apart, never as found.
- `storesWithNoPersonalField` counts the stores with fields and no personal field.
- `read` names each schema style that gave fields, with the stores, fields and files it gave. A style that is not in `read` was not read.
- `dataStoreComponents` counts the data store components of the scan (databases, caches). A field is not linked to a store component, so the two numbers are not compared.
- `note` is one sentence for people: what was read, with each style in words (`Prisma schema`; the label is in the pack beside the style), and that other ways of declaring data in the repository may not be listed.
- `notUnderstood` is never counted as covered. Its kinds:
  - `table_without_fields`: a table is declared (`CREATE TABLE`, a Prisma model, `create_table`, `Schema::create`) and no column of it was read;
  - `dynamic_schema`: a schema call whose definition is built in code or spreads other objects (Mongoose `Schema`, Sequelize `define`, Drizzle tables);
  - `partly_read_schema_source`: a style the catalog reads, in a file where something could not be read (an annotate line, a Django migration field, an Entity Framework entity whose class is not in the scan);
  - `unread_schema_source`: a file in a schema style the catalog does not read, with the style named. A file is not listed when the stores it names have fields from another source. The styles that are noted: Sequelize and TypeORM migration table objects, Diesel `table!` and Kotlin Exposed `Table` objects;
  - `store_without_schema`: a data store component of the scan, listed when the scan has no stored field at all.

Files in a language the scanner does not ingest (Elixir Ecto schemas, for one) are not seen, so nothing is noted for them. The `note` says so in general terms: other ways of declaring data may not be listed.

## What the catalog reads

| Style | Fields | Not read |
| --- | --- | --- |
| TypeORM entities | `@Column`, `@PrimaryColumn`, `@PrimaryGeneratedColumn`, date columns, `@ManyToOne`/`@OneToOne` with `@JoinColumn` | `@ManyToMany`, `@OneToMany`, migrations (`unread_schema_source`) |
| Prisma | Scalar and enum fields, foreign key columns with their `@relation` target | Relation properties, types from another file |
| Django models and migrations | Every field class, `ForeignKey`, `OneToOneField`, `ManyToManyField` without `through`; the `CreateModel` fields and `AddField` operations of a migration (a model with no models file is listed from them) | A many-to-many with `through`, implicit `id`, `AlterField` and `RemoveField` |
| Rails | `db/schema.rb` and `db/migrate` columns, `t.references` (as `<name>_id`), annotate comments, plain or markdown, in the class of a model (a table repeated in several files is one set of fields with every location; a form object, serializer or factory with a copy of the comment is no table), `t.string :a, :b` and several `t.` calls on a line | Model validators |
| Laravel | `database/migrations` columns, `$table->id()`, several `$table->...;` on a line, `foreignId` with `constrained`; PHPDoc `@property` lines (a model's `$table` names its table); the names in an Eloquent model's `$fillable`, `$guarded`, `$hidden`, `$casts`, `$attributes` and `casts()`, and its `#[Fillable]`, `#[Guarded]` and `#[Hidden]` attributes (names only, no type) | `@property-read` lines, relation methods, `morphs`, request validation |
| JavaScript schema objects | Ghost-style table objects, Sequelize, Mongoose, Strapi content types, Medusa models, Drizzle tables, knex migrations | A schema built in code (`dynamic_schema`), Sequelize and TypeORM migration table objects |
| Go struct tags | Scalar fields of structs with a `gorm`, `db`, `bun`, `xorm`, `sql` or `pg` tag, and any field whose tag names its column (`db:"payload"` on a JSON map) | Relation fields, embedded structs, a struct that has only `json` tags and is stored as one JSON column |
| JPA | `@Entity` and `@MappedSuperclass` fields: scalars, annotated fields, owning relations, the two columns of a `@JoinTable`, every name of `private String a, b;` | Collections, `@Transient`, `static` constants, embedded types |
| Plain SQL | `CREATE TABLE` (also one line, and several columns on a line) and `ALTER TABLE ... ADD COLUMN` | Anything but column definitions, `CREATE TABLE ... AS SELECT`; `.sql` fields are never `personal` |
| C# Entity Framework | The auto-properties of the classes that a `DbSet<T>`, `Entity<T>()`, `IEntityTypeConfiguration<T>` or `IdentityDbContext<T>` names, their base classes, and the value objects of `OwnsOne` | A property typed with a class of the scan (a relation), `[NotMapped]`, computed properties (`=> ...`, a getter with no setter body), private backing fields, a store that is not Entity Framework (Redis, document stores) |

A field that is read from a comment (an annotate block, a PHPDoc `@property` line) may be out of date: the comment can lag behind the schema. A Django app is read by replaying its migrations in order, so a removed or renamed field and a deleted model are not listed as created; when the order cannot be told the app is a `partly_read_schema_source`. A class name that stands for two classes of different namespaces is read only when the context's namespaces tell which one.

The list is a mechanism, not a detector. It adds no detection heuristic; a field is `personal` only through what the detection
finds, and `possible` or `not_personal` only through a rule.
