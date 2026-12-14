# Data-flows and occurrences root cause, scorecard at b7bc7e1c

Analysis only. No scanner, rule, label or scorer change, no commit, no PR. Worktree: `scanner-worktrees/flows-analysis` (detached at origin/develop `b7bc7e1c`, "Components round 1: one API component per controller").

Scorecard re-run at this commit with `benchmark:scorecard:mismatches` (same numbers as the task): data-flows recall 11/200 (5.5%), precision 11/900 (1.2%); occurrences recall 53/64 (82.8%), precision 51/3,025 (1.7%).

The mismatch file the run writes covers components only. For flows and occurrences I used a throw-away dump (`tests/benchmark/_fa-dump.ts`, `_fa-probe.ts`, untracked) that reuses the scorer's own buckets and assignment, so the counts add up to the scorecard (200 gold, 11 matched, 900 in-scope predictions, 889 unmatched). The dump, the per-item classifications and the helper scripts are in `./` (untracked). `dist-fa/` was deleted.

## 1. How a flow is scored (what the code does)

Read: `src/eval/canonical/graph/{endpoints,attribution,precision}.ts`, `src/eval/canonical/{match,assignment,identity}.ts`, `src/eval/canonical/scanner/data-flows.ts`, `src/data-flow/intra-component-lineage.ts`, `src/data-flow/postprocess.ts`. The README section on flows is stale (it still says flow recall is `null`).

A scanner flow matches a gold flow when all of these hold:

1. Same identity key: `flow:<source type>:<subtype>-><target type>:<subtype>`. It is the type and subtype of the two endpoint components, not the instance. A flow with `application` as an endpoint is read as `service`. Component renames and the one-API-per-controller change do not matter for flows. The component type and subtype do.
2. Evidence overlap: the gold file and line range overlap any location of the scanner flow.
3. Flow type equal. The only hierarchy is `database_query` inside `data_transfer`. A gold flow with no `flow_type` loads as generic `data_transfer`. A scanner `api_call` does not satisfy it.
4. Third-party endpoints: `endpointKey` must be equal, and the vendor too when gold asserts one.
5. Categories: predicted must contain every gold category (the superset rule). Gold with no categories asserts none.
6. Assignment (`assignDataFlowsOneToOne`): a gold flow that has more than one candidate scanner flow is blocked and gets no credit. A scanner flow is paired with at most one gold flow.

Precision is closed-world: every scanner flow with a location in a layer-scope file counts. A flow that matches no gold record is a false positive.

Shape of the gold: 200 accepted flows in 31 packets. 158 are `intra_component_lineage`, reviewed by the model `grok-4.6-refine` and never read by a person. 42 are `graph_edge` third-party API calls, reviewed by Ryan. 79 of 200 have no categories. Identity: 45 `auth_service->auth_service`, 45 `api->api`, 24 `database->database`, 21 `service->service`, 12 `actor:customer`, 13 other.

## 2. Data flows

### 2.1 Misses: 189, every one classified

Root cause (primary), then what has to change for the item to match:

| Root cause | Count | Mechanism |
| --- | ---: | --- |
| scanner_miss | 116 | see below |
| naming/identity mismatch | 36 | 32 Magento `webapi.xml` routes (gold `api->api`, one per route; scanner `service->api`, one merged flow per API component) and 4 more with the same pattern plus categories |
| label_wrong | 34 | see below |
| scorer_issue | 3 | one-to-one assignment: 2 cases where one scanner flow covers two gold flows (directus, discourse), 1 where a gold flow has 5 candidate flows and is blocked (keycloak) |
| label_missing, scanner_false_positive | 0 | not applicable to misses |
| uncertain | 0 | where it was unclear (route-as-flow) the item is in the owner-decision group, not here |

scanner_miss (116):

