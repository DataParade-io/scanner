# Scanner evaluation benchmark corpus

Imported from the public `dataparade-cli` snapshot (2026-08-31) so a CLI release sync cannot delete this gold. The canonical home is this repo (`DataParade-io/scanner`), not the public CLI mirror.

Versioned ground-truth data for deterministic scanner evaluation. Labels are curated independently of scanner output. Headline denominators use `review_state: accepted`.

Canonical corpus layers are `components`, `data_flows`, `occurrences`, and `data_items`. Gold subject keys use `occurrence:<rule_id>` when rule-aligned, or `occurrence:<taxonomy_suffix>` for adjudication bookmarks.

As of 2026-08-30 accepted positives: components 519, data_flows 419, occurrences 325, data_items 302. Original-ten packets still have leftover proposed non-positive or unaccepted records from earlier curation.

## Layout

```text
tests/benchmark/
  schema.ts           # TypeScript types mirroring ground-truth-schema.md
  manifest.ts         # load/validate manifests and annotations
  repos/
    <repo-key>/
      manifest.yaml   # pinned commit, scope, coverage metadata
      layer-scopes.yaml  # reviewed closed-world precision scope per layer
      annotations/
        components.yaml
        data_flows.yaml
        occurrences.yaml
        data_items.yaml
  scripts/
    materialize-repo.ts   # optional local clone helper (not run in CI)
  .cache/               # materialized clones (gitignored)
```

## Current corpus packets

Thirty-one pinned packets live under `repos/`: the original ten (gitea, saleor, keycloak, hyperswitch-vault, medusa-customer, posthog-user, yjdh-employee, vgs-django, easy-school, ory-kratos-password) plus 19 expansion repos (discourse, redmine, wordpress, magento, nopcommerce, orchard-core, spring-petclinic, pocketbase, ghost, directus, spree, strapi, flask-login, exposed, vapor, supabase-js, auth0-express, drupal, medusa), plus the held-out chatwoot (KDATAP-973b69) and calcom (KDATAP-b8e4a8) packets, which carry proposed `pd:EmailAddress` and `pd:TelephoneNumber` occurrence gold only.

`vgs-django` and `easy-school` remain the starter packets for unit tests. License notes in those manifests are unchanged.

## Annotation workflow

1. Proposed annotations start in `review_state: proposed`.
2. A reviewer inspects pinned source at the evidence location (Grok span-check for the 2026-08-30 expansion fill; Ryan accepted that gold without a second pass) and sets `review_state` to `accepted` or `rejected`.
3. Only `accepted` annotations count toward headline evaluation denominators. Reviewed closed-world precision scope lives in `layer-scopes.yaml` per layer (`review_state: accepted` only).

### Review provenance

