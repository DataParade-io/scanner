# Stored-field census: labelling guide

A census lists every stored field of one schema file and says, for each, whether it holds personal data. This guide is everything a labeller needs. Read it fully before you open the code.

## The rules of the method

1. **Work from the source tree only.** Read the schema file and the code around it. Do not run the scanner, and do not open any scanner output, scan result, report, run record, mismatch file, or other labels of this layer. A label that comes from scanner output measures the scanner against itself.
2. **Read the file from the first line to the last.** Do not search for names such as `email` or `user` to find fields. A search finds the fields that are named like the types you already know, and those are the fields every method finds. The census exists to find the others.
3. **Label what the field holds, not what it is called.** Read what writes the field, what reads it, its column type, its validators, and the table it points to. A name is only evidence.
4. **When the code does not settle it, say so.** That is the state `possible`. A guess is worse than `possible`.
5. **One schema file, one census file.** If a schema spans several files, make one census per file.
6. **A second labeller does the same file without seeing your census.** Their differences are adjudicated by reading the code at the cited line.

## Where the file goes and how to check it

Put the census in the packet of the repository: `annotations/stored-fields/<name>.yaml`. The name of the YAML file does not matter. `file_path` inside it is the schema file, relative to the repository root.

Check your work with the validator, after `pnpm run build`. It reads only the census and the source. It never scans.

```bash
node dist/tests/benchmark/scripts/run-stored-field-report.js --census <census.yaml> --source <repository directory>
```

It fails on:

- a missing required value, or a value of the wrong kind;
- an unknown field name in the YAML;
- a duplicate id, or the same field twice in one entity;
- an unknown type (a type must be a concept of `patterns/personal-data-taxonomy.yaml`);
- a field name that is not on its `line`;
- a line past the end of the file;
- a field inside a `non_field` range;
- a line that the census must account for and does not (see "Complete and partial").

## What is a stored field

A stored field is a named slot that the code persists: a column, a model attribute that becomes a column, a key of a persisted document or record, a key of a file the program writes and reads back.

Count:

- every column, including keys, timestamps, flags and counters. Most are not personal; the census says so.
- a foreign key or a relation that stores a column (Django `ForeignKey`, TypeORM `@ManyToOne`, a `user_id` column). It is a stored field named for the relation.
- every key of a JSON, YAML or properties file that the program writes, when the file is the schema file of the census.

Do not count, but account for as `non_field`:

- imports, class and table headers, closing lines, decorators that belong to no field;
- comments, blank lines (blank lines need no entry);
- indexes, constraints, triggers (`index_or_constraint`);
- a relation that stores no column of its own, such as a reverse relation or a one-to-many collection (`no_stored_column`);
- methods, validators, computed properties and other code that is not a declaration of a stored field (`code_not_schema`).

## The three states

| State | Use it when | What to write |
| --- | --- | --- |
| `personal` | The code shows the field holds data about an identifiable person. | `type`: one concept of the taxonomy. `evidence_class`. |
| `possible` | The field could hold personal data and the code does not settle it. You can say what is open. | `evidence_class`. `possible_types` when you can name the types it could hold. |
| `not_personal` | The code shows the field holds no data about a person: a key of a non-person table, a timestamp, a flag, a name of a thing, a system or service name. | `evidence_class` when a name might mislead a reader (a role word on a field that holds a system name). |

The same name can be in any state. `entered_by` is `personal` when it is a foreign key to the person table, `possible` when it is free text that anything writes, and `not_personal` when the code only ever writes a service name into it.

Decide in this order:

1. Does something in the code settle what the field holds (a relation target, a validator, a column type, the single write site, a comment that says so)? Label it from that.
2. Does the code leave two or more readings open, and at least one is personal data? `possible`.
3. Otherwise `not_personal`.

A field that holds a person's data in some rows and a system's in others (a mixed actor) is `possible`, with `possible_types` for the personal reading.

Marking a field `possible` does not count as finding anything. The scorer reports possible fields apart.

## Types

Use the most specific concept the code supports. The concept ids are in `patterns/personal-data-taxonomy.yaml`. The data-item conventions in `tests/benchmark/README.md` ("Data-item conventions") apply: a person's key is `pd:UID`; an email address is `pd:EmailAddress` whatever the field is called; a sign-in name is `pd:Username`; a display name is `pd:Name`; address parts are their own concepts; a stored password hash is `pd:Password`. An id of a session, key or token is not `pd:UID`.

A field that holds personal data of two types (a free-text "contact" that holds an email or a phone number) is not one `personal` field: use `possible` with both `possible_types`.

## Evidence classes

Choose the one that says what made the label possible. If several apply, take the first row of this table that does.

| Class | Meaning | Example |
| --- | --- | --- |
| `stored_outside_database` | The field is stored in a file or a store that is not a database table. It comes first, because a store outside a database needs its own count whatever the name says. | A key of a settings or state file that the program writes to disk. |
| `settled_by_reference` | A reference, a validator or the column type settles the label, not the name. | A foreign key to the user table. An `inet` column. An email validator on a field with a neutral name. |
| `named_for_type` | The name says the type. | `email`, `phone_number`, `postal_code`. |
| `named_for_role` | The name says a role, and what the field holds comes from elsewhere. | `assessed_by`, `entered_by`, `handler`, `signed_off_by`. |
| `free_text_or_json` | Free text, or an open JSON or map column, that may hold personal data in places the schema does not show. | `remarks`, `message`, `payload`, `extra`. |

## The exposed mark

Add `exposed: true` to a label if, before you wrote it, you knew what the scanner reported for that field, or the field was named in a discussion of scanner results. An isolated labeller who followed rule 1 sets no `exposed` marks. Scores are reported with and without exposed labels.

## Complete and partial

