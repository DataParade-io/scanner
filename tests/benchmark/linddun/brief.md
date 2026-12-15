# Labelling brief: LINDDUN applicability (DATAP-1070)

> The brief given to both labellers on 2026-12-14, unchanged. Paths (`/tmp/linddun-drafts`, `~/projects`) refer to the machine the drafts were written on. `scopes/` holds the per-packet scope files it mentions.

You are one of two independent labellers for one open-source repository. Another labeller reads the same files and writes a second draft. Drafts are merged only where they agree, so be precise and follow the formats exactly. Do not try to guess what the other labeller will write.

## Hard rules

1. Label only from reading the source code at the pinned commit in `~/projects/<repo>/` (already checked out; do not `git pull`, `git checkout` or change anything there).
2. Never run the DataParade scanner, never read scanner output, reports, run records, mismatch files or labels in `/agent/repos/scanner/tests/benchmark/`, never read `/agent/repos/scanner/src/` or `/agent/repos/scanner/patterns/` (except the vendor catalog below), and never open anything named `scanner-testset-sealed`. You may read `/agent/repos/scanner/patterns/classifier/third-party.classifier.yaml` to look up vendor keys, `/agent/repos/scanner/tests/benchmark/linddun/brief.md` (this file) and your packet's `/agent/repos/scanner/tests/benchmark/linddun/scopes/<repo>.md`, and nothing else in `/agent/repos/scanner`.
3. Write only into your own draft folder `/tmp/linddun-drafts/<repo>/<draft>/`. Never read or list any other folder under `/tmp/linddun-drafts/`.
4. Read every file in your scope **in full** (every line). If a file is too long to read in one go, read it in parts until you have seen every line. Record in `files_read.yaml` the files you read in full; if you could not read a scope file in full, list it under `not_read_in_full` with the reason.
5. Cite real line numbers from the pinned files. Check each cited line before you write it.
6. Do not commit, push, open pull requests or create branches. Do not edit any repository.
7. When unsure, still write the row, set `uncertain: true` and say in `rationale` what the other reading would be. Do not leave out a real case because it is hard.
8. Use only synthetic or public open-source data. Never copy a real person's data (a real email address, name or phone number found in a fixture) into a row; describe it instead ("a seeded admin email").

## What you label

LINDDUN is a privacy threat framework with seven categories. For each element of the system that the scope files show (a component or a data flow between two components, or the whole system), and each category that applies to that element's kind (table below), you decide one of:

- `applies`: the code in scope shows that the category applies to the element. Cite the line where the personal data moves, is stored or is recorded.
- `not_applicable`: the code in scope shows that the category does not apply (for example, the flow carries no data about a person). Cite the line that shows what the element carries.

A label says the category *applies*, not that a threat is exploitable or mitigated. Leave out any element and category the scope does not settle.

### Elements and keys

A component is named `type:subtype`, all lowercase:

- `asset:api` (the HTTP API surface: routes, controllers, route handlers, server actions), `asset:auth_service` (login, sign-up, passwords, sessions, tokens, MFA, OAuth callbacks), `asset:service` (any other internal module that runs: jobs, workers, mailers, notification senders, service classes), `asset:database` (SQL or NoSQL database), `asset:cache` (Redis, Memcached or an in-memory store used as cache, session or short-lived store), `asset:storage` (operator-run object or file storage), `asset:message_queue`, `asset:config`.
- `actor:customer` (an end user of the app or public API), `actor:admin` (a privileged operator, only where the code distinguishes admin roles), `actor:employee` (internal staff, where the code distinguishes them).
- A third party is `third_party:<vendor key>`: look the vendor up in `/agent/repos/scanner/patterns/classifier/third-party.classifier.yaml` and use its `serviceName`, lowercase, spaces replaced by `_`. A vendor that is not in the catalog uses its name in lowercase snake_case. An SMTP server whose host the operator configures (no vendor named in code) is `third_party:email_provider`. Object storage through a cloud vendor (S3, GCS, Azure Blob) is a third party, not an asset.

A flow is `flow:<source key>-><target key>` with the component keys above at each end, **including the vendor key for a third party**: `flow:asset:api->asset:database`, `flow:asset:service->third_party:twilio`, `flow:actor:customer->asset:api`, `flow:third_party:stripe->asset:api`. A flow is data that moves from one component to another (a query or save, an HTTP or SDK call, a publish, a sent mail, a form a user submits, a webhook a vendor posts). An ORM or schema declaration is not a flow. Movement inside one component is not a flow. All code paths with the same two ends share one key: a category applies to the key when it applies to at least one of those paths in scope, and is `not_applicable` only when it applies to none of them in scope.

The whole system is the key `diagram` (element kind `diagram`).

### Categories per element kind

| Category | Code | Element kinds you label it on |
| --- | --- | --- |
| Linking | `L` | `data_flow` into a data store or a third party; `data_store`; `external_entity` that is a third party |
| Identifying | `I` | `data_flow` |
| Non-repudiation | `Nr` | `process`, `data_store` |
| Detecting | `D` | `data_flow` |
| Data disclosure | `Dd` | `data_flow` |
| Unawareness and unintervenability | `U` | `external_entity` (actors and third parties) |
| Non-compliance | `Nc` | `diagram` |

