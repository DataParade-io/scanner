# Labelling brief: data flows, trust boundaries, STRIDE (development sets, DATAP-1045)

> The brief given to both labellers on 2026-12-14, unchanged. Paths (`/tmp/drafts`, `~/projects`) refer to the machine the drafts were written on. `scopes/` holds the per-packet scope files it mentions.

You are one of two independent labellers for one open-source repository. Another labeller reads the same files and writes a second draft. Drafts are merged only where they agree, so be precise and follow the formats exactly. Do not try to guess what the other labeller will write.

## Hard rules

1. Label only from reading the source code at the pinned commit in `~/projects/<repo>/` (already checked out; do not `git pull`, `git checkout` or change anything there).
2. Never run the DataParade scanner, never read scanner output, reports, run records, mismatch files or labels in `/agent/repos/scanner/tests/benchmark/`, and never open anything named `scanner-testset-sealed`. You may read `/agent/repos/scanner/patterns/classifier/third-party.classifier.yaml` to look up vendor keys (see below), and nothing else in `/agent/repos/scanner`.
3. Write only into your own draft folder `/tmp/drafts/<repo>/<draft>/`. Never read or list any other folder under `/tmp/drafts/` except `/tmp/drafts/BRIEF.md` and `/tmp/drafts/<repo>/SCOPE.md`.
4. Read every file in your scope **in full** (every line). If a file is too long to read in one go, read it in parts until you have seen every line. Record in `files_read.yaml` the files you read in full; if you could not read a scope file in full, list it under `not_read_in_full` with the reason.
5. Cite real line numbers from the pinned files. Check each cited line before you write it.
6. Do not commit, push, open pull requests or create branches. Do not edit any repository.
7. When unsure, still write the row, set `uncertain: true` and say in `rationale` what the other reading would be. Do not leave out a real case because it is hard.

## Output

Write four files in `/tmp/drafts/<repo>/<draft>/`:

- `data_flows.yaml` (if SCOPE.md lists flows files)
- `boundaries.yaml` (if SCOPE.md has a boundaries section)
- `stride.yaml` (if SCOPE.md has a STRIDE section)
- `files_read.yaml`: `{ read_in_full: [paths], not_read_in_full: [{path, reason}] }`

Then reply with a short summary: counts per file and anything you could not do.

## Component keys (shared by all three layers)

A component is named `type:subtype`, all lowercase. Choose the subtype from this list (definitions from the project taxonomy):

Assets (code the repository owns or runs):
- `asset:api`: an HTTP API surface the code exposes: routes, controllers, route handlers, server actions. The inbound entry point.
- `asset:auth_service`: authentication or authorization code inside the codebase: login, sign-up, password hashing and checking, sessions and session cookies, tokens, MFA, OAuth callback handling.
- `asset:service`: any other internal module that runs: background jobs, workers, schedulers, mailers, notification senders, repositories and service classes that are not HTTP entry points and not auth code.
- `asset:database`: an SQL or NoSQL database the code reads or writes (PostgreSQL, MySQL, SQLite, MongoDB). Redis counts as `asset:cache` when the code uses it as a cache or short-lived store.
- `asset:cache`: Redis, Memcached or an in-memory key-value store used as a cache, session store or short-lived token store.
- `asset:storage`: object or blob storage that the operator runs (a MinIO server, a local or mounted file store for uploads).
- `asset:message_queue`: a message broker the code publishes to or consumes from (RabbitMQ, Kafka, a job queue backed by a broker).
- `asset:config`: configuration read from files or environment variables.

Third parties (a vendor the code sends data to or receives data from):
- Look the vendor up in `/agent/repos/scanner/patterns/classifier/third-party.classifier.yaml`. Use its `serviceName` as the vendor key and its `subType` as the subtype. If the vendor is not in the catalog, use the vendor's name in lowercase snake_case as the key and the closest subtype from: `payment_processor`, `ai_provider`, `cloud_provider`, `saas_service`, `auth_provider`, `email_provider`, `analytics`, `monitoring`, `messaging`, `crm`.
- An SMTP server whose host the operator configures (no vendor named in code) is `third_party:email_provider` with no vendor.
- Object storage through a cloud vendor SDK or API (Amazon S3, Google Cloud Storage, Azure Blob, Aliyun OSS) is a third party (`cloud_provider` unless the catalog says otherwise), not an asset. A self-hosted MinIO server is `asset:storage`.