`provenance.review_method: bulk_unread` means a person accepted the records as a batch without reading them. On 2026-12-13 Ryan accepted the 387 component records that `grok-4.6-refine` had accepted on 2026-08-30 this way (`prior_reviewed_by` keeps the model reviewer). They count as accepted. A later record-by-record review replaces `review_method` and the date. The 173 component records the model rejected were not changed. Human review of a sample is [DATAP-1033](https://dataparade.atlassian.net/browse/DATAP-1033).

`provenance.review_method: full_read` means a reviewer read the record against the code at its cited lines (and the lines around them), with no scanner output in view, and decided one of: correct; wrong endpoints; wrong categories; wrong flow type; wrong anchor line; not a flow under the conventions (a declaration, a hub flow); duplicate of another record; or split into one record per data-access call site. `adjudication_note` states the reason, `reviewed_by` names the reader, and `prior_reviewed_by` keeps the earlier reviewers. A record that a person reviewed and the full read confirmed is left as it was. Data-flows label pass 3 (2026-12-15) read every accepted main-set flow this way and every matched development-set flow; the development-set misses it read are a seeded sample (`root-cause/data-flows-label-pass-3/README.md`). Data-flows label pass 4 (2026-12-15) read the 219 development-set flows that nobody had read in full and applied the conventions above to both sets (`root-cause/data-flows-label-pass-4/README.md`); after it every accepted development-set flow has `review_method: full_read`.

Component subject keys use the evaluator identity convention: `type:name` with a lowercase name (for example `asset:database`, `third_party:checkr`).

## Serialization alignment

These YAML files are the human-review source of truth during corpus curation. Final runtime serialization will align with `tests/eval/types.ts` once DATAP-c7dd46 lands. Until then, `schema.ts` and `manifest.ts` define the committed corpus contract.

## Eval integration

`to-eval-cases.ts` converts loaded `AnnotationRecord[]` values into `EvalCase[]` for the evaluator in `tests/eval/types.ts`.

- Maps `subject.key`, evidence line pointers, and `expected.status` / `expected.labels` directly.
- Skips `rejected` annotations; includes `accepted` by default.
- Proposed (and `needs_adjudication`) annotations are omitted unless `includeProposed: true` is passed.
- Benchmark annotations do not set `documentedGap` on eval cases.

Example:

```typescript
import { loadAnnotations } from "./manifest";
import { annotationsToEvalCases } from "./to-eval-cases";

const annotations = loadAnnotations(repoDir, "components");
const evalCases = annotationsToEvalCases(annotations, "vgs-django");
```

## Local materialization (optional)

Clone pinned repositories for local benchmark development:

```bash
pnpm run benchmark:materialize hyperswitch-vault
pnpm run benchmark:materialize --all
```

Clones land in `tests/benchmark/.cache/repos/<key>@<commit>/`. The script is idempotent and uses sparse checkout when scope paths are listed in the manifest.

`pnpm run benchmark:materialize` compiles with `tsc` then executes `dist/tests/benchmark/scripts/materialize-repo.js`.

## Candidate inventory

`candidates.yaml` preserves the repository research queue separately from executable
benchmark ground truth. A pinned commit and observed license do not make a candidate
accepted: each candidate still needs a manageable exhaustive scope, scanner-blind
proposed annotations, and human review before it may enter evaluation denominators.

**This script is not part of `pnpm test`.** CI validates committed YAML only; it does not clone upstream repositories.

## Running the benchmark (opt-in)

After materializing one or more repositories locally, run the component-layer benchmark against pinned clones:

```bash
pnpm run benchmark:materialize vgs-django
pnpm run benchmark:run vgs-django

# all materialized starter repos
pnpm run benchmark:materialize --all
pnpm run benchmark:run

# include proposed annotations (not headline denominators)
pnpm run benchmark:run --include-proposed vgs-django
```

`benchmark:run` materializes nothing. It scans `tests/benchmark/.cache/repos/<key>@<commit>/`, loads **accepted** annotations by default, and scores **each layer separately** via `tests/eval/score.ts` (see `tests/eval/README.md` for the identity and unread contract). The report prints per-layer recall, label accuracy, precision, and unread counts. Raw hits and corpus `data_actions` (privacy verbs) are labeled diagnostic. The fixture `data-actions` layer is the same diagnostic contract — scored by `eval:data-actions` and by `benchmark:run` when a packet declares `data_actions`, but never a scorecard headline gate. There is no cross-layer overall score.

The corpus runner tags findings by layer (`scanRepoByManifestLayers`) so PII regex hits cannot pollute component precision. `pnpm run benchmark:run` compiles with `tsc` then executes `dist/tests/benchmark/run-benchmark.js`.

## Third-party vendor labels (opt-in, diagnostic)

`repos/<key>/annotations/third_parties.yaml` holds one record per vendor that the packet's in-scope code sends data to (DATAP-789, DATAP-895). Types and validation live in `third-party-labels.ts`. A record names the vendor by its components-layer identity key (`third_party:<vendor>`), so it adds no node type. It adds:

- `data_categories`: what the code sends, from a closed list in `third-party-labels.ts`.
- `subprocessor`: `yes`, `no` or `unknown`.
- `route`: `sdk`, `raw_http` or `both`.
- `provenance`: the manifest entry, the imports and every in-scope call site, by file and line.
- `uncertain`: true where the labeller was not sure.

The labels are closed-world over the manifest scope. A vendor SDK declared in a manifest but never imported or called anywhere in the clone has a record with `sends_data: false`; it is listed apart and not scored. Supply-chain facts (dependency counts, CVEs, maintainers) are not labelled.

`benchmark:run` prints a vendor block for packets that have the file. `benchmark:third-parties` scores every such packet and, with `--write-report`, writes `reports/third-party-vendors.{json,md}`:

```bash
pnpm run benchmark:third-parties                    # all packets with labels, proposed labels included
pnpm run benchmark:third-parties -- --accepted-only # headline: accepted labels only
pnpm run benchmark:third-parties -- --check-only    # check cited files and lines against the clones, no scan
```

Scoring is per vendor:

- **Recall:** a gold vendor counts only when the scanner reports it at a file the label cites.
- **Vendor recall:** counts the vendor wherever the scanner reports it.
- **Precision:** reported in-scope vendors that are gold, over all reported in-scope vendors.

Declared-only findings (the scanner reports a vendor whose only evidence is a dependency manifest; the component has `declaredOnly: true`) are not predictions of "sends data":

- They are left out of the precision denominator and of the hits. A declared-only finding for a vendor whose label says it sends data stays a miss; the mismatch entry says `declared_only_found` (the scanner found the dependency but not the call).
- They are scored against the labels' declared-only category (`sends_data: false`) as a small metric of their own: the share of declared-only labels the scanner reports as declared only (recall), and the declared-only findings that have no label (precision is matched over matched plus those). The report prints it under the table, with the old definition (declared-only findings counted as calls) beside it, so the effect of the definition can be told from the effect of scanner changes. The run log has `declared_only_*`, `recall_as_called` and `precision_as_called` metrics (`history/README.md`).

A declared-only finding in a manifest that lies outside the packet's scope (a root `composer.json` of a packet scoped to `app/`; the manifest is evidence only) counts for this metric when a label cites that manifest. Without it a root manifest could never be matched.

Each miss gets one cause: `no_sdk_mapping` (SDK route, not reported), `raw_http_missed` (raw HTTP route, not reported), or `provenance_wrong` (reported, but only at files the label does not cite).

## Development third-party set

`heldout/third-party/` is a separate benchmark root with seven repositories and proposed vendor labels. It was a held-out set until 2026-12-12; since 2026-12-13 it is a normal development set (a sealed test set in a private repository does the held-out job). The normal benchmark commands do not read it. Run it with `pnpm run benchmark:materialize:heldout` and `pnpm run benchmark:third-parties:heldout`; both scripts take `--root <dir>`. It prints per-vendor misses and false positives like the main set. See `heldout/third-party/README.md`.

## Root-cause loop (third-party evaluation)

The working method for agents (sets, honesty rules, commands, pull requests) is in [docs/eval-improvement-loop.md](../../docs/eval-improvement-loop.md).

Rule: after every third-party run on the main benchmark or the development set, root-cause each mismatch. Scores improve in two ways: the scanner finds valid labels it missed, or incorrect labels get fixed. Label curation is iterative.

1. Run with history and the mismatch file, on a clean tree: `pnpm run benchmark:third-parties:mismatches` and `pnpm run benchmark:third-parties:heldout:mismatches`. Each writes a run record to `history/runs/` and a mismatch file with the same name to `history/mismatches/`. The file lists every miss (gold vendor not found: `no_sdk_mapping`, `raw_http_missed`, `provenance_wrong`) and every false positive, with label and scanner evidence (file and line), and empty `root_cause`, `note` and `action` fields.
2. Open the cited code in the pinned clone for each entry, read it, and fill in:
   - `root_cause`: `scanner_miss`, `scanner_false_positive`, `label_wrong`, `label_missing`, `naming_mismatch`, `scope_mismatch` or `uncertain`.
   - `action`: `scanner_fix`, `label_fix` or `none`.
   - `note`: what the code shows, with file and line. Optional `fix` (scanner side: one tag per kind of fix, so fixes can be counted) and `label_change` (the edit made).
3. Where the label side is at fault, fix the label in `third_parties.yaml`. For a naming mismatch where both names are the same vendor, add the scanner's key to the label's `aliases`. Do not change scanner code or rules in the same change as label fixes; list the scanner-side fixes and rank them by count.
4. Add `provenance` fields to every changed record: `review_method` (`mismatch_adjudication`, `audit_matched_sample` for the audit, `convention_rename` for a rename that applies a naming convention to a record the run matched, or `cdn_census` for a record added by the CDN census below, which no mismatch asked for), `adjudicated_in_run` (the run record file name), `reviewed_by`, `reviewed_at` (quoted date), and `audit_seed` for audit changes. The label parser reads known fields only and ignores these, so they are provenance for people. A record that is deleted is explained in the packet's `scope_note` and in the mismatch file.
5. Audit a seeded random sample of 25 matched records (true positives, real repositories only) per set. Read the code for each; fix wrong ones the same way. The seed, pool size and per-record results are stored in the mismatch file's `audit` block.
6. Re-run with `--no-history` (the tree is dirty) or commit and record. Report the metrics before, after label fixes, and after label fixes excluding the mismatch-driven ones (audit-driven only).

Bias guards:

- A label changes only after someone read the code, never because the scanner says so. A scanner report is a reason to look, not evidence.
- Every mismatch-driven change records itself in the record's provenance and in the mismatch file.
- Fixing labels only where the scanner disagrees inflates the metrics. The audit of matched records is the counterweight, and the with and without numbers show the size of the effect.
- Aliases and renames change scoring only through naming; they never add or remove a vendor.

Naming conventions (decided in pass 2, 2026-12-13):

- A label uses the scanner's vendor catalog key (`patterns/classifier/third-party.classifier.yaml`) when the catalog has one. Where the scanner derives a different name (for example from the domain), the label lists that name in `aliases`.
- `graph.microsoft.com` and the Microsoft Graph SDKs are `microsoft_graph`. The scanner's generic host detector names the same host `microsoft` (the registrable domain), so every `microsoft_graph` label carries the alias `third_party:microsoft`. A bare `microsoft` label is not used: Microsoft has separate keys for `azure`, `microsoft_365`, `microsoft_teams` and `microsoft_clarity`. A label for a Graph-backed service under another key (dispatch `microsoft_teams`) lists `third_party:microsoft` and `third_party:microsoft_graph` as aliases.
- `lemon_squeezy` is the catalog key. A label for Lemon Squeezy is named `lemon_squeezy` and carries the alias `third_party:lemonsqueezy` (pass 2 kept `lemonsqueezy` with the other alias; pass 3 flipped it so the catalog key is the label key).
- Self-hosted services that no vendor operates (a container-internal Elasticsearch, Redis, Postgres) get no label, and the scanner reporting one is a `scanner_false_positive` (`self_hosted_service`). Search clients follow the owner decision of pass 8 below.

Conventions decided in pass 3 and pass 4 (2026-12-13). The extra record fields `convention` and `review_method: convention_rename` are provenance for people; the label parser ignores them.

- **One key per vendor.** Where two label keys name one vendor, the catalog key wins and the other key becomes an alias. `facebook_pixel` is the key (chatwoot's `meta_pixel` was renamed, alias `third_party:meta_pixel`). `google_auth` is the key for Google OAuth and sign-in (huginn's `google_identity` was renamed, alias `third_party:google_identity`; the catalog has both keys for the same hosts, and `google_auth` is the one in the auth group with the larger label share). `lemon_squeezy` as above. A rename never adds or removes a vendor. Pass 7 (2026-12-14) applied the rule twice more: discourse `facebook_auth` became `facebook_login` (the catalog key, alias `third_party:facebook_auth`) and wordpress `wordpress_org` became `wordpress` (the key the scanner derives from api.wordpress.org, alias `third_party:wordpress_org`). Not changed, only aliased: `google_gemini` (catalog key `google_ai`, alias present) and `x` / `twitter` (the catalog has both keys; chatwoot's `x` carries the alias `third_party:twitter`).
- **Public script and font CDNs** (`jsdelivr`, `ajax.googleapis.com`, `fonts.googleapis.com` and `fonts.gstatic.com`). Loading a script or font from a public CDN makes the visitor's browser send its IP address and the page URL (Referer) to the CDN operator, so the operator is a third party that receives data. These records stay, with `convention: public_cdn`, `data_categories: [pd:IPAddress]`, `subprocessor: unknown` and `uncertain: true`. They are uncertain because the request comes from the visitor's browser, not from the server code, so whether they count was a policy call. The owner decided on 2026-12-13 that public CDNs are third parties: the scanner now reports them, named by the CDN operator and marked `cdn: true` (`docs/scan-output-changes.md`), and the scorer counts them like any vendor. Until pass 5 labels did not list every CDN load in a packet (nopcommerce, vgs-django and ai-chatbot said in their scope notes that static CDN assets are not recorded), and a CDN load that the scanner found and no label listed was scored as a false positive. Pass 5 lifted the floor: it searched every in-scope file of every real packet for the hosts of the scanner rule `external-hosts/public-cdn-host` and labelled each real browser load that no label had. Hits in tests, snapshots, documentation, CSP allow-lists, email templates (`email_template_asset`), disabled tags and the default URL maps of vendored libraries are not loads and get no record. A new CDN host in a later pass needs the same census. The report prints the CDN predictions apart, and the precision without the unlabelled ones, so the effect of the decision can be told from other changes. Such a prediction is a candidate for a missing label (`label_missing`); pass 5 added the two it found (nopcommerce `google_hosted_libraries`, vgs-django `jquery_cdn`) after reading the code. The models.dev logos of ai-chatbot are a static asset host, not a script or font CDN, and stay unrecorded until the owner says whether the CDN decision covers them.
- **Vendor assets in email templates** (decided in pass 4, 2026-12-13, convention `email_template_asset`). A font, image or script that an email template loads from a vendor is fetched by the recipient's mail client when the mail is opened, not by the application and not by a visitor's browser, and many clients strip or block them. The application sends nothing, so such an asset gets no record. A per-recipient tracking beacon (a URL that carries a recipient identifier) is different and would get one. This is the reason spree's `google_fonts` record, which cited the Geist and Inter font-face rules in the base mailer stylesheet, was deleted. The scanner already leaves email templates out. The owner decision on public CDNs above is about web pages that the application serves; it was not extended to email without the owner, so the owner can reverse this convention.
- **A library that runs in process is not a vendor** (pass 4). A dependency that is imported and used but sends nothing to a named party gets no record, even when it is called "declared-only" in a loose sense. casdoor's `altcha` record was deleted: altcha-lib-go creates and verifies challenges locally, and the optional remote verify posts to an operator-set endpoint with no fixed vendor host. A declared-only record (`sends_data: false`) is for a vendor SDK that is in a manifest and is not imported or called in scope (calcom `prisma_accelerate`, discourse `github` through octokit, koel `sentry`, readthedocs `sentry`).
- **A project's own hosts.** The scanner treats a repository's own domains as first-party. A service that the project's maintainers run, and that every deployment sends data to (update check, telemetry, licence check, hub, oEmbed provider), is a different party from the operator who runs the software, so the record stays, marked `convention: own_service`. Judged per case from the code: `nopcommerce` (www.nopcommerce.com receives the store URL, version and the admin email), `wordpress` (key since pass 7, alias `wordpress_org`), `wordpress_tv` (WordPress project) and `videopress` (Automattic), `ghost` (update check and Explore), `strapi` (analytics and licence registry), `directus` (telemetry and licence), `chatwoot_hub`, `discourse_hub`, `supabase` in the supabase-js repository (the SDK sends to the Supabase project API). A host that is only the operator's own deployment (the app calling itself) is not a vendor and gets no record. koel's licence call goes to `licenses.koel.dev`, Koel's own domain; nothing in scope shows it reaching Lemon Squeezy (the code only mirrors the Lemon Squeezy licence API and holds a store id), so the `lemonsqueezy` record was replaced by a `koel` record marked `own_service`. Since round 5 the scanner reports such a service when a request goes to the project's own domain and the host (`hub.`, `telemetry.`, `analytics.`, `licenses.`, `updates.`) or the path (telemetry, update check, version check, licence) says it is a service of the maintainers; the component carries `ownService: true` (`docs/scan-output-changes.md`). Services that the code reaches through a setting that no file in scope defines, or through a host that carries no such word (www.nopcommerce.com, api.wordpress.org), are not found yet.
- **Evidence at both ends of a call path** (pass 6). Where a label cites the line that sends and the scanner reports the vendor at the line where the URL or driver is chosen (ghost update check: `update-check-service.js:151` sends, `update-check/index.js:23` reads `updateCheck:url`), the label cites both lines. The scorer matches by file, so a label that names only the sending file counts a correct report as `provenance_wrong`. A label that is the same vendor as a scanner key under another name gets the alias, not a rename (koel `google_gemini` now carries `third_party:google_ai`, as directus and nopcommerce do).
- **Sending code out of scope.** Pass 3 kept the 11 main labels that are `uncertain` because the sending code is out of scope or only configuration shows the vendor (discourse OmniAuth providers, `discourse_hub`, `maxmind`, ghost `tempo`, nopcommerce `jotform`, wordpress `google_hosted_libraries`) and checked that each has `uncertain: true`. The report carries certain recall next to recall. Pass 4 flagged the other labels with the same property, so the rule is applied everywhere: directus `google_cloud_storage`, `azure`, `cloudinary` and `supabase` (the storage driver packages are outside `api/`, the config picks the driver) and chatwoot `google_cloud_storage` and `azure` (only `config/storage.yml` names the service, ActiveStorage does the upload). The test is whether the code that talks to the vendor is in scope: directus `aws` (SES client in `mailer.ts`), `mailgun`, `mailtrap`, `langfuse` and `braintrust`, chatwoot `aws` (SES in `ses_suppression_service.rb`) and koel `aws` and `dropbox` (storage classes in `app/`) have it and stay certain.
- **Vendor reached only through an out-of-scope wrapper** (pass 8 correction, 2026-12-14): the vendor gets a record when code in scope calls the wrapper or configures the vendor's SDK, even if the code that talks to the vendor is out of scope. The record is `uncertain: true`, as for the other labels in "Sending code out of scope". Pass 3 had left calcom and chatwoot Stripe out on the scope note alone, and the scanner finding was counted as a false positive. Both were wrong: calcom `deleteUser.ts:7` calls `deleteStripeCustomer`, and chatwoot `config/initializers/stripe.rb:3` sets `Stripe.api_key`, and the files are inside the scopes. Both packets now have an uncertain `stripe` record and a scope note that says so. A vendor that no in-scope line calls or configures (only the out-of-scope wrapper's own files name it) still gets no record.

Owner decisions of pass 8 (Ryan, 2026-12-14). The owner can reverse them.

- **Self-hostable search clients are not third parties.** A client for a service that is usually self-hosted (Elasticsearch, OpenSearch, Meilisearch, Typesense, Solr) is not a third party, unless the code points at a hosted vendor endpoint (for example Elastic Cloud or Algolia, where a fixed vendor host or a vendor-only credential is in the code). This is the same rule as "self-hosted services get no label". An operator-set cluster URL or an optional cloud id (orchard-core `CloudId`) is configuration, not a vendor endpoint. Applied in pass 8: the orchard-core `elasticsearch` record and the koel `meilisearch` record (declared in `composer.json` only) were removed, each explained in its packet's `scope_note`; the readthedocs scanner report for `elasticsearch` is a `scanner_false_positive` (`self_hosted_search_client`) and its label stays absent. A search client that signs requests for a cloud vendor (chatwoot's Searchkick with AWS credentials) is recorded under that vendor (`aws`), not under the search engine. Hosted-only search (Algolia) stays.
- **VideoPress is its own vendor key.** `videopress` is an Automattic service, separate from `wordpress` (api.wordpress.org) and `wordpress_org`, in the same way as `wordpress_tv`. The wordpress label already used `videopress`; the oEmbed endpoint host is `public-api.wordpress.com`, which the scanner names `wordpress`, so the scanner side is a naming item. No alias to `wordpress` is added, because that would merge two vendors.

Audit sampling (pass 2): the pool is every label with `sends_data: true` in a real repository (packets whose key starts with `scanner-fixtures` are left out) that is not a miss in the run, sorted by id. It is shuffled with a Fisher-Yates walk from the last index down to 1 using mulberry32 seeded with the recorded seed, and the first 25 are read. The seed, pool size and per-record result are in the mismatch file's `audit` block.

Mismatch files are committed with the run record they belong to. `history/mismatches/` is described in `history/README.md`.

## Root-cause loop (components layer)

The same rule as for third parties: after every scorecard run, root-cause each component mismatch. Scores improve when the scanner finds valid labels it missed, or when wrong labels get fixed. Component labels are mostly unread (`review_method: bulk_unread`, 387 of them accepted by a model and then in bulk by the owner), so label errors are expected and the loop is also how those records get read.

1. Run with history and the mismatch file, on a clean tree: `pnpm run benchmark:scorecard:mismatches` (about 15 minutes; it is `benchmark:scorecard --mismatches`, and needs a full run). It writes a run record to `history/runs/` and a mismatch file with the same name to `history/mismatches/`, schema `component-mismatches/1`. The file lists every miss (an accepted, read gold component with no scanner match) and every false positive (a scanner component in the exhaustive scope that matches no gold record). The lists come from the scorer's own assignment, so `totals` in the file equals the scorecard (misses = gold - matched, false positives = predicted - matched).
2. Each mismatch has a mechanical `cause` from comparing the pair at the same evidence location. Misses: `no_finding_at_location`, `subtype_differs`, `type_differs`, `vendor_differs`, `ambiguous_assignment`. False positives: `no_gold_at_location`, `gold_differs`, `gold_already_matched`, `ambiguous_assignment`. `near` lists the scanner components (for a miss) or labels (for a false positive) at the same location or with the same key elsewhere in the packet. The `cause` is a reason to look. It is not the root cause.
3. Open the cited code in the pinned clone and fill in:
   - `root_cause`: `scanner_miss`, `scanner_false_positive`, `label_wrong`, `label_missing`, `naming_mismatch`, `scope_mismatch`, `identity_model` or `uncertain`. `identity_model` is the case where the scanner and the label agree on the component but the scorer's identity (type, subtype and vendor, matched at the evidence lines) cannot pair them, for example a third party whose subtype differs although the vendor is the same ([DATAP-1035](https://dataparade.atlassian.net/browse/DATAP-1035)). It is not fixed in the scorer in a label pass; count it and report it.
   - `action`: `scanner_fix`, `label_fix`, `scorer_fix` or `none`.
   - `note`: what the code shows, with file and line. Optional `fix` (scanner side: one tag per kind of fix, so fixes can be counted) and `label_change`.