| Mechanism | Count | Packets / evidence |
| --- | ---: | --- |
| Third-party call flow found at the right place with the right endpoints, but categories not inferred or wrong (`pd:Communication` for LLM and chat payloads, `pd:EmailAddress` from kwargs; shopify gets `dpx:SessionToken` instead of email) | 29 | 25 fixture flows, 4 jarviscore |
| Third-party flow with a vendor or endpoint model problem: marketmenow x4 (gold `endpointKey` is `saas_service`, scanner uses the vendor), omni-ai x6 (Meta Graph API modelled as `facebook_graph`, or as a `third_party->third_party` intra flow), typescript fixtures x3 (scanner says source `api`, gold says `service`) | 13 | needs scanner and scorer or label |
| No flow found in the file: call, hash, query or token code not recognised (ghost 7, strapi 5, redmine 3, discourse 2 including `key_hash = hash_key(key)`, pocketbase 2, spree 2, medusa-customer 1) | 22 | JS, Ruby, PHP, Python, Go |
| A flow exists in the file, but on other lines (the scanner keeps one flow per class or function scope and picks one line; gold names another) | 21 | easy-school, vgs-django (+2 lines: scanner anchors at `pub_date`, gold at the SSN column), pocketbase, drupal, posthog, magento, spree |
| Endpoint type: flow at the location, but the component is `database`, `actor:employee` or `service`, gold says `auth_service` or `service` (WordPress core, Redmine `User`, pocketbase password field) | 16 | component resolution, tied to the components work |
| No flow rules for the language or structure: C# (nopcommerce 9, orchard-core 3), Swift (vapor), Rust (hyperswitch), Go struct (gitea) | 15 | `patterns/flow-structure.rules.yaml` has rules for any-language, JS/TS, Ruby, Python and PHP only. The probe shows the scanner does emit flows in other C# files, none in the scope files. |

label_wrong (34), after reading the code at each evidence location:

| Pattern | Count |
| --- | ---: |
| Medusa module re-export files (`export * from "@medusajs/..."`). No data moves. The scanner has a rule (`flow-structure/barrel-export`) that skips them on purpose. | 12 |
| Function signature as evidence (WordPress `function wp_hash_password(`, `wp_check_password(` and 6 more). The movement is in the body; the rationale is right, the line is wrong. These also need the scanner to resolve the component as `auth_service`. | 8 |
| ORM declaration or def line used as a flow: `has_one`, `validates`, `scope`, `class`, `def self.lookup` (discourse 7), `belongs_to` and `has_many` (spree 5) | 12 |
| Constructor `super('directus_users')` (1), evidence line is `createValidator` while the rationale says save (magento, 1) | 2 |

Which side has to change (this is the measurement versus scanner split):

| What it takes | Count | Share |
| --- | ---: | ---: |
| Measurement only (scorer, label or the route-flow decision) | 61 | 32% |
|   32 route flows (owner decision, see 4.1), 26 label_wrong that only need the label removed or moved, 3 assignment | | |
| Scanner change needed, possibly together with a scorer or label change | 128 | 68% |
|   of which 24 also need the scorer to accept `api_call` for a generic gold `data_transfer`, 6 a label or vendor fix, 8 a label evidence move, 4 the route decision plus categories | | |

Counterfactual recall from the dump (relaxations applied on the real overlapping flows):

| Scorer relaxation, added in order | Gold matched | Recall |
| --- | ---: | ---: |
| Today | 11 | 5.5% |
| Assignment fix (a gold flow with candidates is not blocked; 3 recovered) | 14 | 7.0% |
| Generic `data_transfer` gold accepts any flow subtype | 14 | 7.0% (unblocks 24) |
| Third-party endpoint compared on subtype and vendor, not `endpointKey` | 14 | 7.0% (unblocks 6) |
| An intra gold flow `X->X` also accepts a hub flow `->X` at the same lines | 49 | 24.5% |
| ... and no category requirement (shows what category inference is worth) | 87 | 43.5% |

So 35 gold flows are lost to one rule about what a flow is (hub to API versus inside the API). Another 38 are lost to categories alone. 89 have no scanner flow at the location at all, and 34 of the 189 are wrong labels. Line tolerance does not help: only 3 of the 89 have a same-identity flow within 15 lines.

Note on one cause: the Magento gold is 36 per-route flows, the scanner emits 8 merged flows that overlap all 36. With one pair per scanner flow, even a correct identity would credit at most 8 of the 36. So the route decision is about granularity (one flow per route or per component), not only the endpoint type.

### 2.2 False positives: 889