Actors (people or external systems that start flows):
- `actor:customer`: an end user of the web app or public API.
- `actor:admin`: a privileged operator, only where the code distinguishes admin roles.
- `actor:employee`: internal staff, where the code distinguishes them.

### Keys used by the boundary and STRIDE labels

- A component's key is `asset:<subtype>`, `actor:<subtype>` or `third_party:<vendor key>` (for example `third_party:stripe`). A third party with no vendor (operator SMTP) is `third_party:email_provider`.
- A flow's key is `flow:<source>-><target>` where each side is `type:subtype`, and **a third party is named by its subtype, not its vendor**: `flow:asset:api->asset:database`, `flow:asset:service->third_party:messaging`, `flow:actor:customer->asset:api`, `flow:third_party:payment_processor->asset:api`.

## Layer 1: data flows (`data_flows.yaml`)

A data flow is data that **moves from one component to another**: a handler writes a record to the database, a service calls a vendor API, a job publishes to a queue, a vendor posts a webhook to the app, a user submits a form to an API.

Owner conventions that you must follow:

- An ORM, entity, schema, model or column declaration is **not** a flow (`has_many`, `validates`, `@Column`, a Prisma or Drizzle table, a Mongoose schema field, a struct definition). A flow is the line where data moves: the query, the save, the insert, the HTTP call, the publish, the send.
- Movement inside one component is not a flow: hashing a password, building a string, copying a field from one variable to another, calling another function in the same module. Only label movement between two different components (the two sides may have the same type and subtype only when they are genuinely different components, which is rare; prefer leaving such cases out).
- Inbound request flows (`actor:customer -> asset:api`) are grouped **per controller or route-handler file**, not per route line: one flow per file that receives personal data from a user, with its evidence at the first line range in that file where the handler reads personal-data fields from the request (for example `req.body.email`, `params[:family]`, `request.POST["email"]`, `formData.get("email")`). Only label it when the handler reads personal data.
- The application's own routing (a router mounting controllers, middleware wiring) is not a flow.
- `user_id`, `team_id` and other numeric or opaque record keys of a person are `pd:UID`, not `pd:Username`.
- Code comments are never evidence.

One row per data path. If the same function writes two different tables of the same database in two statements, that is one flow to `asset:database` only when the two statements are within the same few lines; otherwise two rows. If a loop or helper sends the same data to the same target from one call site, one row.

Row format (a YAML list under `flows:`):

```yaml
flows:
  - id: <repo>-<short-slug>            # unique, lowercase, hyphens
    file: path/relative/to/repo/root.ext
    start_line: 120                    # the line range where the data moves (the call, query, save or send)
    end_line: 124                      # same as start_line for a one-line call; keep ranges short (1 to 10 lines)
    source: { type: asset, subtype: api }
    target: { type: third_party, subtype: payment_processor, vendor: stripe }   # vendor only for third parties, omit if unknown
    flow_type: api_call                # see below
    categories: [pd:EmailAddress, pd:UID]   # personal data that moves on this line range; [] if none
    summary: Checkout session created with the team's Stripe customer id
    rationale: What the code shows, citing the lines.
    uncertain: false
```

`flow_type`, pick one:
- `database_query`: a read or write of a database (ORM call, SQL, Mongo operation).
- `api_call`: an outbound HTTP or SDK call to a vendor or another service; also an inbound user request to an API (`actor -> asset:api`).
- `webhook`: a vendor calling the app's webhook endpoint (`third_party -> asset:api`).
- `message_queue`: publishing to or consuming from a broker or job queue.
- `file_transfer`: writing or reading a file or object (upload to storage, CSV or PDF export written to a file or sent as a download).
- `data_transfer`: any other movement between components (writing to a cache, sending mail through an SMTP library, setting a session cookie that the browser keeps).

`categories`: use only these personal-data concepts, the most specific one that fits, and only data you can see moving in the cited lines (or in the variables they send, defined in the same function):