4. With hundreds of mismatches, group the ones a rule decides (for example identity-model cases by key shape) and read a seeded random sample of the rest. Record the seed and sample size in the mismatch file's `read` block and report counts as read or extrapolated, with the sampling caveat.
5. Fix a label only after reading the code, never because the scanner says so. Set the record's provenance: `review_method: mismatch_adjudication` (`audit_matched_sample` for the audit), `adjudicated_in_run` (the run record file name), `reviewed_by`, `reviewed_at` (quoted date), `audit_seed` for audit changes. A record that was read and confirmed without change gets `review_method: agent_review`, replacing `bulk_unread` (`prior_reviewed_by` stays). Do not change scanner code or rules, or third-party labels, in the same change.
6. Audit a seeded random sample of 25 matched records, read the code for each, fix wrong ones the same way. The seed, pool size and per-record results are in the mismatch file's `audit` block. Sampling is the one described for third parties: sort the pool by id, Fisher-Yates from the last index down to 1 with mulberry32 seeded with the recorded seed, read the first 25.
7. Re-run with `--no-history` (the tree is dirty) or commit and record. Report the metrics before, after label fixes, and after label fixes excluding the mismatch-driven ones (audit-driven only).

The bias guards are those of the third-party loop: a scanner report is a reason to look, never evidence; every mismatch-driven change records itself in the record's provenance and in the mismatch file; the audit of matched records is the counterweight.

Decided in components pass 1 (2026-12-14, run `20261214T013120Z-scorecard-benchmark-05bbf39e`; the owner can reverse any of these):

- **A component record names a component, not a constant, a form or an outbound client.** Eight accepted records were rejected after the code was read (`review_state: rejected`, `expected.status: negative`, `review_method: mismatch_adjudication`, the reason in `provenance.adjudication_note`): two constants of an API interface labelled as a database (magento `CustomerInterface::PASSWORD`, the line shows `GENDER`, and `CustomerInterface::EMAIL`, the line shows `UPDATED_AT`), an outbound Stripe wrapper labelled as an API (ghost), an HTTP client cookie class labelled as an auth service (wordpress), form models labelled as a service (orchard-core `Form`/`LoginForm`/`ResetPasswordForm`: the one in the first reading and two more found when the unmatched records were read again), and a duplicate `asset:service` record of a SendGrid third party (medusa).
- **A route file stays in the exhaustive scope and every route in it is labelled** (owner decision, 2026-12-14, and a labelling pass from reading the file, independent of scanner output). `config/routes.rb` of redmine and discourse had 1 and 12 records for hundreds of routes, so real routes counted as false positives. Labelling only the routes the scanner reports would be adjudication bias, so the whole file was read: every `get`, `post`, `put`, `patch`, `delete`, `match`, `resources`, `resource` and `root` declaration counts as a route. Left out: engine `mount`s (Sidekiq, Logster) and routes that exist only under `Rails.env` test, development or local.
- **An API component is one per controller or resource** (owner decision, 2026-12-14). Not one per route line and not one per app: "Issues API", "Users API". A record has one `asset:api` subject and lists all of its route lines in `evidence_locations` (the first one is also `evidence`); a scanner finding matches the record when it overlaps any of them. Grouping rule: Rails `resources`, `namespace` and `controller` blocks and `to: 'controller#action'` give the controller (a namespace is part of its name, `Admin::UsersController` is "Admin Users API"); routes with no controller (`redirect(...)`) are not components: a redirect handles no data, so the discourse "Redirect routes API" record (11 routes) was rejected; `webapi.xml` gives the service class of each `<route>` (`GroupRepositoryInterface` is "Group Repository API"); WordPress REST gives the controller class; for other frameworks the handler class or module (a Drupal controller with two `#[Route]` attributes is one record; a Magento or Spring controller class stays one record). Provenance: `review_method: agent_review`, `reviewed_by: claude-sonnet-5.5`, `reviewed_at: '2026-12-14'`, and `regroup_note` (regrouped from per-route records). The regrouping was done by script from the route lines of the files, then 20 groups were checked against the code (seed 20261214; result in the mismatch file's `regroup_check`). The scanner reports one merged `asset:api` component per packet; until it is split per controller or resource (see the PR's "Next components round") the one-to-one assignment cannot pair it with these records. Counts: redmine 58 groups for 239 routes, discourse 141 for 891 (and the rejected redirect group), magento 8 for 42 `webapi.xml` routes, drupal 1 for 2.
- **A function or method is not a component** (owner decision, 2026-12-14). A record whose subject is one function, method or query scope (`wp_hash_password`, `UserAuthToken.lookup`, `SignOutAsync`, `Customer::getEmail`, `scope :admin`) is rejected (`review_state: rejected`, `expected.status: negative`, `review_method: mismatch_adjudication`, `adjudicated_in_run`, `reviewed_by: claude-sonnet-5.5`, `reviewed_at: '2026-12-14'`, reason in `adjudication_note`). The test is what the record names, not where the evidence line sits: a class record whose evidence line is inside a method (redmine `User` at `try_to_login`, ghost `MemberRepository`) stays. A route handler that is a method is an API route, not a function record.
- **An entity class is not an actor** (owner decision, 2026-12-14). A record of type `actor:*` whose subject is a data model (an ORM or entity class, an interface or type of the user model, a content-type schema) is rejected with the same provenance. A `User`, `Customer`, `Owner` or `WP_User` class is data about people, not the party that acts. Actor records that are not entity classes stay (a module registration, a request-body field, a protocol), and the open question of what an actor is in code remains with the owner.
- **Third-party records in `components.yaml` were not edited.** Third-party label changes are another change; those mismatches are classified only.
- **Provenance of a record that was read and kept.** `review_method: agent_review` replaces `bulk_unread` (`prior_reviewed_by` stays), with `reviewed_by: claude-sonnet-5.5`, `reviewed_at: '2026-12-14'` and `adjudicated_in_run`. The bulk acceptance by the owner on 2026-12-13 stays in git history. Records that were only matched by a rule, or read and left `uncertain`, keep `bulk_unread`. The audit records carry `audit_seed`.

Decided in components label pass 2 (2026-12-14, runs `20261214T180026Z-scorecard-benchmark-7627f016.json` and `20261214T180206Z-scorecard-components-dev-7627f016.json`; the owner can reverse any of these):

- **One component, one record.** Two accepted records that name the same component (the same line, or the classes of one entity: a model and its resource model, an entity and its `IRepository<T>` field, an interface and the class that implements it) are merged: the survivor keeps its id and lists the other record's lines in `evidence_locations`, and the other record is rejected (`review_method: mismatch_adjudication`, reason in `adjudication_note`). The one-to-one assignment drops every pair of a scanner finding that overlaps two records of the same identity, so a duplicate also hides a correct finding. Flow gold that named a rejected record names the survivor. The grain of a database record (one per datastore or one per table or entity) is not decided by this; see the pass's pull request.
- **A nested resource line belongs to the nested controller.** In a Rails route file, `resources :notes` inside a `resources :volunteers do` block routes to `NotesController`, so the parent controller's span stops before it (casa Hearing Types and Volunteers).

Applied in components label pass 3 (2026-12-14, runs `20261214T182613Z-scorecard-benchmark-9d52414e.json` and `20261214T182754Z-scorecard-components-dev-9d52414e.json`). No new convention; existing decisions applied to records that had not been read against them:

- **The 2026-09-21 Ruby policy covers the development set.** `corpus-changes/2026-09-21-ruby-component-taxonomy.yaml` (approved by the user) makes Rails models, controllers, concerns, jobs, mailers, serializers and ordinary service classes evidence, not components; concrete authentication mechanisms, datastores, APIs, actors and third parties stay. The casa mailers, Noticed notifiers, the SMS delivery method and the plain service objects (23 records) are rejected; the vendors they call stay. API records per controller follow the later owner decision and stay.
- **Entity-class actors in the development set** (casa `AllCasaAdmin` and the `User` STI subclasses) are rejected under the owner decision of 2026-12-14.
- **A record that names no component** is rejected: one call (directus `emitter.emitFilter('auth.login')`), a property (drupal `$passwordChecker`), a field type or a constant block (pocketbase `EmailField`, `PasswordField`, collection type names), a serializer (yjdh `EmployeeSerializer`), a model with no logic over a log table (discourse `UserAuthTokenLog`) and an association line (discourse `has_many :scopes`). Records whose standing depends on an open owner question (Rails models with token or credential logic, authentication implemented in one handler function) are not changed.

Applied in components label pass 4 (2026-12-14, runs `20261214T185400Z-scorecard-benchmark-f3673d4c.json` and `20261214T185542Z-scorecard-components-dev-f3673d4c.json`):

- **The evidence of a record is the code it names.** A record anchored on a blank line, a doc comment, an import or a constructor of the class it names is moved to the declaration of that class, function or connection (directus `AuthenticationService`, `extract-token`, the Knex connection; exposed `DatabaseApi`; strapi `session` middleware and local strategy; wordpress `wpdb`, `WP_Object_Cache`, `WP_Session_Tokens`, `WP_REST_Users_Controller`). The candidates came from a scan of every accepted record for evidence lines that hold no code; each was read before the move. A third-party record that cites the import of the vendor SDK keeps it (third-party provenance). Records whose existence or type is an open owner question (discourse `site_settings`, strapi `session-manager`, the pterodactyl Wings actor) were not moved.

## Data-flow and occurrence conventions (owner decisions, 2026-12-14)

Decided from the root-cause analysis in [analysis/2026-12-14-data-flows/](analysis/2026-12-14-data-flows/README.md). Labels and the scorer follow these; a change needs the owner.

- **An ORM or entity declaration is not a data flow.** A model, schema or column declaration says where data is stored. A flow is data that moves from one component to another.
- **Route flows are grouped per controller or resource**, the same grain as API components: one flow per data path through an API, not one per route line.
- **Internal hub flows are not scored.** The application's own routing to its APIs is structure, not data movement.
- **Precision counts only predictions in fully labelled files.** A prediction in a file where not every flow has been labelled is not counted as a false positive. A scope that claims a file is exhaustive must label every flow in it.
- **`user_id` and similar keys are a user identifier (`pd:UID`), not a username (`pd:Username`).**
- **A username lookup is `pd:Username`, not `pd:UID`** (decided 2026-12-15 by the lead, on the owner's delegation). `User.objects.get(username=username)` and `user.username` name the sign-in name. Only an id key (`user.id`, `memberId`, `owner_id`) is `pd:UID`.
- **A vendor's customer id is `pd:UID`** (decided 2026-12-15 by the lead, on the owner's delegation). A Stripe or other payment-provider customer id (`stripe_customer_id`, `customer.id`) names the person's account at the vendor, so it counts as a user identifier. An id of a non-person thing (`orderId`, `productId`, `postId`) and a bare `id` do not.
- **A code comment is not an occurrence.** The occurrence layer drops comments, as it does today; comment-only gold records are out of scope. This rule is for occurrences only; for data items see the next section.
- **A flow with no personal data still counts as a data flow when the code moves data between components.** A call that reads or writes a component's store is a flow whether or not a personal-data word is near it. The labels already hold such flows. The scanner emits them with the categories it finds, or with none. Decided by the lead on the owner's delegation, 2026-12-14; the owner can reverse it.
- **Each data-access call site is its own data flow, anchored at the call's line.** A flow's code citation points at the exact line that moves the data. Several calls in one function to the same store are several flows. The diagram may still draw one edge per component pair. Decided by the lead on the owner's delegation, 2026-12-15; the owner can reverse it.