All 889 were bucketed by a mechanical rule on the evidence line. A seeded random sample of 150 (seed 20261214, over the 889 sorted by packet, file, id) was read one by one against the code (first 1 to 7 lines of the evidence). Bucket shares come from the whole population; the cause split inside a bucket comes from the sample read, so it is an estimate. The sample judgments are in `./sample_judgments.json`.

| Bucket (all 889) | Count | Sample read | Estimated cause |
| --- | ---: | --- | --- |
| Overlaps a gold flow the scanner missed (same item is counted as a miss and as a false positive: fixtures, magento webapi hub flows, wordpress, keycloak, omni-ai) | 76 | 8/8 | duplicate of a miss (scanner categories, endpoints, scorer) |
| Route declaration lines in `routes.rb` and `webapi.xml` (discourse 396, redmine 82). 300 are intra `api->api`, 178 are merged `service->api` hub flows; 352 carry no category | 478 | 84 read: 61 scanner_fp, 12 label_missing, 11 uncertain | ~347 scanner_fp, ~68 label_missing, ~63 uncertain |
| Class header lines (`class WP_REST_Terms_Controller extends ...`): hub to API structure flows with no personal data | 45 | 12/12 scanner_fp | 45 scanner_fp |
| ORM or model declaration, callback, property or import block (`after_create`, `scope`, `validates`, `protected $session;`, `DateTimeField` tagged SSN) | 85 | 15/15 scanner_fp | 85 scanner_fp (but see 4.1: the gold itself labels declarations) |
| Function header line | 12 | 5 read | ~5 label_missing, ~2 scanner_fp, ~5 duplicate of a miss (anchor) |
| Statement or body line (queries, hashing, session and token code) | 193 | 26 read: 14 label_missing, 7 scanner_fp, 5 uncertain | ~104 label_missing, ~52 scanner_fp, ~37 uncertain |

Estimate over the 889 unmatched flows:

| Root cause | Count | Share |
| --- | ---: | ---: |
| scanner_false_positive | ~531 | 60% |
| label_missing (a real flow, no gold record) | ~177 | 20% |
| uncertain (user-profile routes, session code) | ~100 | 11% |
| duplicate of a miss (not independent) | ~81 | 9% |

Mechanisms of the scanner false positives (sample reading):

- A route line becomes a flow with no personal-data evidence (`put "robots.json"`, `get "/custom"`). 254 of the 300 intra route flows have no categories.
- Categories taken from path or name tokens: `stylesheets/:name` gets `pd:Username`, `onebox` and `site` get `pd:EmailAddress`, `get "srv/status"` gets email. A merged hub flow with up to 44 locations collects the categories of all its routes.
- Hub to API structure flows (`same-section-id`, 132 in discourse, 57 redmine, 50 wordpress in the probe) exist to connect the diagram. They are scored like data flows.
- Declarations and callbacks (`after_create`, `scope :with_email`, `validates :city`, `protected $helper;`) and whole blocks (an import list, a Drupal form render array, a pocketbase `Fields.Add`) get a database or customer endpoint.
- Wrong endpoint: Discourse `user.rb` model queries come out as `third_party:saas_service->third_party:saas_service`.
- Concentration: discourse 454, wordpress 110, redmine 100, magento 56. These four are 81% of the false positives.

Precision is bounded by the label, not by the scanner. 76 gold-overlapping flows aside, 813 flows sit where the gold has no record. The scope claims whole files are exhaustive (the whole of `config/routes.rb`, 22 discourse files), but the gold has 16 flows for discourse and 200 for the corpus. Even a perfect recall of all 200 gold flows gives at most 200/900 = 22% precision at today's output.

### 2.3 What the matching rule gets wrong or leaves open

- scorer_issue, real: the one-to-one assignment blocks a gold flow that has several candidate flows (3 cases now; it grows when the scanner emits more flows). A generic `data_transfer` gold does not accept `api_call` (24 items blocked behind categories). Third-party endpoints compare `endpointKey` (the gold uses both the vendor and a placeholder such as `saas_service`).
- Not a scorer problem: the category superset rule is correct. The 12 category-only misses are real scanner gaps or label choices, for example gold `pd:UID, pd:Transaction` where the scanner reports `pd:Username`.
- Flow identity uses type and subtype, so `api->api` and `service->api` are different flows. That is a modelling choice, not a defect, but it decides 35 items.

## 3. Occurrences (3,025 predicted, 64 gold)

