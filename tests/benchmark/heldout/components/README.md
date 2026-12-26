# Components development set

> **This is a development set, not a sealed test set.** Root-cause work on it is allowed: read its mismatches, fix scanner rules and fix labels, as in the root-cause loop of [`../../README.md`](../../README.md). Its numbers are development numbers. A sealed test set for held-out results lives in a separate private repository. Do not copy a packet from here into `repos/`.

> 2026-12-14: four packets replaced because they overlapped the sealed test set.

Seven public repositories with permissive licences that are in none of `tests/benchmark/repos/`, `heldout/third-party/` and the sealed test set. Each packet is one scoped area of an application that handles personal data (accounts, sign-in, messaging, orders). They measure the components layer (assets, third parties, actors) on code the scanner rules were not written against. The set is modelled on `heldout/third-party/`: its own benchmark root, `.cache/` gitignored, `--root` on the runners.

No private or customer code. No packet was scanned before it was labelled. The three packets that stayed (supabase-auth, eshop, jhipster-sample-app) were scored once on a first baseline whose result is not kept; their labels were not changed afterwards.

## Packets

| Key | Repository | Commit | Language | Licence | Scope |
| --- | --- | --- | --- | --- | --- |
| casa | rubyforgood/casa | `34c4d960` | Ruby (Rails) | MIT | `app/controllers`, `app/models`, `app/services`, `app/mailers`, `app/notifications`, `app/jobs`, `app/lib`, `app/values`, `config` |
| pterodactyl | pterodactyl/panel | `21303c33` | PHP (Laravel) | MIT | `routes`, `app/Http/Controllers`, `app/Http/Middleware`, `app/Services`, `app/Models`, `app/Notifications`, `app/Extensions`, `config` |
| pontoon | mozilla/pontoon | `45e2516e` | Python (Django) | BSD-3-Clause | `pontoon/base`, `api`, `settings`, `sync`, `messaging`, `contributors`, `teams`, `translations`, `actionlog`, `pretranslation`, `terminology`, `urls.py`, `allauth_urls.py` |
| umami | umami-software/umami | `71b7be54` | TypeScript (Next.js) | MIT | `src/app/api` (without `websites/`), `src/lib`, `src/permissions`, `prisma/schema.prisma` |
| supabase-auth | supabase/auth | `3272cc4d` | Go | MIT | `internal/api`, `internal/models`, `internal/mailer`, `internal/hooks`, `internal/conf` |
| eshop | dotnet/eShop | `f75cb1d7` | C# (ASP.NET Core) | MIT | `src/Identity.API`, `src/Ordering.API`, `src/Ordering.Domain`, `src/Ordering.Infrastructure`, `src/Basket.API`, `src/Webhooks.API` |
| jhipster-sample-app | jhipster/jhipster-sample-app | `cd6f935f` | Java (Spring Boot) | Apache-2.0 | `src/main/java`, `src/main/resources/config`, `pom.xml` |

Every manifest pins a full commit. Tests, migrations, templates, static assets and translation catalogs are excluded in each `manifest.yaml`. Pterodactyl is pinned on its default branch `2.0-develop`; its `LICENSE.md` is MIT. Pontoon's machine-translation vendor clients live in `pontoon/machinery`, which is outside the scope, so those vendors are evidenced by settings and imports only.

## Labels

`repos/<key>/annotations/components.yaml` has the same format as `tests/benchmark/repos/*/annotations/components.yaml`, plus two optional fields: `evidence_locations` (all places of a component, first one equal to `evidence`) and `uncertain: true` (a judgement call; the rationale starts with "Judgement call:" and names the other reading; scoring ignores it). `layer-scopes.yaml` lists the closed-world scope of the packet: precision counts a scanner component in one of those files that matches no label as a false positive.