- **A stored password hash is `pd:Password`** (decided 2026-12-15 by the lead, on the owner's delegation; the owner can reverse it). The data-items layer already uses `pd:Password` for the stored hash, so one thing has one name in every layer. Flow labels do not use `dpx:PasswordVerifier`; a flow that writes or reads a stored hash carries `pd:Password`. Applies to the main set and the data-flows development set.
- **A call into a business service is not a data flow** (decided 2026-12-15 by the lead, on the owner's delegation). A call from a controller to a service, or from one service to another, does not move data between components because the callee later touches a store. The flow is at the data-access call (an ORM, SQL, mapper, HTTP, queue or file call), or at the call into a store class: a class whose name or interface names a data-access role (repository, DAO, mapper, store, manager, cache or cache service, storage). A record anchored on a call into a business service is rejected, or moved to the data-access call when that call is in the same cited file and not yet labelled. A call from one function or method to another inside one component (an `intra_component_lineage` record whose two ends are the same component) is not a call between components and is not covered by this decision. Applies to both sets.
- **A bare `token` is `dpx:AccessToken`** (decided 2026-12-15 by the lead, on the owner's delegation). A variable, field or parameter named `token` that is read from or written to a store is an access token (an API, session, verification or reset token). CSRF, pagination and parser tokens are not. A label that names a session explicitly in the code (a session id, a session cookie) keeps `dpx:SessionToken`. Applies to both sets.
- **Magento's login field named `username` is `pd:EmailAddress`** (decided 2026-12-15 by the lead, on the owner's delegation). Magento's customer login takes the email address by default, so the `username` key of its login request holds an email address. This is an exception to the rule that a username lookup is `pd:Username`; it is named by the code (`Magento\Customer`), not by the word.
- **Caller role: `auth_service` or `service`** (decided 2026-12-15 by the lead, on the owner's delegation). The caller of a flow is the class that holds the call (the module, for a file with no class; the function, for a file of free functions that mixes jobs, as WordPress `user.php`). It is `asset:auth_service` when the main job of that class is authentication or authorisation: sign-in and sign-out, sessions, tokens that prove identity or grant access, checking, storing or resetting credentials, or permissions and roles. The signs are that most of its public methods do this, or that it implements the framework's authentication interface (Spring Security `UserDetailsService`, an authentication provider or strategy, a session or token store). A class whose main job is something else (orders, profiles, rows of users, invitations sent through a library, exports, mail, caches, the application's start-up file) is `asset:service`, even when some of its methods handle a credential; read what the class does itself, not the library it calls. A controller, route handler or Next.js route is `asset:api`. The role is decided once per class and applies to every record whose caller is that class. Applies to every flow record in both sets.
- **One flow per data-access call site, also for ranges** (lead, 2026-12-15, clarifies the earlier decision). A cited range that holds several data-access statements (a read and a write; two store calls) is one record per call. One statement that spans several lines (a call with a long argument list, a query builder chain, a `create` with a block) is one flow, cited from its first line to its last. A range that holds setup statements around one call is cited at the call.
- **A vendor call through a helper is labelled at the request, unless the helper is a client of the vendor** (lead decision in data flows label pass 8, 2026-12-25, on the owner's delegation; the owner can reverse it).
  - *The code's own helper*, a function in the same file or a private method of the same class that wraps the request (`_crisp_get`, `_get`, `_post_with_retry`): the label goes on the request inside the helper, as label pass 4 did for bookstack. A request line that serves several callers is one record.
  - *A client object of the vendor*, an SDK or the code's own type whose name or interface names the vendor (`s.stripe.GetCustomer(...)` in ntfy): the label stays on the call to that object, as for a call into a store class.
  - *A function that no scoped file defines* (a library, or an injected sender such as `nexus_call` in jarviscore): the call to it is the request.

Applied in data flows label pass 5 (2026-12-25, main set, [root-cause/data-flows-label-pass-5/](root-cause/data-flows-label-pass-5/README.md)):

- **The third-party end of a flow record names the vendor in `endpoint_key`** and the vendor's kind in `component_subtype`. The scorer compares both, so a record with the kind in both places cannot match a right flow. The identity key keeps the kind. `email_provider` and `auth_provider` ends are the exception: the scanner adapter uses the kind as the key there.
- **A request made inside a class's own private helper is labelled at the request,** not at the lines that call the helper (the "helper call instead of the HTTP call" case of label pass 4). A request line that serves several callers is one record.
- **A request whose host depends on a setting or a token has one record per vendor,** as the fixtures already do for two vendors behind one call.

Applied in data flows label pass 6 (2026-12-25, fixture packets, [root-cause/data-flows-label-pass-6/](root-cause/data-flows-label-pass-6/README.md)):

- **A client's constructor or connection is not the flow when the code in scope also makes the call.** The record cites the call, and its rationale names the line that sets the host. Two vendors behind one call are two records on the same lines. When no line in scope sends the data (a tracing exporter, an agent framework that is given a model or a tool connection), the record stays on the line that sets up the connection.

How the scorer applies the precision rule: precision counts predictions in the files a layer's `exhaustive_scope_files` lists, and, for the listed subject keys only, in the files of its `concept_scopes`. A file that was read for a layer but is not fully labelled goes in `partial_scope_files` instead (`layer_scopes.<layer>.partial_scope_files`, a list of paths). It does not count for precision. Run records also carry the read-scope precision, which counts both lists as precision did before this decision, and the closed-world precision cap of each scope (`history/README.md`), so a change of scope can be reported under both definitions.

## Root-cause loop (occurrences layer)

`benchmark:scorecard:mismatches` writes `history/mismatches/occurrences/<run record>.json` (schema in `history/README.md`). The false positives of the develop baseline were classified from a seeded sample in [analysis/2026-12-14-data-flows/](analysis/2026-12-14-data-flows/README.md), section 3, and are not read again one by one. A pass reads the misses, audits a seeded sample of 25 matched records per set, and fixes labels only where the code proves them wrong, missing or duplicated. Provenance is the one of the components loop.

Applied in occurrences label pass 1 (2026-12-14, owner decisions above):

- **Comment-only gold is rejected.** The ten accepted records whose evidence is only a comment (eight Rails schema annotation comments in discourse, a Go doc comment in pocketbase, a PHP `@property` docblock in wordpress) are `review_state: rejected`, `expected.status: negative`, `review_method: mismatch_adjudication`, with the reason in `adjudication_note`.
- **One record per occurrence.** Two accepted records on the same line and concept are one occurrence; the record whose evidence starts on the code line stays (when both start on it, the narrower one) and the other is rejected (`review_method: audit_matched_sample`, `audit_seed`). The audit found three such pairs (nopcommerce `Customer.Email` and `Customer.Phone`, wordpress REST user schema `email`); the scorer let one finding match both records of a pair.
- **The occurrence scope claims only fully labelled files.** Every file in the occurrence `exhaustive_scope_files` of every packet was read. A file that holds an occurrence, or an uncertain case, of a concept the occurrence layer reports (first, last and full name, birth date, telephone, physical address, identity and account numbers, username, user id, email, password) with no accepted record moved to `partial_scope_files`; `partial_scope_reasons` cites one such line per file. The files left as exhaustive hold no such occurrence (for example an OpenID client's display name, a pet's birth date, error-code strings, a JWT signing secret). The scope `provenance` records `review_method: scope_census`. A label pass that labels a file in full moves it back.
- **A file returns to the exhaustive scope only after a census** (occurrences label pass 2): every line of the file is read and every occurrence of a concept the occurrence layer reports gets an accepted record (`review_method: file_census`). An occurrence is a line that names the data (a field, key, parameter, variable or accessor named for it); an intermediate value that carries it under another name (a decoded header) is not labelled. Needs-adjudication records on those lines are adjudicated instead of duplicated: the legacy keys `user_identifier`, `credential_secret` and `person_name` had mapped a username to `pd:UID`, a password to `pd:SecretText` and a first or last name to `pd:Name`; the census corrects the concept from the code (`prior_subject_key` and `prior_labels` keep the old values). Files whose occurrences depend on an open question (route parameters, user-model primary keys, `created_by`-style keys) wait for the owner.
- **What a citation counts.** A line counts when it holds, reads, writes, passes, validates or declares the value or its field, as in the concept packets: `validates :email`, `$credentials['mail']`, `findOne({ where: { email } })`, a column or property declaration, a user id key (`pd:UID`). Datasource credentials count, as the `jvm-manifests-basic` fixture gold has it (`config/database.yml.example` `password:`). Route parameters (`:username`, `/V1/customers/:email/activate`), a wallet address that signs a user in, the OIDC `sub` claim and a settings key that only names a password setting were cited as uncertain; uncertain is enough to leave a file out of the exhaustive scope.

## Data-item conventions (lead decisions on the owner's delegation, 2026-12-14)

Decided by the lead on the owner's delegation, 2026-12-14; the owner can reverse it. Labels follow these in every packet of both sets, read from the code; a change needs the owner. They replace the closed concept map rule of label pass 1 for the concepts below.

1. **A user identifier is a data item, `pd:UID`.** The key of a person's record (user, customer, member, employee, student), a key that points to one (`user_id`, `member_id`, `customer_id`, `author_id`), and the person's subject id at an identity provider (`sub`, `uid`, `external_id`, `provider_id`, `distinct_id`). Not a user identifier: the id of a session, credential, token or application password, and a primary key shared by every model. An IP address is `pd:IPAddress`, not `pd:UID`. A record is labelled where the field is declared (model, schema, type or annotate line), not at each use.
   - **1a. A comment that declares a stored field counts toward data items.** Rails annotate schema lines (`#  email :string`) and PHPDoc `@property`/`@type` tags declare a column, so they are data-item evidence. **The no-comments rule stays for occurrences only**: an occurrence is code that handles the value, and a comment never is. A comment that only mentions a field (prose, a TODO) is evidence for neither layer.
2. **Address parts are their own concepts.** A field the code holds for one part is `pd:Street`, `pd:PostalCode`, `pd:City` or `pd:Region` (state, county, province, city area). `pd:PhysicalAddress` is for a single whole-address field. A field named `address` beside a separate city field holds the street part (`pd:Street`). The scanner emits the part concepts for such fields.
3. **A display name is `pd:Name`** (`display_name`, `nickname`, a user's or commenter's `name`).
4. **A derived name is not a separate data item.** A method that joins first and last name returns data the stored first-name and last-name fields already count.
5. **Placeholder and test payloads with hard-coded test values are not data items.** An email address used as the login is `pd:EmailAddress` (what it holds), not `pd:Username`. A customer VAT or tax number is a data item, `dpx:TaxIdentificationNumber`.
6. **A stored password hash is `pd:Password`.** Devise (`devise :database_authenticatable`) implies a password, as Rails `has_secure_password` does.
7. **A GitHub login is `pd:Username`** (posthog `get_github_login`).

Applied in data-items label pass 2 (`adjudicated_in_run: label-pass-2 (owner decisions 2026-12-14)`, `review_method: agent_review`; each note names the decision and the file and line). The development set was labelled under these rules before the scanner was run on it. Its open concepts (name prefix and suffix, a user's URL slug, IP addresses, tokens and secrets) are settled by label pass 7 below.

Applied in data-items label pass 7 (2026-12-25, main set; lead decisions on the owner's delegation, the owner can reverse them; `root-cause/data-items-label-pass-7/`):

- **The data items of the main set follow the stored-field rulings of 2026-12-22** ("Stored-field conventions" below), so one field has one label in both layers: a person's IP address (6), access, session, reset, invitation and one-time tokens stored or sent raw (5, 10, 27, 35), a hash of a token (not a data item, 10), a secret or service account of the application, such as its login at a mail or directory server (not a data item, 5), a country and a picture ("Type gap: ", 15), profile text and the text of a comment (24), a device id (21), a user agent (31), a company name (not a data item, 19).
- **A middle name, a name prefix and a name suffix are parts of a name**, `pd:Name` (magento).
- **A person's unique URL slug is `pd:UID`** (ghost `users.slug`, wordpress `user_nicename`): it is unique and points to the person's record, as in convention 1.
- **A person's account name at another service is `pd:Username`** (ghost `users.twitter` and the like), as a GitHub login is (7).
- **The value a session cookie carries is the session token**, `dpx:SessionToken`, also when the column is called `session_id` (ghost). The id of a session row stays outside the layer (strapi `sessionId`).
- **A container and its keys are not both labelled** (28): hyperswitch `Card` fields are labelled, fields of type `Card` are not.
- **`possible` has no data-item state.** A field that the rulings call possible stays `needs_adjudication`, with the ruling in its note, and is not scored. So does a field that holds several types by row (keycloak `secretData`, orchard-core `UserToken.Value`): a data-item record holds one type.
- **Not covered:** a person's gender (the taxonomy has no type; easy-school, magento, nopcommerce), a card's security code, and saleor, medusa and discourse, which are the check set and were not opened.

**Where a person's key is labelled** (label pass 3, applying decision 1 and the "what the file handles" rule of label pass 1). Label pass 2 labelled `pd:UID` at column declarations it found by name and missed foreign keys declared in other ways. The rule now:

- A column that holds a person's key gets one record per table and column, at its in-scope declaration: a schema, entity or annotate line if there is one; otherwise the association line that names the column. Association lines: Rails `belongs_to :user` (which declares `user_id`), `has_many … foreign_key: :creator_id`, JPA `@JoinColumn(name = "user_id")` and `@JoinTable` join columns, Eloquent `hasMany(Server::class, 'owner_id')`. A plain `has_many :posts`, which names no column, is not a declaration.
- A file that reads or writes such a column whose table is not declared in scope gets one record at its first use of that column (saleor `Order.objects.values("user_id")`, redmine `User#remove_references_before_destroy`).
- Not labelled: a parameter or local variable that carries a key already declared in scope (wordpress `$user_id`, magento `$customerId`), and an association that names a column already labelled elsewhere in scope (ghost `joinFrom: 'member_id'`, declared in `schema.js`).
- Polymorphic keys are labelled only when the code shows the owner is a person (spree `Address#user_id` returns `owner_id` for a customer). Ghost `actions.actor_id` and `written_by_id` can point to an integration and are left for the owner.

- A record anchored at a use rather than a declaration is marked `provenance.anchor: use_site` with an `anchor_note` that names the declaration the packet's scope leaves out: redmine `user.rb:997` (attachments.author_id), saleor `models.py:134` (Order.user_id). Spree `address.rb:64` is a declaration (`belongs_to :owner, polymorphic: true`) with `anchor: association_polymorphic`: the owner may be a customer, a company node or a seller, and the key is a person's key only when `customer_owned?`.
- **Labels from code, not from scanner output** (merge steward, 2026-12-15). Scanner round 4 reported `pd:UID` at lines that this pass then labelled. Two development-set records that came directly from those reports were removed (jhipster-sample-app `User.java:95`, pterodactyl `User.php:190`; see `heldout/components/README.md`). The main-set records at the same reported lines (keycloak `CredentialEntity.java:60`, redmine `principal.rb:31` and `:37` and `user.rb:997`, spree `customer_methods.rb:58-78` and `address.rb:64`, saleor `models.py:134`) stay, because the pass rule (an association line or a use of the column names it, read in the code) gives them independently of the report, and the PR reports the numbers without them as well.

The candidates came from a sweep of every in-scope file on both sets for association and join-column declarations and for annotate lines of `*_id` columns that name a person (`*_by_id`, `creator_id`, `volunteer_id`). Each candidate was read in the code. Provenance: `adjudicated_in_run: label-pass-3 (person keys at foreign-key declarations)`, `review_method: agent_review`.

Applied in data-items label pass 4 (2026-12-25, development set only; lead decision on the owner's delegation, the owner can reverse it):

- **The data items follow the stored-field rulings of 2026-12-22** ("Stored-field conventions" below), so one field has one label in both layers. They settle the concepts that convention 1 and label pass 1 left open: a person's IP address is `pd:IPAddress` (6); a session, reset, invitation or confirmation token stored or sent raw is `dpx:AccessToken` or `dpx:SessionToken`, and a stored hash of a token is not a data item (10, 35); a TOTP secret is `pd:SecretText` and a one-time code is `dpx:AccessToken` (27); a country is `pd:Location` and a picture of a person `pd:Identifying`, with "Type gap: " in the rationale (15); a profile text is `pd:Identifying` (24); an advertising click id is `pd:Tracking` (22); an id that follows one visitor, and a reference to it, is `pd:UID` (21). The id of a sign-in session stays outside the layer.
- **A field in a request or view model takes the type the stored field would have** (eshop `ResetPasswordViewModel.Code`, jhipster `KeyAndPasswordVM.key`).
- **A field that a query names, in a table no in-scope file declares, gets one record at its first use** (the label pass 3 rule for person keys, now also casa `casa_cases.birth_month_year_youth`). An object key read as `user.id` is not labelled.
- **Not settled:** a map with some known personal keys and other open ones (supabase-auth `IdentityData` and `SignupParams.Data`). A stored-field label lists several types; a data-item record holds one. Both stay `needs_adjudication`.
- **The main set follows the same rulings since data-items label pass 7** (above), except saleor, medusa and discourse, which that pass did not open.

## Root-cause loop (boundaries)

Boundary labels (`annotations/boundaries.yaml`, `boundary-labels/1`) give the innermost boundary kind of an element and whether a flow crosses a boundary, for the STRIDE packets (chatwoot, directus, juice-shop, marketmenow, scanner-fixtures). They are definite cases only, not exhaustive, so precision covers labelled flows only. The same loop as for the other layers applies:

1. Run `pnpm run benchmark:boundaries:mismatches` on a clean tree. It writes a run record and a mismatch file (`boundary-mismatches/1`, `history/README.md`). Each missed label lists the scanner flows or elements near it.
2. Read the code at the label's evidence and at the near scanner evidence, and fill in `root_cause` (the causes of the components loop), `action` (`scanner_fix`, `label_fix`, `scorer_fix` or `none`), `note` and `data_flows_fix`: true when the miss would become a hit if the scanner emitted the labelled flow. A boundary scanner round changes boundary rules only (`patterns/boundaries.rules.yaml`, `src/boundaries/`); a miss that needs a new or different flow belongs to the data-flows layer.
3. The root-cause table of each pass is in `root-cause/` (`root-cause/boundaries-*/README.md`).
4. A changed label gets a `provenance` mapping (`review_method`, `adjudicated_in_run`, `reviewed_by`, `reviewed_at`, and `audit_seed` for the audit). The parser keeps it and the scorer ignores it.

**A backend that hosts several APIs is the application** (lead decision, 2026-12-15; the owner can reverse it). `asset:api` is one controller or resource API (components convention above, #214). A label for the whole backend process, which serves many controllers or resources, is keyed `asset:application`, as an element and at either end of a flow (`flow:asset:application->third_party:openai`). The main set was re-keyed by #232 (chatwoot, directus, juice-shop). The boundaries development set was re-keyed under the same decision: all seven packets labelled their whole server as `asset:api` (an Express app, a Django project, Rails controllers, two Spring Boot apps, a Go server, a Next.js app, a Laravel app), 38 labels, each with `provenance.review_method: lead_decision` and a `rekey_note`. Expected values and evidence did not change.

A label's `subject_key` uses the element key convention, `componentScannerIdentityKey`: `third_party:<vendor name>` for a vendor, `asset:<subtype>` or `actor:<subtype>` otherwise. A flow label is `flow:<source key>-><target key>` with the same convention at each end, and the scorer keys scanner flows the same way (`boundaryFlowKey` in `boundary-report.ts`). It does not use the data-flows key (`dataFlowScannerIdentityKey`), which since 2026-12-07 names a third party by its subtype and the application hub as `service`: two vendors of one kind would share a key, and the label parser allows one label per key (`root-cause/boundaries-1/README.md`).
How the data-flow gold records these (data flows label pass 1, `root-cause/data-flows-label-pass-1/`): a declaration flow is `review_state: rejected` with `expected.status: negative` and the reason in `provenance.adjudication_note`. A route flow is one record per API component with the component's route lines in `evidence_locations`; the per-route records it replaced are `rejected` with `provenance.merged_into` and stay `positive`, so they are not negative checks. A second record of the same flow on the same lines is `rejected` with `provenance.duplicate_of`. A `data_flows` layer scope that does not label every flow in its files is `review_state: rejected` with a `scope_note`, so its predictions are not counted in precision.

## Flow funnel (compass metrics; the strict match stays the headline)

`pnpm run benchmark:flow-backtrace` (main set) and `benchmark:flow-backtrace:dev` (data-flows development set) write a `funnel` block into the trace JSON under `history/backtrace/` and a "Flow funnel" section into its Markdown, so the funnel is tracked over time with each run. The strict scorer match is all or nothing; the funnel shows how far the scanner got on each gold flow. Stages are cumulative (a flow counts at a stage only if it passed the earlier ones), each as a count and a share of all gold flows:

1. source endpoint found (the trace's own endpoint test: a matched component, or a predicted component of the same type)
2. destination endpoint found
3. linked: some predicted flow between those two components exists in the packet, at any location
4. located: that flow's evidence overlaps the gold flow's lines, or sits within the 5-line window
5. right data: a located flow carries every gold category. Partial credit is reported next to it: the mean share of gold categories carried (over all gold flows, and over located flows)
6. full match: the strict scorer match

The precision side runs the predicted flows of fully labelled scopes (matched flows and in-scope false positives) through the counterpart stages: endpoints in gold (a gold flow has this source and target), located at gold, right data (carries every category of that gold flow), full match. It also reports category precision, the share of a predicted flow's categories that its gold flow has. Predicting more flows cannot raise a precision stage. The data step of the trace counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15). The logic is in `flow-funnel.ts`.

## Root-cause loop (data items)

`benchmark:scorecard:mismatches` also writes `history/mismatches/<run record name>.data-items.json`, schema `data-item-mismatches/1` (`data-item-mismatches.ts`). A scanner data item is one concept per packet (`data_item:pd:EmailAddress`) with every code line where the concept was seen; the scorer cuts it into one slice per line and pairs a gold record with a slice of the same concept in the same file on overlapping lines (any line of the file when the record lists several locations). The finding counts as matched for precision when any slice is paired. The file uses the scorer's assignment, so misses = gold - matched and false positives = in-scope predictions - matched, as in the scorecard.

- A miss lists the gold record and, under `near`, the scanner lines at its location (`concept_differs`) or the scanner lines of the same concept elsewhere in the file (`same_concept_elsewhere_in_file`).
- A false positive is a concept the scanner reports in the packet's data-items scope with no paired gold. It lists the finding's in-scope lines (`in_scope_evidence`, first 12, and `in_scope_total`) and every label record at those lines, rejected and unresolved ones included (`negative_gold_at_location` when a rejected record is there).
- Classify each entry like the component file: `root_cause`, `action`, `note` (what the code shows, by file and line), optional `fix` (one tag per kind of scanner change) and `basis`. Set `wrong_category` to `label` or `scanner` when the data is there but one side names the wrong concept (an IP address read as `pd:PhysicalAddress`, a username labelled `pd:UID`). A false positive is a `label_missing` only when an in-scope line holds data of that concept; read every in-scope line, not the first.
- Accepted data-item gold uses the concepts of the closed concept map of the slice-2 adjudication (KDATAP-6b1c67), which are the scanner's concepts, and the concepts the data-item conventions above accept (`pd:UID`, the address parts, `pd:Name`, `dpx:TaxIdentificationNumber`). Label pass 4 (development set) and label pass 7 (main set) settled the records of other concepts (`pd:SecretText`, `dpx:AccessToken`, `pd:IPAddress`). A scanner concept that is broader or narrower than such a record (`pd:PhysicalAddress` against `pd:PostalCode`) is a `naming_mismatch`; it waits for the owner.

Applied in data-items label pass 1 (2026-12-14, run `20261214T183134Z-scorecard-benchmark-476c59ca`; the owner can reverse any of these):

- **A sign-in name is `pd:Username`, not `pd:UID`.** `pd:UID` is the internal key of a record (an id or uuid). A field the person types to sign in, or that the code calls the username or login, is `pd:Username`: drupal `name` and `getAccountName`, redmine `login`, wordpress `user_login`, gitea `new_username` were moved from unresolved `pd:UID` to accepted `pd:Username`. A login name from an external authenticator that the code calls an identifier (gitea `LoginName`) stays unresolved.
- **A plaintext password is `pd:Password`** (the slice-2 rule, applied where it had been missed): discourse `UserPassword#password=` was rejected under `pd:SecretText` and is now accepted. A password attribute declared by Rails `has_secure_password` is anchored at that line, as redmine's `attr_accessor :password` is.
- **The labels cover what the file handles, not only what it declares.** A field the file writes or reads that a parent class declares (posthog `create_user(first_name, password)` on Django's `AbstractUser`) gets a record.
- **One data item, one record.** Accepted records with the same packet, concept and evidence lines were duplicates; the later one is rejected (`review_method: agent_review`, the kept record named in `adjudication_note`).
- Provenance of a changed or added record: `review_method` (`mismatch_adjudication` when a mismatch led to the read, `agent_review` otherwise), `adjudicated_in_run`, `reviewed_by: claude-opus-5.5`, `reviewed_at: '2026-12-14'`, `prior_reviewed_by` for an earlier reviewer, and the reason in `adjudication_note`.

## Stored-field census (`annotations/stored-fields/`)

The data-item metric counts one type per repository, so a missed column is hidden when the type is found anywhere else, and its labels were first found by searching for names. The census layer asks a different question: for a schema file, a labeller lists **every stored field** and marks it `personal` (with a type), `possible` (could hold personal data, the code cannot tell) or `not_personal`. The score says which personal fields the scanner classified at that field.

- **Labels.** One YAML file per schema file in `repos/<repo>/annotations/stored-fields/` of a packet, format `stored-field-census/1` (`stored-field-census.ts`). Each field has a state, a type (`type`, or `types` for several), file and line, the review provenance of the other layers, and these independent values:
  - `settled_by`: what settled the label (`reference`, `validator_or_type`, `write_site`, `comment`, `name`, `nothing`). Required on personal and possible fields.
  - `name_says_type`: whether the field's own name says the type. Required on personal fields. The labeller records it; the scorer does not compute it, because no list of names in the taxonomy can say honestly that `user_id` says `pd:UID` and `handler` does not, and a list taken from the scanner's rules would make the class a copy of the scanner.
  - `shape`: `plain` (default), `free_text_or_json` or `stored_outside_database`.
  - marks: `mixed` (personal, a person in some rows and a system in others), `person_attribute` (not personal, a setting of a person's row), `in_comment` (declared only in a comment), `exposed` (the scanner result was known before the label was written).
  - `also`: other names and lines of the same stored field (the relation property of a column).
    A census is `complete` (every non-blank line of the file is a labelled field or in a `non_field` range with a reason) or `partial` (only the listed entities are accounted for, with `partial_reason`). The guide, [stored-fields/labelling-guide.md](stored-fields/labelling-guide.md), stands on its own: it is the only document of the repository a labeller gets, with the bare source tree and a copy of the taxonomy. It names no other file of this repository.
- **Validator.** `--check-only` parses every census and checks it against the pinned clone. `--census <file or folder> --source <dir>` checks one census, or every `.yaml` file of a folder, against a source directory with no packet, manifest or clone (the source needs no `.git` folder). It fails on a missing required value, an unknown key, a duplicate id or field, an unknown type, a name that is not on its line, a line past the end, a field inside a `non_field` range, and any line the census must account for and does not. That last check is how a missed field shows: the lines of a complete census are all accounted for, so a field nobody listed leaves a line nobody accounts for. Messages give line numbers and the labeller's own names, never file text. The check cannot find a field on a line the census puts in `non_field`, and a partial census cannot show what it leaves out.
- **Score.** `run-stored-field-report` scans the clone with the personal-data matching that feeds the data-items layer and attributes its hits to fields (below). It reports:
  - **Recall of personal fields**, over all fields and per group, each with and without labels marked `exposed`: by `settled_by`, by `name_says_type` (true or false), by `shape`, and for mixed fields, fields with several types and fields declared in a comment. A field is found when a hit that names it gives every labelled type (or a related type: one is an ancestor of the other in the taxonomy, `pd:Name` and `dpx:FirstName`). Reported apart and not in recall: **partly found** (a field with several types, some given), **wrong type** (hits name the field with unrelated types), **found only elsewhere on the lines** (below), and `recall_including_elsewhere`, which shows what those would add. Recall over complete censuses only is a separate number.
  - **Precision on fields marked not personal**: the share not named by any scanner hit (`not_personal_precision`), with and without `exposed`, with the fields marked `person_attribute` and the fields with only hits elsewhere on their lines counted apart.
  - **Type-list precision**: of the types the scanner lists for the repository (hits in files of the manifest scope), how many a personal field of the census holds (same or related type; every type of a field with several). A type that only a `possible` field could hold is `undetermined`: it counts as not held in `type_list_precision`, and is left out of `type_list_excluding_undetermined_precision`. `type_list_precision` is a lower bound when the censuses cover only part of the repository; `type_list_census_files_precision` is the same for the hits in census files only.
  - **Possible fields**, apart: how many there are and how many the scanner classified. They are never counted as found, and not as not personal.
  - **Files not scored**, with the reason, and never as zero recall: `sql_catalog_only` (a `.sql` file is read only for the column catalog, so it never has a hit), `outside_manifest_scope`, `not_ingested` (the scanner did not read the file). Their fields are in no rate; the report and the run record (`not_scored_fields`, `not_scored_files`) count them.
- **How the scorer decides that the scanner found a field.** The scanner's evidence is its personal-data hits, the ones the data-items layer counts (a code match, or a comment that declares a field). Each hit has a file, a line range, a concept, the word an alias match fired on (when it records one) and the stored column it was matched to (when it has one). A hit is attributed to a field when it is in the census file and its lines overlap the field's lines (`start_line` to `end_line`, or `line`, and the lines of its `also`). The hit then **names the field** when it overlaps a line that holds the field's name (the `line` of the field or of an `also`; not only a decorator or continuation line of a multi-line declaration) and (a) the column or key the hit was matched to is the field's name, or (b) the word the hit fired on is a whole word, or a run of whole words, of the field's name (`email` in `user_email`; not `display_name` for a field `name`, and not `mail` for `email`), or (c) the rule that fired, run on the hit's lines of the field's declaration, matches over the field's name (or the name of an `also`): the position of the match overlaps an occurrence of the name, in any case or with other separators (`user_email`, `userEmail`). A match on a neighbour's name, on a type or a validator, or in a comment beside the field does not overlap, so the hit stays elsewhere. A rule that fires only in a declaration shape (the bare word out of its line would not fire) is credited this way. Scores before this change took (c) from the bare name taken out of its line, so they are **not comparable** with scores after it: a field whose rule needs the declaration was scored as elsewhere. The baseline run recorded with this change is the first on the new basis. Otherwise the hit is **elsewhere on the field's lines**: a help text, a comment option, a validator, a type alias, or a part of a multi-line declaration that does not hold the name. Only a hit that names the field counts as found, in the headline and in every group. A hit elsewhere is reported apart. If a hit overlaps several labelled fields, it is attributed only to the fields it names; with none, it is counted in `ambiguousHits` and no field gets it. Limits:
  - The scorer cannot see which word of the line fired a hit that records no word (a pattern match). For those it uses (a) and (c); a role-named column whose only evidence is a word on its line is therefore never found, and a column whose name the rule happens to fire on is found even if the hit was caused by the help text beside it (when that hit overlaps the line with the name).
  - A hit on the decorator line of a declaration that continues on the next line is not credited, even when its word is the field's name. This under-counts a scanner that anchors its hit on the first line.
  - Two fields on one line with no names from the scanner are not told apart.
  - A hit on a line that no field covers is not attributed (`hitsOutsideFields`).
  - A scanner type that is broader or narrower than the label without being an ancestor or descendant in the taxonomy is a wrong type.
  - The scanner has no candidate state yet, so `free_text_or_json` recall counts a classification like the other groups.
- **The labeller's `name_says_type` beside the scanner's rule.** For each scored personal field the report also records whether the scanner's own rule for a labelled type fires on the field's name (`rule_fires_on_name`), and counts the agreement with `name_says_type`: both yes, both no, labeller yes and rule no, labeller no and rule yes. A high disagreement says that the labeller's value or the rule is off, and is a reason to read those fields. The run record has `name_says_type_rule_accuracy` and the two off-diagonal counts.
- **Comparing two passes.** `pnpm run benchmark:stored-fields:compare -- --a <census file or folder> --b <census file or folder> [--out-dir <dir>] [--seed <text>] [--audit <n>]` pairs the fields of two passes over the same files by file, entity and name (a name under `also` pairs with the field that holds it) and prints agreement per attribute: that the field is listed by both, state, types (the same set; a related type counts when both are personal; the exact-set rate is shown too), `mixed`, `settled_by`, `name_says_type` and `shape`, each with its own denominator. A field is agreed when state, types, `mixed` and `name_says_type` agree. A difference in `settled_by` or `shape` alone is not a dispute. It lists the fields in dispute and the fields one pass lists and the other put in a `non_field` range or does not list. With `--out-dir` it writes `adjudication.yaml` (each field in dispute with two labels A and B in random order, with their reasons, and a seeded sample of agreed fields to audit; no model name, date, id or provenance, and nothing that says which pass wrote which), `adjudication-key.yaml` (which pass wrote A, and the agreed fields; not for the adjudicator) and `comparison.md`. It reads the censuses only, and never scanner output. It does not write `accepted` labels or join chunk censuses.
- **Placeholder census.** A partial census with `entities: []`, no `non_field` and no fields marks a file that is known to hold stored fields and is not labelled yet; `partial_reason` says why. It adds no field and no rate. It stops the census from claiming completeness for that file, and a file outside the manifest scope shows up as not scored.
- **Joining chunks.** `pnpm run benchmark:stored-fields:join -- --chunks <file or folder> [--chunks ...] --out-dir <dir> [--source <source tree>]` groups the partial censuses of chunks by `file_path` and writes one complete census per file. It fails, and writes nothing for that file, on overlapping chunks (entities, `non_field` ranges, or fields sharing a line), on a duplicate field id, on chunks of different files, and, with `--source`, on a gap (a non-blank line that no chunk accounts for). Messages hold line numbers and names only.
- **Accepted census.** `pnpm run benchmark:stored-fields:accept -- --a <pass 1> --b <pass 2> --key <adjudication-key.yaml> --decisions <decisions.yaml> --out-dir <dir> [--source <source tree>]` writes the accepted census from the agreed fields and the adjudicator's decisions. Agreed fields get `review_state: accepted` and `provenance` with `review_method: two_pass_agreement`, both model names in `reviewed_by`, `adjudicated_in_run` and `reviewed_at`. A field with a decision gets `review_method: two_pass_adjudication`, the adjudicator's model and its `adjudication_note`. A field the adjudicator leaves open stays `proposed` with the question in `rationale` and `outcome: open`; `--accepted-only` leaves it out. Every disputed field and every field only one pass lists needs a decision (`A`, `B`, `custom`, `not_a_field`, `add`, `open`); a field the passes agree on can be changed with a decision with no `choose` (the adjudicator picks `settled_by` or `shape`, or an audit corrected it). The decisions file format is in `stored-field-accept.ts`. Nothing is written when a problem is found.
- **The development set.** The pilot's accepted censuses are in `heldout/components/repos/<repo>/annotations/stored-fields/` (`eshop`, `jhipster-sample-app`), next to the component and data-item labels of the same repositories. Files that still need two passes are placeholder censuses. The scanner has not been run on them.
- **Commands.** `pnpm run benchmark:stored-fields`, `benchmark:stored-fields:mismatches` and `benchmark:stored-fields:check` (the validator). All take `--root <dir>`, `--accepted-only`, `--write-report` and `--no-history` after `--`. The first full run writes a run record (`eval: stored-fields`) and, with `--mismatches`, a mismatch file (`stored-field-mismatches/1`) with every missed personal field (cause: no scanner type, elsewhere only, unrelated type, partly found), every not-personal field the scanner classified, every possible field it classified, the files not scored and the listed types no personal field holds, each miss with empty `root_cause`, `note` and `action` fields.
- **A root outside this repository.** `--root <dir>` takes any benchmark root, with the same layout (`repos/<repo>/manifest.yaml`, `annotations/stored-fields/`, clones in `<root>/.cache/repos/`). A root outside this repository is recorded as set `private`, and its run records, mismatch files and `--write-report` output are written under that root (`<root>/history/`, `<root>/reports/`), never into this repository. Nothing about its repositories is printed except to the terminal that runs it.
- **Root-cause loop (stored fields).** As for the other layers: read the code at each missed field and fill `root_cause` (`scanner_miss`, `label_wrong`, `label_missing`, `naming_mismatch`, `scope_mismatch`, `uncertain`), `action` and `note`. A scanner round fixes mechanisms, not single fields. A label pass changes labels only where the code proves them wrong, and keeps the `exposed` mark of a label that was read after its scanner result was seen. A field a scanner round was written for is `exposed` in every later census pass.

### Stored-field conventions (lead rulings, 2026-12-22; the owner can reverse them)

Labels follow these in every census. They are written into the labelling guide.

1. **Personal means that the field itself holds data that identifies or describes a person:** identifiers, contact details, names, a person's credentials, location, birth date, free text about a person and the like. Ordinary settings and flags on a table of people (locale, theme, role, `is_active`, counters, timestamps) are not personal although the row is about a person; they are `not_personal` with `person_attribute: true`.
2. **The primary key of a table of people is `pd:UID`, and so is a reference to it.** The primary key of any other table, and a reference to it, is not personal.
3. **A field that holds a person or a system by row is personal**, with the type the person case has, and `mixed: true`. Mixed fields are reported apart. When no write site shows a person it is `possible`.
4. **A field with several known types is personal and lists all of them** (`types`). Finding some of them is "partly found", reported apart.
5. **An access or refresh token that belongs to a person is personal, `dpx:AccessToken`.** A secret of the application (a signing key, a client secret, a database password) is not personal.
6. **An IP address of a person is personal, `pd:IPAddress`.**
7. **A column and its relation property are one field.** The column is the field; the property is tied to it with `also`.
8. **A field known only from an annotation comment (Rails annotate, PHPDoc) is a field** when that comment is the only schema of the model in the repository (it extends data-item convention 1a). It is marked `in_comment: true`.
9. **Evidence is two independent values**, `settled_by` and `name_says_type`, not one class chosen by priority, so that a foreign key called `user_id` (found by its name) and one called `handler` (missed) are not blended in one recall.
10. **A person's session, reset, invitation or email-confirmation token is personal.** A session token is `dpx:SessionToken`; each of the others is `dpx:AccessToken` (as for an access token, 5). A hash of any token is not personal.
11. **A hashed, salted or shortened IP address or email address is `possible`**, with `possible_types` naming the type and the rationale saying which change the code makes. It is neither counted as found nor as a false alarm.
12. **A key or field in a shared base class is labelled once**, in the file of the base class. When any stored entity that inherits it is a table of people, it is `personal` with that type and `mixed: true`, and the rationale names the entities. For a base class in a library, the fields are labelled in the file of the repository that declares the columns (a migration or a model snapshot), and that file is in the chunk.
13. **Join columns, mapping-declared columns and owned value objects.** A join table or a column that a mapping file declares is a stored field: one field per column, on the line that writes the column name (the property name when none is written), with the property in `also`. The fields of an owned value object are labelled once, where they are declared; the owner's property goes in `non_field` as `no_stored_column`. For a mapping layer that can declare columns outside the model class (Entity Framework configuration files and model snapshots, a Hibernate mapping file), the mechanical cut must put those files in the chunk.
14. **Money and purchases tied to a person.** A field of one event (the amount, quantity, product, price or date of an order, payment or transaction) is `not_personal`, with `person_attribute: true` when the row holds the person's key. A field that states the standing of a person (an account balance, a salary, a credit limit, a score) is `personal` with the financial type. This is a convention of the benchmark, not a fact of the code.
15. **Types the taxonomy lacks.** `pd:Country` (parent `pd:Location`) and `pd:Picture` (parent `pd:Identifying`) are DPV-PD 2.3 terms but are not in the taxonomy yet (adding a concept changes the pinned digest of the taxonomy file, which the published-baseline check reads, so it is a decision for the owner of that pin). Until they are, a country is `pd:Location` and a picture of a person is `pd:Identifying`, and the rationale starts with "Type gap: " and the term, so the labels can be converted later by a search for that prefix. A payment token of a person is `pd:PaymentCard`, which is in the taxonomy. A sibling type is never used (`pd:PhysicalAddress` for a country).
16. **Fields kept outside a database.** A class is a stored entity when the code writes it whole into a store: a cache value, a document, a file, an event log. Its fields have `shape: stored_outside_database`, also in a key-value store. Requests, responses and events that are only sent are not in the census.
17. **A secret that a user supplies so that the system can call the user's endpoint (a webhook secret) is `not_personal`**: it authenticates an endpoint, not a person, like a secret of the application, even when a user typed it. The URL the user supplies is `possible` when the code does not limit it to a known endpoint. A URL that the system builds or copies from catalogue data is `not_personal`. This is a convention of the benchmark.
18. **`settled_by: write_site` only when the write shows more than the name does**: the id of the signed-in user, a generated token, a hash call, a constant. A copy from a request, form or DTO field of the same name is not a write site, a read of a field is not one, and seed data counts only in that same copy case; the value is then `name`.
19. **`possible` is for facts, not for rules.** It is for code that leaves open what the field holds. When the code is clear and the guide has no rule, the label follows the nearest rule and the rationale starts with "Guide gap: ". A short name of a thing (an account name, a tag, a title) is `not_personal`, also when a user types it; `possible` free text is for fields made for sentences (description, notes, comment, body) and for open JSON.
20. **A name that says the type** joins a word for a person or a person's account (user, member, customer, buyer, owner, identity, account) with a word for an identifier. `id` alone, and a role word (handler, reviewer), do not say the type.
21. **An id that follows one visitor** (an analytics session, a visit, a visitor or distinct id) is `personal`, `pd:UID`, and so is a reference to it; the table it keys counts as a table of people. The id of a sign-in session stays not personal, because the user key beside it is the person's id. This is a convention of the benchmark.
22. **Advertising click ids** (`gclid`, `fbclid`, `msclkid`) are `personal`, `pd:Tracking`, with `name_says_type: true`; the name is the platform's fixed parameter name.
23. **A record about one natural person who is not a user** (a patient, a student, a judge, a case file about one young person) makes its table a table of people: its key, references to it and its business number are `pd:UID`; a date or status of the person is personal with the nearest type ("Type gap: " when none fits). A row about something a person does or owns (an order, a ticket, a project, a contact event, a placement) is not such a table; convention 14 applies. This is a convention of the benchmark.
24. **Text.** Text written to be published or translated (source strings, translations, glossary entries, release notes, templates, public descriptions) is `not_personal`. A row whose purpose is the text of a known author (a message, a comment, a note), subject line included, is `pd:Communication`. A notes or description field on a record of something else stays `possible`. A profile text a person writes about themselves is `personal`, `pd:Identifying`.
25. **What a tracked page sends.** Paths, query strings, page titles and custom property values are `possible`, whatever the column type. Host names and referrer domains are `not_personal`.
26. **URLs.** A URL that configures a thing (a repository, an identity provider, an update source, a link target, an organisation link) is `not_personal`, whoever types it; so is a redirect target that the client application sets. A URL a user gives as their own (a callback endpoint, a homepage) is `possible`.
27. **Factors and keys of a person.** A TOTP secret is `pd:SecretText`. A one-time code or recovery code stored in plain is `dpx:AccessToken`; a hash of one is not personal. A public key, a passkey credential, its credential id and its fingerprint are `pd:Authenticating` with "Type gap: dpx:PublicKey". When the tree shows that a library module stores a digest on one model, the same module on another model gets the same label.
28. **JSON with a declared structure.** When the keys are declared in the tree with one line each (a struct, a class), the keys are labelled there and the column goes in `non_field` as `no_stored_column`. Otherwise the column is labelled, with `types`. A map with some known personal keys and other open ones is `personal` with the known types. The column and its keys are never both labelled.
29. **One table in several files** is labelled once, in the file of the class that owns the table. The other files are not census files; `accept` leaves a file out with a decision `{ file, omit_file: <reason> }`.
30. **Names that say the type, beyond keys.** `name_says_type` is `true` when the name holds the word for the labelled type: `token` for a token type, `secret`, `password`, `ip`, `email`. A link token (convention 35) is the exception: its name is `false`.
31. **User agent.** A raw user-agent string stored with a person or visitor is `personal`, `pd:DeviceBased`. Coarse parsed values (browser family, system, device class, screen size, language) are `not_personal` with `person_attribute: true`.
32. **System-made text and credentials.** Error text that the system's own code produces, and a login that the system creates for a service, are not personal. Error text received from outside is `possible`.
33. **A column the model ignores** in its own code but that a constraint line still declares is a field.
34. **A column that only method code uses** is not a field. If the file declares no line for it, the census of that file is partial.
35. **Link tokens.** A confirmation, reset, invitation, recovery, unlock or change token is labelled by what the code stores, not by its name. A digest or hash is `not_personal` (convention 10), and the rationale names the write site, or the framework module and its version. A raw value is `personal`, `dpx:AccessToken`, `settled_by` as for any code (`write_site`; there is no separate value for a framework's own storage), and `name_says_type: false`, because the same name holds a digest in one codebase and a raw value in another. With no write site in the tree, the default of the framework decides: for the common Ruby authentication library, the reset, unlock and invitation tokens are digests and the confirmation token is raw. This replaces the name rule of convention 30 for this family of names.

Type gaps still to decide with the taxonomy: `pd:Family` (a date in care), `dpx:PublicKey`, and a user-agent term (until then `pd:DeviceBased`).

## STRIDE label passes

STRIDE labels (`annotations/stride.yaml`, format in [ground-truth-schema.md](../eval/ground-truth-schema.md), "STRIDE labels") are definite cases only, so the scanner makes decisions that no label covers. A label pass labels those decisions. The STRIDE development set (`heldout/stride/`, see "STRIDE development set" below) exists, so scanner tuning on STRIDE is measured on it as well as on the main set (docs/eval-improvement-loop.md, "The development-set gate").

1. Measure on a clean tree: `pnpm run benchmark:stride:mismatches`. It writes the run record and `history/mismatches/<run>.json` (schema `stride-mismatches/1`): every missed label and every unlabelled decision, with the scanner's status and evidence and empty `root_cause`, `note` and `action` fields, and the matched labels (the audit pool). `pnpm run benchmark:stride -- --decisions` prints only the element key and category of each unlabelled decision, without its status, for blind drafting.
2. Two independent AI drafts (DATAP-918, DATAP-998). The rows are the unlabelled decisions. A decision on a key that groups several scanner flows is expanded into one row per member flow, keyed the way the label format keys a flow (`flow:<source component>-><target component>`); rows an existing label already covers are left out. Each drafter reads only the code in the manifest scope and the label format, never the scanner's statuses, rules or output and never the other draft, and gives every row `open`, `mitigated` or `no_label` (with the reason: `not_definite`, `outside_scope`, `no_in_scope_code`, `not_an_element`), with file and line.
3. Record agreement. A row where both drafts give the same status is a label with `review_state: proposed` and `review_method: two_draft_agreement`, and names both drafters in `reviewed_by`. A row where they disagree is not resolved by an agent: a label that one draft gave stays in `stride.yaml` with `review_state: needs_adjudication`, or, where the draft that gave a label is the second one, the row is only in the drafts record. The drafts and the agreement table are committed in `history/stride-drafts/<pass>/`, and the pull request lists the disagreements for a person. A person reviews those rows and every row of two or three packets, and only `accepted` rows count in headline numbers (`--accepted-only`).
4. Root-cause every mismatch from the code, as for the other layers (`root_cause` adds `identity_model` for a scorer identity that cannot pair a correct label; `action` adds `scorer_fix`). Audit a seeded random sample of 25 matched labels, with the sampler of the third-party loop.
5. Report precision with the unlabelled decisions as unknown: the share of decisions that have a counted label, the precision over those, and the bounds when every unknown decision is wrong or right. Precision over labelled decisions alone is not reported as the precision of the scanner.

Conventions of STRIDE label pass 1 (2026-12-14; questions for the owner, who can reverse any of them):

- **TLS must be visible in code.** A data flow's T and I, and a vendor's spoofing status, are `mitigated` when every in-scope request to the vendor uses a URL whose scheme the code writes as `https` (a literal or a constant), and `open` when one uses `http` to a remote host or turns certificate checks off. A URL from an env var or a setting, even with an https default, and an SDK call with no endpoint in code give no label (the convention of the first labels: `make`, and chatwoot's outbound vendor flows). A vendor tag that a page loads from a literal https URL counts; the requests the loaded script makes are the vendor's code.
- **A vendor's spoofing status reads both directions.** It is `mitigated` only when inbound requests from the vendor (webhooks) are authenticated too (an HMAC or Meta signature, a secret token in the path), and `open` when an inbound webhook accepts any caller or a connection to the vendor skips certificate verification.
- **Denial of service on a flow needs an explicit timeout** on the request or its client. A missing timeout gives no label, because library defaults differ.
- **A control that is on by default but an env var can switch off** (chatwoot's Rack::Attack, `ENABLE_RACK_ATTACK`) is `mitigated`, with the switch cited.

## Components development set

`heldout/components/` holds further packets with component labels only, scored with `benchmark:scorecard:components-dev`. It is a development set, not a sealed test set. See [`heldout/components/README.md`](heldout/components/README.md).

## Data-flows development set

`heldout/data-flows/` holds packets with data-flow labels only, scored with `benchmark:scorecard:data-flows-dev` (run record set `data-flows-dev`). The labels come from two independent drafts read from the code (the DATAP-918 method); only rows where both drafts agree are labels, and the rest wait for a person in `heldout/data-flows/disagreements.yaml`. `benchmark:scorecard:data-flows-dev:mismatches` writes a flow mismatch file (`flow-mismatches/1`). See [`heldout/data-flows/README.md`](heldout/data-flows/README.md).

## Boundaries development set

`heldout/boundaries/` holds boundary labels (`boundaries.yaml`) for the seven packets of the data-flows development set, made with the same two-draft method, and reported with `benchmark:boundaries-dev` (run record set `boundaries-dev`). `benchmark:boundaries-dev:mismatches` writes a `boundary-mismatches/1` file. Open disagreements are in `heldout/boundaries/disagreements.yaml`. See [`heldout/boundaries/README.md`](heldout/boundaries/README.md).

## STRIDE development set

`heldout/stride/` holds STRIDE labels (`stride.yaml`) for the seven packets of the data-flows development set and for OWASP NodeGoat (a known-answer example app, like `stride-packets/juice-shop`), made with the same two-draft method and reported with `benchmark:stride-dev` (run record set `stride-dev`). `benchmark:stride-dev:mismatches` writes a `stride-mismatches/1` file. Open disagreements are in `heldout/stride/disagreements.yaml`. See [`heldout/stride/README.md`](heldout/stride/README.md).

## LINDDUN labels (`linddun.yaml`, DATAP-1070)

`annotations/linddun.yaml` (format `linddun-labels/1`, `tests/benchmark/linddun-labels.ts`) holds LINDDUN applicability labels for the packets that have STRIDE labels: the main-set packets chatwoot, directus, marketmenow and scanner-fixtures in `repos/`, `stride-packets/juice-shop`, and the development set in `heldout/linddun/` (the eight STRIDE development packets). The scanner's LINDDUN pass (`src/threats/linddun.ts`, DATAP-575) says which LINDDUN categories apply to a diagram element; every threat status is `unknown`. So a label says whether one category of one element applies, not whether a threat is open or mitigated.

```yaml
version: linddun-labels/1
scope_note: How the labels were made and what is left out.
scope_files: [app/services/twilio/send_on_twilio_service.rb, ...] # the files read in full; evidence cites only these
labels:
  - id: chatwoot-twilio-send-dd
    subject_key: flow:asset:service->third_party:twilio # component key, flow key or `diagram`
    element_kind: data_flow # external_entity | process | data_store | data_flow | diagram
    element: SMS reply sent through Twilio
    category: Dd # L | I | Nr | D | Dd | U | Nc (ontology LinddunCategory codes)
    expected: applies # applies | not_applicable
    data_categories: [pd:TelephoneNumber, pd:Communication] # the personal data the label relies on
    evidence:
      - {
          file_path: app/services/twilio/send_on_twilio_service.rb,
          line: 42,
          note: messages.create,
        }
    rationale: What the code shows.
    uncertain: false # true when either draft was unsure
    review_state: accepted # only proposed and accepted count; needs_adjudication is held back
    proposed_by: "two-draft agreement: A claude-opus-5.5, B claude-sonnet-5.5"
    proposed_at: "2026-12-14"
    provenance:
      review_method: two_draft_agreement # or audit_sample, mismatch_adjudication
      adjudicated_in_run: 20261214T...-linddun-benchmark-<sha>.json # the run record the label was checked in; null = labelled before any run
      reviewed_by: claude-opus-5.5 # a model name; never a person who did not read the label
      reviewed_at: "2026-12-14"
      draft_ids: [<draft A row id>, <draft B row id>]
      audit_seed: 20261214 # labels checked by the seeded audit
```

**Keys.** A component is keyed like the boundary labels (`componentScannerIdentityKey`): `asset:<subtype>`, `actor:<subtype>`, `third_party:<vendor>`. A flow is `flow:<source key>-><target key>` with those keys at each end, so a third-party end names the vendor (`boundaryFlowKey`, not the data-flows key). The whole diagram is `diagram`. All code paths with the same key are one element: a category applies to the key when it applies to one of them in scope.

**Categories per element kind** follow the owner answers on #241: `L` on flows into a data store or third party, on data stores and on third parties; `I`, `D` and `Dd` on flows; `Nr` on processes and data stores; `U` on actors and third parties; `Nc` once per packet on `diagram`. The parser rejects a category on another element kind. Personal data at rest (I or Dd on a data store) is not labelled until the owner decides that later pass. The definition of each category that the labellers applied is in [`linddun/brief.md`](linddun/brief.md); in short, `I` is a direct identifier (or a device signal with other personal data) on the flow, `L` is a join key that reaches two or more data stores or third parties, `D` is a device or network signal sent to a third party, `Dd` is personal data sent to a third party or across a trust boundary, `U` is an actor or vendor whose personal data the code processes, `Nr` is an element that keeps a record tying a person to an action, and `Nc` is any personal data at all.

**Scoring** (`benchmark:linddun`, `tests/benchmark/linddun-report.ts`). The report scans each packet, runs `linddunPass` over the scan's components and flows with the inferred boundary graph, and keys every element as above. The scanner _applies_ a category to a key when any element with that key has a threat of that category: evidenced (`linddunCategories`) or with an interview question (`U`, `Nr`, `Nc`). Per label:

| Label            | Scanner applies           | Outcome                            |
| ---------------- | ------------------------- | ---------------------------------- |
| `applies`        | yes                       | `hit`                              |
| `applies`        | no element with the key   | `element_missing`                  |
| `applies`        | element, no such category | `category_not_applied`             |
| `not_applicable` | yes                       | `wrong_applied` (a false positive) |
| `not_applicable` | no                        | `correct_abstain`                  |

Recall is hits over `applies` labels. Precision is hits over hits plus wrongly applied labels: of the labelled pairs the scanner applies, the share that should apply. The negative pass rate is the share of `not_applicable` labels the scanner leaves out. All three are reported overall and per category. The labels are definite cases only, so a scanner category on a pair without a label is an **unlabelled decision**: counted and listed (unknown), never scored.

```bash
npx -y pnpm@9.15.9 run benchmark:linddun -- --check-only      # every scope file, cited file and line exists in the clone
npx -y pnpm@9.15.9 run benchmark:linddun                      # main set; writes a run record (eval linddun, set benchmark)
npx -y pnpm@9.15.9 run benchmark:linddun:mismatches           # also writes a linddun-mismatches/1 file
npx -y pnpm@9.15.9 run benchmark:materialize:linddun-dev      # clones the development set into heldout/linddun/.cache/
npx -y pnpm@9.15.9 run benchmark:linddun-dev:mismatches       # development set (set linddun-dev)
```

`--elements <packet>` prints the scanner's element keys and kinds without categories. The CI `Benchmark PR numbers` workflow runs `benchmark:linddun:mismatches` and `benchmark:linddun-dev:mismatches` at the head and the merge-base, like the STRIDE scripts. How the labels were made (two drafts, merge, audit) is in [`linddun/README.md`](linddun/README.md).

## Four-layer scorecard vector (opt-in)

`benchmark:scorecard` emits the headline evaluation vector: `occurrences`, `data-items`, `components`, and `data-flows`. Raw hits are included only as a diagnostic sidecar and never participate in headline gates. Corpus and fixture `data-actions` remain diagnostic-only — scored by `benchmark:run` / `eval:data-actions`, excluded from `scorecard-vector/3` headlines, and not part of the `diagnostic.raw-hits` sidecar.

```bash
pnpm run benchmark:materialize vgs-django
pnpm run benchmark:scorecard vgs-django

# write JSON + Markdown under tests/benchmark/reports/
pnpm run benchmark:scorecard -- --write-report tests/benchmark/reports/scorecard-vector.json
```

### Contract (`scorecard-vector/3`)

| Field                   | Meaning                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layers`                | One entry per headline layer with per-layer `scores`, structured `computability` (per-metric state + scope counts), `gate`, and `accounting`                                                  |
| `accounting`            | Per-layer population counts, coverage (entity-weighted + distinct-file), eligibility by reason, migration-incomplete blockers, gate exceptions, and diagnostic slices (capability + language) |
| `computability.metrics` | Per-metric `{ state, value, numerator, denominator }` for recall, ancestor-category recall, precision, and negative pass rate                                                                 |
| `computability.scope`   | `reviewedScopeFileCount` and `processedScopeFileCount` retained even when rates are null                                                                                                      |
| `diagnostic.raw-hits`   | Diagnostic-only raw pattern-hit metrics                                                                                                                                                       |
| `packets`               | Per-repository rows with the same per-layer fields used to build corpus totals                                                                                                                |

**Metric states:** `no_reviewed_scope`, `reviewed_scope_unprocessed`, `processed_scope_zero_predictions`, `migration_incomplete_or_not_ready`, `unscorable_provenance`, `computable`. An empty processed prediction denominator is not the same as absent scope.

**Aggregation:** corpus metrics within each layer sum denominators and scope counts across packets, then recompute rates and per-metric states (pooled counts). The vector never publishes a cross-layer scalar, overall score, or blended average.

**Gates (rollup only):** per-layer `gate.status` — `scorable`, `pending`, `skip`, or `provisional`. Per-metric computability is authoritative; a computable recall is not hidden when precision is `no_reviewed_scope`. Numeric recall/precision floors belong to the baseline-readiness epic.

| Layer                                     | Typical gate                                                                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `occurrences`, `data-items`, `components` | `scorable` when eval cases exist and the run is accepted-only                                                                   |
| `data-flows`                              | `pending` — canonical compat marks legacy flow gold `needs_adjudication`, so recall is honestly `null` until adjudication lands |
| any layer, provisional run                | `provisional`                                                                                                                   |
| layer with no eval cases                  | `skip`                                                                                                                          |

`pnpm run benchmark:scorecard` compiles with `tsc` then executes `dist/tests/benchmark/run-four-layer-scorecard.js`.

**This script is not part of `pnpm test`.** Unit tests mock scans and use temporary fixtures — no network or git clones in CI.

## Baseline artifact (schema)

The immutable corpus baseline is defined under `tests/benchmark/baseline/` as versioned JSON (`baseline-artifact/1`) with a deterministic Markdown renderer. JSON is the source artifact; Markdown is generated from it.

| Piece                 | Location                                                      |
| --------------------- | ------------------------------------------------------------- |
| Types + Zod schema    | `tests/benchmark/baseline/types.ts`                           |
| Fingerprint collector | `tests/benchmark/baseline/fingerprint.ts`                     |
| Artifact builder      | `tests/benchmark/baseline/build-baseline-artifact.ts`         |
| Markdown renderer     | `tests/benchmark/baseline/render-markdown.ts`                 |
| Fixture round-trip    | `tests/fixtures/baseline/minimal-baseline-artifact.{json,md}` |

The artifact embeds a `scorecard-vector/3` payload verbatim (no second scorer, no cross-layer scalar), a fingerprint block (scanner commit, corpus/gold digest, contract and taxonomy digests, materialization status per packet, deterministic config with `enableAiInference: false`), gold-population and migration-incomplete accounting, capability coverage as diagnostic-only metadata, and a readiness stub (`not_evaluated`). Series 1 uses `predecessor: null`.

## CI validation policy

Two lanes keep pull requests fast while still exercising the full pinned corpus offline.

| Lane        | Trigger                                                                                           | Clones upstream packets? | Commands                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------- |
| PR smoke    | every pull request (`.github/workflows/ci.yml`)                                                   | **No**                   | `pnpm run ci:smoke`                                                         |
| Full corpus | weekly schedule, manual dispatch, optional release hook (`.github/workflows/baseline-corpus.yml`) | **Yes** (all 31)         | `benchmark:materialize -- --all` then `benchmark:validate-materializations` |

**PR smoke** runs an allowlisted Jest subset only:

- `tests/eval/contract/contract.spec.ts` — synthetic evaluator contract fixtures
- `tests/unit/benchmark/baseline-artifact.spec.ts` — `baseline-artifact/1` schema + JSON↔MD round-trip
- `tests/unit/benchmark/scorecard-vector.spec.ts` and `run-four-layer-scorecard.spec.ts` — `scorecard-vector/3`
- `tests/unit/eval/canonical-computability.spec.ts` — per-metric computability states
- `tests/unit/benchmark/ci-smoke-digests.spec.ts` — pinned corpus/component-taxonomy/personal-data-taxonomy/adapter digests under `tests/fixtures/baseline/pins/`
- `tests/unit/docs/evaluation-docs-contract.spec.ts` — evaluation prose aligned with layer constants and contract versions

Corpus YAML for all 31 packets is still validated offline via `tests/unit/benchmark/corpus-gold.spec.ts` inside the regular `pnpm test` job. Lockfile drift is enforced by `pnpm install --frozen-lockfile` in CI (no separate lock digest pin).

**Full corpus** materializes every pinned packet, then requires `validationStatus: valid` and matching `validatedHeadSha` for each packet. Partial manual dispatches may skip validation when `repo_keys` is set.

Published baselines (future series 1) use:

```bash
pnpm run benchmark:validate-baseline -- <path/to/baseline.json> \
  --require-valid-materializations --verify-digests --verify-markdown
```

Freezing series 1 and readiness numeric floors remain separate issues (`KDATAP-3b935c`, `KDATAP-b87baf`).

## Detection coverage census (opt-in)

Before forecasting what structured component identity buys, measure per-packet detection coverage: files ingested, components emitted, data flows emitted, and accepted component gold matched under three identity schemes (`type:name`, `type:subType`, hybrid). No spans, no scoring.

```bash
pnpm run benchmark:materialize -- --all
pnpm run benchmark:census -- --write-report
```

Reports land in `tests/benchmark/reports/detection-coverage-census.{json,md}`. Materialized clones stay in `tests/benchmark/.cache/` (gitignored — never commit them).

If materialization cannot finish (network/disk), land the runner and unit tests, list failed packets, and escalate — do not invent census numbers.

**This script is not part of `pnpm test`.** CI validates the runner via mocked unit tests only.

## Stored-field list (coverage)

The scan result lists every stored field and a coverage total (`storedFields`, `storedFieldCoverage`; [docs/stored-fields.md](../../docs/stored-fields.md)).
The stored-field report (`pnpm run benchmark:stored-fields`) also checks the list against the censuses: the share of labelled fields that the list
has (`listed_share` in the run record), the listed fields of census files that no label knows, the labelled fields the list lacks, and for the personal
fields that the list has, whether the list classifies them as the scorer finds them. A table gives each packet's coverage line (fields, classified,
stores with no classified field, not understood). The list measures what the scanner read, not what it found, and the coverage line is not scored.

## Adding a repository

1. Create `repos/<key>/manifest.yaml` per [ground-truth-schema.md](../eval/ground-truth-schema.md).
2. Add layer annotation files under `annotations/`.
3. Extend `tests/unit/benchmark/manifest.spec.ts`.
4. Materialize locally to verify evidence pointers against the pinned commit.