A census is `complete` when you account for the whole file: every non-blank line is part of a labelled field (from `start_line` to `end_line`, or `line`) or inside a `non_field` range with a reason. The validator checks this, and a field you skipped shows as a line nobody accounts for.

A census is `partial` when you account only for the `entities` you list, and `partial_reason` says what you left out and why (for example, a generated section). Inside each listed entity every non-blank line must still be accounted for.

Prefer `complete`. Use `partial` for a file that is too large to finish, and list what remains.

`entities` are the containers of fields: a table, a model, a class, a schema object. Give the first and last line of each, header and closing line included. Every field names its entity, and its `line` lies inside it.

## Format

```yaml
version: stored-field-census/1
file_path: app/models.py            # the schema file, relative to the repository root
completeness: complete              # complete | partial
# partial_reason: "..."             # required when partial, forbidden when complete
defaults:                           # optional: values for every field that does not set its own
  review_state: proposed
  proposed_by: <your model name>
  proposed_at: "2026-12-22"
entities:
  - { name: Profile, from: 4, to: 13 }
non_field:
  - { from: 1, to: 1, reason: syntax }
  - { from: 4, to: 4, reason: syntax }
  - { from: 11, to: 13, reason: code_not_schema }
fields:
  - id: profile-user
    entity: Profile
    name: user                       # as written on `line`
    line: 5
    state: personal
    type: pd:UID
    evidence_class: settled_by_reference
    rationale: Foreign key to the auth user table.
  - id: profile-assessor
    entity: Profile
    name: assessor
    line: 7
    state: possible
    possible_types: [pd:Name, pd:EmailAddress]
    evidence_class: named_for_role
    rationale: Free-text column; the form writes a typed name and an import writes addresses.
  - id: profile-status
    entity: Profile
    name: status
    line: 9
    state: not_personal
    rationale: Choice list of a workflow state.
```

Field values:

| Key | Needed | Meaning |
| --- | --- | --- |
| `id` | yes | Unique in the census. |
| `entity` | yes | One of the census `entities`. |
| `name` | yes | The field name, exactly as it is written on `line`. |
| `line` | yes | The line that holds the name. |
| `start_line`, `end_line` | no | The first and last line of the declaration, when it starts above or ends below `line` (decorators, annotations, a multi-line call). |
| `state` | yes | `personal`, `possible` or `not_personal`. |
| `type` | personal only | A taxonomy concept. Not allowed on the other states. |
| `possible_types` | no, possible only | The types the field could hold. |
| `evidence_class` | personal and possible; optional for not personal | See above. |
| `exposed` | no | `true` when the scanner result was known to you. |
| `rationale` | yes | One sentence: what the code shows. Cite the write site or the reference when that is what settled it. |
| `review_state` | yes | `proposed` for a new label; `accepted` or `rejected` after review. |
| `proposed_by`, `proposed_at` | yes | Your model name and the date, as a quoted string. |
| `provenance` | no | The review record of a later change: `review_method`, `adjudicated_in_run`, `reviewed_by`, `reviewed_at`. Never write a person's name as assessor unless that person read the label. |

Set `start_line` and `end_line` so that the whole declaration lies in them. A scanner result that sits on a decorator or on a continuation line then still belongs to the field.

## Examples

All examples are invented.

| The code shows | State | Type | Class | Why |
| --- | --- | --- | --- | --- |
| `email = models.EmailField()` on `Customer` | personal | `pd:EmailAddress` | named_for_type | The name and the field type agree. |
| `contact_value = models.CharField()` and a validator that accepts only addresses | personal | `pd:EmailAddress` | settled_by_reference | The validator settles it; the name does not. |
| `handler = models.ForeignKey(User)` | personal | `pd:UID` | settled_by_reference | A key that points to a person. |
| `signed_off_by = models.CharField()` written with `request.user.email` in the only write site | personal | `pd:EmailAddress` | named_for_role | The role word names the use; the write site gives the type. |
| `assessor = models.CharField()` written from a form field and from a bulk import | possible | | named_for_role | A name, an address or a service name; the code does not say. |
| `remarks = models.TextField()` | possible | | free_text_or_json | Free text written by staff about customers. Whether it names a person is open. |
| `payload = models.JSONField(default=dict)` | possible | | free_text_or_json | An open map; nothing in the schema limits its keys. |
| `last_ip = models.GenericIPAddressField()` | personal | `pd:IPAddress` | settled_by_reference | The column type settles it. |
| `claimed_by = models.CharField()` written only with the name of a background job | not_personal | | named_for_role | The role word suggests a person, the single write site writes a job name. |
| `vendor_title = models.CharField()` on a vendor table | not_personal | | | The name of a business. |
| `parent = models.ForeignKey("self")` on a category table | not_personal | | | A key to a non-person row. |
| `created_at = models.DateTimeField(auto_now_add=True)` | not_personal | | | A timestamp of a row. |
| A key `account_name` in a JSON state file the tool writes to the user's home folder | personal | `pd:Username` | stored_outside_database | Stored in a file, not a table. |

## Common mistakes

- Labelling `personal` because a name looks personal, without reading the write site or the reference. Read first; when it stays open, `possible`.
- Labelling `not_personal` because the name looks harmless. A field named `data`, `value`, `extra` or `content` may hold anything.
- Dropping a field because it looks like a technical key. List it as `not_personal`; the census counts those too, and they are the precision check.
- Anchoring `line` on the decorator when the name is on the next line. The name must be on `line`; put the decorator in `start_line`.
- Listing a reverse relation as a field. It stores no column; put its lines in `non_field` with reason `no_stored_column`.
- Leaving out `exposed: true` on a label you wrote after you knew the scanner result for that field. Mark it; a marked label is not a bad label, it is one the score treats apart.