Numbers from the dump over the 20 packets that have occurrence gold.

- Gold is a bookmark sample. Of 8,974 occurrence records in the corpus, 64 are accepted positives (43 `pd:EmailAddress`, 12 `pd:TelephoneNumber`, 5 `pd:BirthDate`, 4 `pd:Password`). The rest do not score: 3,443 proposed positives, 5,189 proposed negatives, 278 needs_adjudication.
- Scope is wider than the gold. The scope calls whole files exhaustive (wordpress `user.php` is one file with 487 predictions, gold has 6 occurrence records in the whole packet). 2,677 of the 2,974 unmatched predictions (90%) have no label record of any kind at their location.
- Categories the gold cannot match: 1,477 of the 3,025 predictions are in categories with no accepted gold (`pd:Username` 1,059, `dpx:LastName` 142, `dpx:FirstName` 139, `dpx:FullName` 76, `pd:PhysicalAddress` 53, SSN, tax id, account number). These can never be true positives today.
- Of the 1,548 predictions in the four gold categories, only 404 sit in a file that has gold.

Seeded sample of 40 unmatched predictions (seed 20261214), read against the code:

| Cause | Count | Share |
| --- | ---: | ---: |
| label_missing (a real mention of the data: `email: email`, `strlen($password)`, `"first_name"`, parameter `lastName`) | 22 | 55% |
| scanner_false_positive | 13 | 33% |
| uncertain (route parameter `:username`, class name `ScreenedEmail`) | 5 | 12% |

Scanner false positives in the sample: 8 of 13 are `user_id` read as `pd:Username`. The rule `pii-signals/username` lists `user[_-]?id` and `login` on purpose ("a username, login or user id identifier"), but a numeric user id is `pd:UID`. The others: a service name `'user.login'`, a URL segment `verify-email`, a settings key `new_version_emails`, an error message string.

Answer to the question: the gold is incomplete (about 55% of the noise is real mentions that nobody labelled), the scanner is noisy where it reads `user_id`, `login` and `email` inside names, paths and messages (about a third), and the scope is mismatched (whole-file scope against a handful of bookmarks, and four accepted categories against twelve predicted). Precision cannot be read as a quality number: even a perfect scanner caps at 64/3,025 = 2.1%.

Recall misses, 11 of 64: 10 are comments (8 Rails schema annotation comments such as `#  email :string`, 1 Go doc comment, 1 PHP `@property` docblock). The occurrence layer drops comment-only hits on purpose (`collect-personal-data-findings.ts` filters `location: "comment"`). 1 is a wrong category: Redmine `validates_format_of :address` is read as `pd:PhysicalAddress` in the email model. Recall would be 53/54 (98%) if comment labels were removed, or 63/64 if the scanner read annotation comments.

## 4. Plan

### 4.1 Owner decisions (needed before the rounds)

1. What is one flow. Today the gold and the scanner disagree in both directions:
   - Declarations: the gold labels ORM declarations as flows (discourse `has_one`, spree `belongs_to`, posthog and vgs-django columns). The scanner emits `validates`, `after_create` and `scope` as flows but anchors elsewhere. Medusa barrel exports are in the gold, and the scanner skips them on purpose. Pick one rule: declarations are flows, or they are not.
   - Routes: one flow per route line (Magento gold, 36) or one per API component (scanner)? Is the route flow from the hub into the API (`service->api`) or inside the API (`api->api`)?
   - Flows with no categories: 79 of 200 gold flows have none. Keep them, or require a personal-data category?
2. Are the hub-to-API structure flows (`same-section-id`, class headers) part of the scored data-flow layer, or only diagram structure?
3. Precision definition. The closed-world precision against whole-file scopes cannot be improved by the scanner. Options: sampled adjudication of unmatched predictions (as the component audit does), or limit the scope to files and regions that were read line by line. Same question for occurrences.
4. Third-party endpoint identity: vendor key or subtype placeholder, one rule for gold and scanner.
5. `user_id`: `pd:UID`, not `pd:Username` (taxonomy owner).
6. Occurrence comments: schema annotation comments count or not.

### 4.2 Rounds (ranked by recall or precision gained per effort and risk)

