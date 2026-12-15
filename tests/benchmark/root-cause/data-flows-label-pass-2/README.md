# Data flows label pass 2

Measured on `20261214T211110Z-scorecard-benchmark-49a97c09.json` (scanner round 4 tree plus the scope
changes below). Labels come from reading the code, not from scanner output.

## Scopes accepted as fully labelled with zero flows

Label pass 1 rejected 29 `data_flows` scopes because nobody had labelled every flow in their files. Five
of them contain only declarations: entity, model, struct and serializer classes with no query, request,
write or call to another component. The owner decision of 2026-12-14 says an entity or column
declaration is not a data flow, so the correct gold for these files is zero flows. Every line of every
file was read.

| Packet | Scope files | What the files hold |
| --- | --- | --- |
| easy-school | `students/models.py` | Django models `Student`, `StudentFee`, `Guardian`; `__str__` and display helpers; an upload-path helper |
| keycloak | `CredentialEntity.java`, `UserEntity.java` | JPA entities: columns, relations, named-query annotations, getters and setters, `equals`, `hashCode` |
| medusa-customer | `customer.ts`, `invite.ts`, `user.ts` | Medusa DML `model.define` with fields, cascades and indexes |
| ory-kratos-password | `identity/credentials_password.go` | `CredentialsPassword` struct and a predicate over its own fields |
| yjdh-employee | `serializers/employee.py` | DRF `ModelSerializer`s; `validate_*` methods check a value and return it (`hetu.is_valid` is a local checksum) |

Not accepted: gitea (`models/auth/access_token.go` hashes tokens and queries the database, so its flows
need a full labelling decision), vgs-django (the Checkr flow waits on the third-party endpoint identity
decision), and the scopes whose files mix declarations with in-process steps.

These packets have no accepted flow gold, so the scorer builds no data-flows case for them and their
scopes do not yet enter precision. The scorer change that counts predictions in a fully labelled scope
with zero gold is a separate pull request.

## Audit

Seeded sample of 25 of the 26 matched labels (seed 2026121402, mulberry32 shuffle of the matched labels
sorted by id). Results are in the `audit` block of
`history/mismatches/data-flows/20261214T211110Z-scorecard-benchmark-49a97c09.json`.

- Wrong (1): `pocketbase-email-to-verification-token` listed `pd:Password`. `core/record_tokens.go:86-94`
  signs claims holding the record id, collection id and email; the key at line 81 is the record's random
  `TokenKey` plus the collection secret. `pd:Password` removed.
- Question (1): `discourse-session-cookie-config` (`config/initializers/100-session_store.rb:5-7`)
  configures the session cookie store. It is a configuration statement, not a data movement at that line.
  Kept; the owner decision covers entity declarations, not configuration.