Conventions (owner decisions of 2026-12-14, from PR #204): one API component per controller or resource, with all route lines in `evidence_locations`; functions and methods are not components; entity classes are not actors and not components, the datastore is the component; redirects without a controller handle no data and are not labelled. Third parties need evidence inside the manifest scope.

Provenance of every record as labelled: `review_state: accepted`, `reviewed_by: claude-sonnet-5.5`, `reviewed_at: '2026-12-14'`, `review_method: agent_review`. The labels were written by reading the code, in one pass per packet by a Sonnet agent, and not by running the scanner. No human has reviewed them. Labels are fair game for the root-cause loop. A record that a root-cause pass changed has `review_method: mismatch_adjudication` (or `audit_matched_sample`), the new model reviewer in `reviewed_by`, the labeller in `prior_reviewed_by`, the run in `adjudicated_in_run` and the reason in `adjudication_note`; the root-cause conventions of `../../README.md` apply.

| Packet | API | Auth service | Data store (db, cache, storage, queue) | Other service | Actor | Third party | All | Uncertain | Scope files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| casa | 71 | 4 | 4 | 23 | 4 | 7 | 113 | 20 | 206 |
| pterodactyl | 115 | 17 | 5 | 3 | 3 | 12 | 155 | 23 | 228 |
| pontoon | 21 | 6 | 4 | 7 | 5 | 14 | 57 | 16 | 63 |
| umami | 17 | 9 | 4 | 2 | 1 | 2 | 35 | 8 | 109 |
| supabase-auth | 26 | 14 | 5 | 5 | 1 | 34 | 85 | 17 | 134 |
| eshop | 9 | 6 | 5 | 11 | 0 | 0 | 31 | 4 | 116 |
| jhipster-sample-app | 9 | 4 | 3 | 1 | 2 | 0 | 19 | 3 | 65 |
| **All** | **268** | **60** | **30** | **52** | **16** | **69** | **495** | **91** | **921** |

The table counts the labels as written. Components label pass 3 rejected 23 casa `asset:service` records (mailers, notifiers, a delivery method and service objects, under the 2026-09-21 Ruby policy) and the 4 casa actors (entity classes); see `../../README.md`.

"Other service" covers `asset:service`, `asset:config` and similar. By subtype (all packets): 268 api, 60 auth_service, 12 database, 10 cache, 5 message_queue, 3 storage, 49 service, 3 config; actors: 7 admin, 4 customer, 3 employee, 2 service_account; 69 third parties (28 auth_provider, 14 saas_service, 8 messaging, 8 email_provider, 4 monitoring, 4 cloud_provider, 2 analytics, 1 ai_provider). eShop and the JHipster sample call no vendor in scope, so they have no third-party records.

### How much of each scope was read

The labels cover what the labellers read. The scope file lists only files read in full, so precision is measured over those files only. In some packets lines were filtered from the display (blank, comment and import lines; see below), and that counts as read. Supabase-auth, eShop and JHipster labellers first claimed more than they had read; their scope files were cut to what they read in full in a second pass.

| Packet | Read in full (the scope) | Searched only, or read in part (not in the scope) |
| --- | --- | --- |
| casa | all of `app/controllers`, `app/services`, `app/mailers`, `app/notifications`, `app/jobs`, `app/lib/importers`, `app/values`, and `config` (without locales and credentials); 12 of about 60 model files (user, roles, admin and API credential classes) with comment lines filtered out | the other 48 `app/models` files (data models) |
| pterodactyl | all six `routes/*.php`, every file under `app/Http/Controllers` and `app/Http/Middleware`, `app/Notifications`, `app/Services` (without `Extensions/`), `app/Extensions` (without `Scribe/`), `config/*.php`; displayed with blank, comment and import lines dropped, plus Scribe documentation attributes, example-response constants, brace-only lines, and in the Eggs, Nodes, Servers and Themes controllers some fluent query and `Activity::event` chain lines | `app/Models/**` (grepped), `app/Extensions/Scribe`; action classes and request classes are outside the manifest scope |
| pontoon | `urls.py`, `allauth_urls.py`, `settings`, `api`, most of `base` (adapter, middleware, tasks, celery, storage, services), `messaging`, most of `sync` and `pretranslation`, `terminology` urls and views, the `urls.py` of contributors, teams and translations | `base/views.py`, `teams/views.py`, `translations/views.py`, `contributors/views.py` (def lists and part of one file), `base/models`, forms, `actionlog`, much of `sync/core`; outbound calls grepped across the whole scope |
| umami | 54 non-websites `route.ts` files, 33 of the `src/lib` files (auth, jwt, redis, kafka, clickhouse, db, config and others), `src/lib/two-factor`, all of `src/permissions`, `prisma/schema.prisma` | `src/lib/prisma.ts` (part), `constants.ts` (part), the other `src/lib` helpers (imports searched), `contract*.ts` files |
| supabase-auth | every non-test `.go` file under `internal/api`, `internal/mailer`, `internal/hooks`, `internal/conf`, plus three model files (read by six sub-readers, checked by the labeller) | the other `internal/models` files, `scim/core`, `scim/protocol` |
| eshop | all `.cs` and appsettings files of Identity.API, Ordering.Infrastructure, Basket.API, Webhooks.API and nearly all of Ordering.API | views, view models, data-only commands and events, Ordering.Domain entities and value objects |
| jhipster-sample-app | all Java and config in scope except import and comment lines; the generated CRUD resources were read once and diffed | domain, DTO, mapper and view-model classes, Liquibase data |

Scope gaps the labellers reported: Casa `app/policies`, `app/helpers` and `app/decorators`; Pterodactyl action and request classes and any Wings code; Pontoon `pontoon/machinery` and the other apps included from `urls.py`; Umami `src/queries` and the excluded `websites` API; Supabase `internal/storage` (database connection), `internal/security` (captcha) and `internal/tokens`; eShop `ServiceDefaults` and the event bus. Some components are therefore evidenced at their configuration only.

### Judgement calls a reviewer should look at

91 records carry `uncertain: true`. The main groups:

- **Operator-chosen or self-hosted vendors.** SMTP hosts, Keycloak, generic OIDC, OpenTelemetry collectors; in Pterodactyl, mail and broadcast vendors that only appear as skeleton config (Postmark, SES, Resend, Mailgun, Slack, Pusher, Ably, Papertrail).
- **Auth service versus filter, middleware or framework config.** Pterodactyl `RequireClientApiKey` and the Sanctum and web guard config, the Umami password hashing and two-factor helpers, Pontoon Guardian and the throttle middleware, Supabase merged OTP and magic link.
- **Services versus plain classes.** Casa notifiers (7) and scheduled or reminder services (8); the eShop integration-event handlers; the Umami MCP dispatcher.
- **Actors.** Supervisor, volunteer, locale manager and translator as `employee` or `customer`; the panel user and the Wings node in Pterodactyl; `ROLE_USER` as `customer` in JHipster. Only 16 actors in the whole set, because the code rarely names a party.
- **Components that may handle no data.** Umami heartbeat, Pterodactyl index controller, Pontoon administration and Django admin includes.
- **Datastores.** One database per datastore, evidenced at the connection or configuration line, not per model. Supabase's is at its `DBConfiguration` because the connection code is outside the scope. Pterodactyl's game-server databases are operator-chosen at run time.
- **Vendors without a call in scope.** Umami MaxMind (opens a local file) and the telemetry pixel (loaded by the browser); Pontoon Bugzilla (called in the browser).

## Data items

Added on 2026-12-14 for the data-items lane ([DATAP-1044](https://dataparade.atlassian.net/browse/DATAP-1044)), so that a data-items change can be checked on code the rules were not tuned on. `repos/<key>/annotations/data_items.yaml` has the format of `tests/benchmark/repos/*/annotations/data_items.yaml`; each manifest now lists the `data_items` layer and `layer-scopes.yaml` has a `data_items` scope.

The labels were written by reading the code, by `claude-opus-5.5`, before the scanner produced data items for these packets: until this change their manifests declared the components layer only, so no data-item output existed. No human has reviewed them. Provenance of every record: `review_method: agent_review`, `reviewed_by: claude-opus-5.5`, `reviewed_at: '2026-12-14'`. The scope lists only the files read in full; a data item the scanner reports in another file of the packet is not scored.

| Packet | Files read in full (the scope) | Accepted | Unresolved (`needs_adjudication`) |
| --- | --- | ---: | ---: |
| umami | `prisma/schema.prisma` | 45 | 0 |
| jhipster-sample-app | `domain/User.java`, `web/rest/vm/LoginVM.java`, `ManagedUserVM.java`, `KeyAndPasswordVM.java` | 15 | 0 |
| eshop | `Identity.API/Models/ApplicationUser.cs` and the 9 files of `AccountViewModels/` | 18 | 0 |
| supabase-auth | `internal/models/identity.go`, `internal/api/signup.go` | 6 | 2 |
| pterodactyl | `app/Models/User.php` | 12 | 0 |
| casa | `app/models/user.rb`, `app/models/address.rb` | 26 | 0 |
| pontoon | `pontoon/base/models/user.py`, `user_profile.py` | 12 | 0 |
| **All** | 21 files | **134** | **2** |

**Label pass 4 (2026-12-25).** All 21 files were read again in full, and each file with stored fields was compared with its accepted stored-field census, which two passes wrote from the code. The pass added 35 records, accepted 9 that were unresolved and rejected 1 (casa `reset_password_token`, stored as a hash): 90 accepted records became 134. The conventions are in the main README ("Applied in data-items label pass 4").

- 15 of the 44 newly accepted records were first seen as scanner findings with no label, in the review of scanner PR 303 and in PR 305. They have `review_method: mismatch_adjudication`. The other 29 have `agent_review`. A label pass reports its numbers with and without the 15.
- The records at jhipster-sample-app `User.java:97` and pterodactyl `User.php:190`, removed on 2026-12-15 (below), are back. The reason for the removal was their source, not the code: this time they come from the label pass 3 rule applied to the whole file, and the first is also in the stored-field census.
- 13 of the 44 are the visitor session and visit ids of one packet (umami).

**Two records removed from label pass 3 (2026-12-15, merge steward).** Label pass 3 had added two `pd:UID` records here from lines that scanner round 4 reported as false positives: jhipster-sample-app `User.java:95` (the `jhi_user_authority` join column `user_id`) and pterodactyl `User.php:190` (`subusers.user_id` in a query). A label that comes from scanner output breaks "labels from code", so both are removed, and so is no other record of that pass here: the other dev records of the pass (casa 6, pterodactyl `servers.owner_id`, umami 1) came from the pass's sweep of every association line and annotate line, not from a round 4 report. The removal changes the development numbers (see the PR).

Conventions are the main set's (`tests/benchmark/README.md`, "Root-cause loop (data items)"):

- The data-item conventions decided by the lead on the owner's delegation; the owner can reverse it (2026-12-14, main README, "Data-item conventions") apply: user and provider ids are `pd:UID`, address parts (including a visitor's city and region) are their own concepts, display names are `pd:Name`, a stored password hash is `pd:Password`. Label pass 2 applied them here from the code before any scanner run on the new labels; the counts above are after it. Label pass 4 later settled IP addresses, tokens, two-factor secrets and free-text bios; free metadata maps stay `needs_adjudication`.
- A plaintext password is `pd:Password`, including a confirmation field and a password attribute declared by Devise `:database_authenticatable` (casa; decision 6).
- A sign-in name is `pd:Username`. A username at another service (pontoon `chat` and `github`) is `pd:Username` too (judgement call, as the main set's posthog GitHub login).
- Display names are `pd:Name` (decision 3). Derived names (pterodactyl `name()`, pontoon `display_name`) are not labelled (decision 4).
- Rails annotate schema lines are the declaration of a column (casa), as in the main set (discourse).

Judgement calls a reviewer should look at: eshop `ApplicationUser.Name` labelled `dpx:FirstName` because `LastName` sits beside it; casa Devise password; pontoon external usernames; pontoon `user.py` records anchored where the file reads the Django user's `first_name` and `email` (it declares no field).

Data-items baseline, one run after every label was committed: record `history/runs/20261214T195350Z-scorecard-components-dev-bb653754.json` (scanner of data items round 2), mismatch file `history/mismatches/20261214T195350Z-scorecard-components-dev-bb653754.data-items.json` (12 mismatches, all read and classified). The same labels scored with the two earlier scanners (`--no-history`, labels copied onto those commits) show what each data-items round did on this set:

| Scanner | Recall | Precision |
| --- | --- | --- |
| develop (eee1081d, the scanner before the data-items rounds) | 77.3% (34/44) | 72.0% (18/25) |
| data items round 1 (f1198684) | 88.6% (39/44) | 75.0% (21/28) |
| data items round 2 (bb653754, the record) | 88.6% (39/44) | 75.0% (21/28) |

Round 1 (fields declared in comments) finds the 5 casa columns of the annotate block and turns casa's 2 false positives into matches, but the same block also brings `display_name` and `user_id` in as false positives. Round 2's mechanisms do not occur in these packets. Components are unchanged (40.6%, 75.0%).

**Used for tuning.** The data-items numbers of this set have been used for tuning since scanner round 3 (#261): its rules were written from this set's misses (reversed name compounds in pterodactyl), and later rounds read its misses and false positives too. The set no longer measures generalization to unseen code for the data-items layer. It still guards against a regression, and a new data-items development set is needed for an untouched check.

## Run

```bash
npx -y pnpm@9.15.9 run benchmark:materialize:components-dev           # clones the seven pinned commits into heldout/components/.cache/ (gitignored)
npx -y pnpm@9.15.9 run benchmark:check:components-dev                 # every cited file and line exists in the clone, every scope file exists
npx -y pnpm@9.15.9 run benchmark:scorecard:components-dev             # components layer scorecard, writes a run record to tests/benchmark/history/runs/
npx -y pnpm@9.15.9 run benchmark:scorecard:components-dev:mismatches  # also writes the mismatch file to tests/benchmark/history/mismatches/
```

The runners take `--root tests/benchmark/heldout/components` (relative to the package root): `node dist/tests/benchmark/run-four-layer-scorecard.js --root ...`, `materialize-repo.js --root ... --all`, and `check-components-labels.js --root ... [packet]`. `--no-history` skips the run record. The run record has `set: components-dev`. `tests/unit/benchmark/components-devset.spec.ts` checks the packets without a clone (pinned commit, permissive licence, accepted provenance, unique ids, no email-like strings, none of the repositories in another set). `.briefs/` (gitignored) held the labelling brief while labelling.

The scorecard scores the components layer only, with the accepted labels. The scorecard of the main corpus is unchanged.

## Baseline

Run on 2026-12-14 on `origin/develop` `141dacfc` (components root-cause pass 1, #204) with this change on top, which touches only `tests/`, `package.json` and `.gitignore`, so the scanner is develop's. Record: [`history/runs/20261214T140706Z-scorecard-components-dev-4d93144f.json`](../../history/runs/20261214T140706Z-scorecard-components-dev-4d93144f.json); mismatch file with the same name in `history/mismatches/` (541 mismatches, nothing classified yet). All labels were committed before the run and nobody looked at scanner output for these packets while labelling.

| Gold | Predicted in scope | Matched | Recall | Precision | Macro recall |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 495 | 70 | 12 | 2.4% | 17.1% (12/70) | 4.3% |

Macro recall is the mean of the seven packet recalls.

| Packet | Gold | Matched | Recall | False positives in scope |
| --- | ---: | ---: | ---: | ---: |
| casa | 113 | 2 | 1.8% | 9 |
| pterodactyl | 155 | 2 | 1.3% | 7 |
| pontoon | 57 | 3 | 5.3% | 1 |
| umami | 35 | 1 | 2.9% | 4 |
| supabase-auth | 85 | 0 | 0.0% | 15 |
| eshop | 31 | 1 | 3.2% | 17 |
| jhipster-sample-app | 19 | 3 | 15.8% | 5 |
| **All** | **495** | **12** | **2.4%** | **58** |

Reading the numbers: 268 of the 495 labels are API components, and since the scanner reports one merged `asset:api` component per packet a one-to-one match with per-controller labels is rare (the effect PR #204 saw on redmine and discourse). No root-cause work has been done yet; the mismatch file has empty `root_cause`, `note` and `action` fields.