`pd:Name` (only when first and last are not separate), `dpx:FirstName`, `dpx:LastName`, `dpx:FullName`, `pd:Username`, `pd:UID`, `pd:EmailAddress`, `pd:TelephoneNumber`, `pd:PhysicalAddress`, `pd:Street`, `pd:PostalCode`, `pd:City`, `pd:Region`, `pd:BirthDate`, `pd:Age`, `pd:MedicalHealth`, `pd:IPAddress`, `pd:Location`, `pd:Password`, `dpx:PasswordVerifier` (a password hash), `pd:SecretText`, `dpx:AccessToken`, `dpx:SessionToken`, `dpx:ClientSecret`, `pd:FinancialAccount`, `pd:BankAccount`, `pd:PaymentCard`, `pd:Transaction`, `pd:Purchase`, `pd:Communication` (message content written by or for a person), `pd:SocialMediaCommunication`, `pd:Professional`, `pd:Salary`, `dpx:SocialSecurityNumber`, `dpx:NationalIdentityNumber`, `dpx:TaxIdentificationNumber`, `pd:Tracking` (device or browser identifiers, user agent).

Use `[]` for a flow that moves no personal data (still label it if it is a real flow between components).

## Layer 2: trust boundaries (`boundaries.yaml`)

Model: each third party is its own boundary outside the system; all actors share one external-actor boundary; each data store (database, cache, storage, config) has its own boundary; server code runs in a `service` boundary; background workers and serverless functions in a `worker` boundary; code that runs in the user's browser in a `browser` boundary. A flow **crosses** a boundary when its two ends are in different innermost boundaries (for example api to database crosses, api to a vendor crosses, a user to the api crosses; api to an auth module in the same server process does not cross).

Write definite cases only (leave out what the code does not settle), one label per key:

```yaml
elements:
  - id: <repo>-<slug>
    subject_key: asset:database          # component key, see "Component keys"
    element: PostgreSQL database          # in words
    kind: data_store                      # system | browser | service | worker | data_store | third_party | external_actor | other
    evidence: [{ file: docker-compose.yml, line: 12 }, { file: lib/db/drizzle.ts, line: 5 }]
    rationale: Why this is the innermost boundary.
flows:
  - id: <repo>-<slug>
    subject_key: flow:asset:api->asset:database   # flow key, see "Component keys"
    element: Handlers query PostgreSQL
    crosses: true
    evidence: [{ file: lib/db/queries.ts, line: 40 }]
    rationale: Why it does or does not cross.
```

Label every component of the boundaries scope that the code makes definite (server process, each database, cache, store, each vendor the code calls, the users, any worker or browser code), and the flows between them (one label per flow key).

## Layer 3: STRIDE (`stride.yaml`)

Element kinds and the categories that apply to each:
- `external_entity` (actors and third parties): S, R.
- `process` (assets that run: api, auth_service, service): S, T, R, I, D, E.
- `data_store` (database, cache, storage, file storage, config): T, R, I, D.
- `data_flow` (flow keys): T, I, D.

A label says one category of one element is **definitely** `mitigated` (a control is present; cite the line of the control) or definitely `open` (the weakness is present; cite the line that shows it, for example `verify=False`, an `http://` URL carrying data, a CSRF exemption, a password stored or compared in clear, a query built by string concatenation from input, a missing authorization check on a handler that changes another user's data). Absence of a control is `open` only when a line shows the unprotected operation and you can say why no control elsewhere covers it; otherwise leave it out. Do not label a category that does not apply to the element kind.

Examples of controls: authentication required on routes (S on `asset:api`), password hashing and MFA (S on `asset:auth_service`), CSRF tokens or input validation that blocks tampering (T on `asset:api`), audit or activity logging of who did what (R), authorization or role checks (E), rate limiting or request size limits (D), TLS on outbound calls or `https://` endpoints (T and I on a `data_flow`), timeouts on outbound calls (D on a `data_flow`), webhook signature verification (S on the third party, T on the webhook flow), encryption or hashing of stored secrets (I on `asset:database`).

```yaml
labels:
  - id: <repo>-<slug>
    subject_key: asset:api
    element_kind: process
    element: Next.js route handlers and server actions
    category: S
    status: mitigated                     # mitigated | open
    control: Session cookie checked in middleware before dashboard routes
    evidence: [{ file: middleware.ts, line: 12 }]
    rationale: What the code shows.
    uncertain: false
```

Aim for every definite case in the STRIDE scope, typically 8 to 25 labels for a packet. One label per (subject_key, category).