Element kinds: actors and third parties are `external_entity`; `asset:api`, `asset:auth_service`, `asset:service` are `process`; `asset:database`, `asset:cache`, `asset:storage`, `asset:message_queue`, `asset:config` are `data_store`; flows are `data_flow`. Do not label a category on an element kind that is not in its row.

### Personal data

Personal data is data about an identifiable person: names, usernames, user or account ids of a person, email addresses, telephone numbers, postal addresses, birth dates, official ids (SSN, national id, tax id), IP addresses, device ids and user agents, passwords and password hashes, session and access tokens of a person, payment cards and bank accounts, purchases and transactions, messages a person wrote or receives, location, health data. Data about the organisation, a product, a configuration value or a count is not personal data.

### When each category applies

- **I, Identifying** (flows): `applies` when the data moving on the flow directly identifies a person: a name, username, a person's user or account id, an email address, a telephone number or an official id; or an IP address, device id or user agent together with other personal data on the same flow. `not_applicable` when the flow carries no personal data, or only personal data that does not single out a person (a password alone, a birth date alone, an IP address alone).
- **L, Linking**: a join key is a value that keeps its value from one system to the next: a person's user id, username, name, email address, telephone number, official id, account or card number, IP address or device id. On a `data_flow` into a data store or third party: `applies` when the flow carries a join key and a join key of the same kind also reaches at least one *other* data store or third party in scope (so the two receivers can join their records about the person). On the receiving data store or third party (`data_store`, or `external_entity` for a third party): `applies` when it receives such a flow. `not_applicable` when the element receives no join key at all. If a join key reaches only this one receiver in scope, leave the row out.
- **D, Detecting** (flows): `applies` when the flow carries a device or network signal of a person (IP address, device id, user agent, a cookie or browser identifier) to a third party, so the vendor can tell that a person or device used the system even without knowing who. `not_applicable` when the flow carries no device or network signal at all. A device signal that goes only to the system's own components: leave the row out.
- **Dd, Data disclosure** (flows): `applies` when personal data moves to a third party, or crosses a trust boundary: the two ends run in different places (a user's browser or client to the server, the server to its database, cache, queue or storage, the server to a vendor, a worker in another process). `not_applicable` when the flow carries no personal data, or when both ends are modules in the same server process.
- **U, Unawareness and unintervenability** (actors and third parties): `applies` to an actor when the code in scope collects or processes that actor's personal data (a form or API request with personal fields, a tracking cookie, data written about them); to a third party when personal data reaches it. The interview then asks whether people are told and can object. `not_applicable` to a third party that receives no personal data (for example a currency rate or weather API called with no personal fields).
- **Nr, Non-repudiation** (processes and data stores): `applies` when the element keeps a record that ties a person to an action: an audit or activity log, login or session history, a `created_by` / `user_id` / author stamped on a record the person creates or changes, a message's sender, a signed or timestamped record of what a person did. `not_applicable` when the element handles no personal data at all.
- **Nc, Non-compliance** (`diagram`, one row per packet): `applies` when the code in scope processes any personal data. `not_applicable` only when no scope file touches personal data.

## Output

Write two files in `/tmp/linddun-drafts/<repo>/<draft>/`:

- `linddun.yaml`:

```yaml
labels:
  - id: <repo>-<short-slug>                        # unique, lowercase, hyphens
    subject_key: flow:asset:service->third_party:twilio
    element_kind: data_flow                         # external_entity | process | data_store | data_flow | diagram
    element: SMS reply sent through Twilio          # in words
    category: Dd                                    # L | I | Nr | D | Dd | U | Nc
    expected: applies                               # applies | not_applicable
    data_categories: [pd:TelephoneNumber, pd:Communication]   # the personal data you rely on; [] for not_applicable
    evidence:
      - { file: app/services/twilio/send_on_twilio_service.rb, line: 42, note: messages.create with to: phone number }
    rationale: What the code shows, citing the lines.
    uncertain: false
```

  Use for `data_categories` the most specific of: `pd:Name`, `dpx:FirstName`, `dpx:LastName`, `pd:Username`, `pd:UID`, `pd:EmailAddress`, `pd:TelephoneNumber`, `pd:PhysicalAddress`, `pd:BirthDate`, `pd:Age`, `pd:MedicalHealth`, `pd:IPAddress`, `pd:DeviceBased` (device id, user agent, browser or cookie identifier), `pd:Location`, `pd:Password`, `dpx:PasswordVerifier`, `dpx:AccessToken`, `dpx:SessionToken`, `pd:FinancialAccount`, `pd:BankAccount`, `pd:PaymentCard`, `pd:Transaction`, `pd:Purchase`, `pd:Communication`, `pd:Professional`, `dpx:SocialSecurityNumber`, `dpx:NationalIdentityNumber`, `dpx:TaxIdentificationNumber`, `pd:Tracking`.

- `files_read.yaml`: `{ read_in_full: [paths], not_read_in_full: [{path, reason}] }`

One row per (subject_key, category). Aim to cover every element the scope shows and every category in its row that the code settles, `applies` and `not_applicable` alike: typically 20 to 60 rows for a packet. Then reply with a short summary: counts per category and expected value, and anything you could not do.