| Round | Type | Change | Expected effect |
| --- | --- | --- | --- |
| 1 | scorer + label (no scanner change) | Assignment: do not block a gold flow that has several candidates; credit it. Generic `data_transfer` gold accepts any flow subtype. Third-party endpoints compared on subtype and vendor. Remove or relabel the 26 label_wrong items that only need a label edit (12 medusa barrels, 12 declarations, 2 others) after the owner decision; move the 8 WordPress evidence lines to the body. | Recall 11 to 14 (7.0%), then 14/174 (8.0%) with 26 wrong labels out of the denominator. Unblocks 30 items for round 3. Agents can do the label part with provenance naming the agent. |
| 2 | scorer or label + owner decision on routes | Decide route granularity. Cheapest for recall: relabel Magento to hub-to-API flows and credit one scanner flow against all gold lines it covers, or have the scanner emit one flow per route. | +8 with relabel alone (8 merged flows), up to +32 to +36 with per-route credit. Recall up to 46 to 50 of 200 (23% to 25%). |
| 3 | scanner (category inference on third-party calls) | Infer categories from the payload: chat and prompt messages as `pd:Communication`, kwargs and dict fields for email, phone, name, uid; stop mapping header tokens to the wrong category. Test on the open look-alike fixtures, not on the design-partner code. | +33 to +38 recall (38 flows are blocked by categories alone), and about 30 of the 76 duplicate false positives turn into matches. Recall to about 50 to 60 of 200 after rounds 1 to 3 with the route decision. |
| 4 | scanner (precision) | Stop scoring flows that are not data flows: route lines with no personal-data evidence, categories from path tokens, class-header and hub structure flows (or mark them as structure, owner decision 2), declaration and callback lines, import and render-array blocks, the Discourse `third_party:saas_service` model-query endpoint. Move hub flows into the rule system, not inline regexes. | False positives 889 to about 350 to 400 (-480 to -530) with no loss on the 11 matches. Precision 1.2% to about 3% on today's gold. The cap stays low until the precision definition changes (decision 3). |
| 5 | scanner (coverage and endpoints) | Generic rules, not per-packet ones, for: hash, verify and persist calls in Ruby, JS, PHP and Go (22 no-flow misses); the scope-line anchor (pick the line of the personal-data member, not the best-scoring line of the scope; 21); component type for lineage flows (`auth_service` versus `database`/`actor`, 16, depends on the components round); C#, Swift and Rust structure rules (15). Check on the held-out packets before keeping any rule: `flow-structure.rules.yaml` already has rules named after packets (`wordpress-auth-api`, `magento-customer-api`, `strapi-database-api`, `medusa-data-model`). | +40 to +60 recall on the dev set at best. Real gain on unseen repos is unknown, so judge it on the held-out set. |

Occurrences, separate small rounds: (a) scanner: `user_id` to `pd:UID`, and the name, path, message and settings-key reads (about a third of the noise); (b) owner: comment policy, which moves recall 82.8% to 98% either way; (c) labels: accept the proposed pool only after reading, and align the scope with what was read. Precision on occurrences stays at most 2.1% until (c).

Order: 1, then 2 and 3 in parallel, then 4, then 5. Do not release the scanner on these numbers: the release hold from the batch (rule system, STRIDE, boundaries, DFD3, rule provenance) is unchanged.

### 4.3 Caveats

- The 150-item sample for false positives is one reader's judgment, one pass. Bucket shares are exact; the cause split inside a bucket is an estimate (rough interval, plus or minus 8 points). The 40-item occurrence sample is smaller (plus or minus 15 points).
- The 158 intra-lineage gold labels were reviewed by a model and never read by a person. At least 34 of the 189 misses are wrong labels, so the 158 deserve a read before more scanner work is aimed at them. The Ryan-reviewed 42 third-party flows are the most reliable part of the gold, and they are 0 of 42 matched.
- Counterfactual numbers come from re-evaluating the scorer's candidates (up to 12 overlapping flows per gold flow) with the relaxed rules. They ignore side effects on precision.
- Helper files left in the worktree, all untracked: `FLOWS-ANALYSIS.md`, `./`, `tests/benchmark/_fa-dump.ts`, `tests/benchmark/_fa-probe.ts`, and the run record and component mismatch file the scorecard run wrote under `tests/benchmark/history/`.
