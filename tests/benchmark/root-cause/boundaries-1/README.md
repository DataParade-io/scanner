# Boundaries root cause 1 (DATAP-1042)

Lane F of the evaluation loop: trust boundaries. Every missed boundary label of one run, read against the code.

- Run record: `history/runs/20261214T174822Z-boundaries-benchmark-6d17f7ee.json`, clean tree. `src/` and `patterns/` are those of develop `eee1081d` (rules hash `852d8ee3`, the same as the last develop run `2789534a`). Labels hash `0ceede3e`, unchanged since 2026-12-12.
- Mismatch file: `history/mismatches/20261214T174822Z-boundaries-benchmark-6d17f7ee.json` (`boundary-mismatches/1`). Every entry has `root_cause`, `action`, `note` and `data_flows_fix`.
- All 21 mismatches were read in full, with the code at the label's evidence and at the scanner's evidence. No sampling.

## Scores

| Measure | Labels | Hits | Rate |
| --- | ---: | ---: | ---: |
| Element placement (innermost boundary kind) | 27 | 27 | 100.0% |
| Crossing decision | 23 | 2 | 8.7% accuracy |
| Crossing recall (crossing is the positive class) | 22 | 2 | 9.1% |
| Crossing precision | 2 | 2 | 100.0% |

The labels are definite cases only, not exhaustive. Precision covers the labelled flows only: a crossing the scanner reports on an unlabelled flow is not counted anywhere (see "Not visible in the score").

## Why crossing recall fell from 20/23 to 2/23

| Run | Commit | Crossing hits | Element hits |
| --- | --- | ---: | ---: |
| 2026-12-07 (reconstructed) | `2fbc1c7b` | 20/23 | 26/27 |
| 2026-12-12 | `df75feda` | 1/23 | 26/27 |
| 2026-12-14 | `f12a8cff`, `b7bc7e1c`, `2789534a`, `6d17f7ee` | 2/23 | 27/27 |

The boundary scorer (`tests/benchmark/boundary-report.ts`) keys each scanner flow with `dataFlowScannerIdentityKey`, the data-flows layer's key. Commit `61be84ff` (DATAP-1001, 2026-12-07) changed that key so that it names the kind of each end: a third party by its subtype (`third_party:ai_provider`), and the application hub as `asset:service`. The vendor moved to the endpoint assertion of the data-flows gold. The boundary labels were not changed. They name each end with the element key, `componentScannerIdentityKey` (`third_party:openai`, `asset:application`), the same key the element labels use. So 20 labels can no longer find their flow, and `element_missing` hides that the scanner emits most of them and that they cross.

The kind key cannot serve boundary labels: the three directus AI providers all become `flow:asset:api->third_party:ai_provider`, and the label parser allows one label per key. No re-keying of labels fixes this.

## Root-cause table

"Scanner flow" is the scanner's flow with element keys at both ends, from `near_flows` in the mismatch file. "Data-flows fix" says whether the miss would become a hit if the scanner emitted the labelled flow, which is the data-flows lane's work (DATAP-1040).

| Label | Expected | Scanner flow (element keys), crossing | Root cause | Data-flows fix | Action | Code read |
| --- | --- | --- | --- | --- | --- | --- |
| chatwoot-redis-flow-crosses | crosses | `asset:application -> asset:cache`, crosses | identity_model | no | scorer fix | `lib/redis/config.rb:14` REDIS_URL; redis container `docker-compose.production.yaml:51`; scanner `config/initializers/01_redis.rb:10` |
| directus-openai-flow-crosses | crosses | `asset:api -> third_party:openai`, crosses | identity_model | no | scorer fix | `api/src/ai/providers/registry.ts:57` createOpenAI |
| directus-anthropic-flow-crosses | crosses | `asset:api -> third_party:anthropic`, crosses | identity_model | no | scorer fix | `registry.ts:60` createAnthropicWithFileSupport |
| directus-gemini-flow-crosses | crosses | `asset:api -> third_party:google_ai`, crosses | identity_model | no | scorer fix | `registry.ts:63` createGoogleGenerativeAI |
| marketmenow-reddit-flow-crosses | crosses | `asset:application -> third_party:reddit`, crosses | identity_model | no | scorer fix | `src/adapters/reddit/client.py:10` base URL, used at `:47` |
| marketmenow-linkedin-flow-crosses | crosses | `asset:application -> third_party:linkedin`, crosses | identity_model | no | scorer fix | `src/adapters/linkedin/api_client.py:12`, base_url at `:26` |
| marketmenow-instagram-flow-crosses | crosses | `asset:application -> third_party:instagram`, crosses | identity_model | no | scorer fix | `src/adapters/instagram/adapter.py:14` |
| marketmenow-facebook-graph-flow-crosses | crosses | `asset:application -> third_party:facebook_graph`, crosses | identity_model | no | scorer fix | `src/adapters/instagram/token_manager.py:7`, base_url at `:26` |
| scanner-fixtures-meta-conversions-api-flow-crosses | crosses | `asset:application -> third_party:meta_conversions_api`, crosses | identity_model | no | scorer fix | `raw-http-integrations/python/ad_conversions.py:13` |
| scanner-fixtures-google-analytics-flow-crosses | crosses | `asset:application -> third_party:google_analytics`, crosses | identity_model | no | scorer fix | `measurement.py:10` |
| scanner-fixtures-make-flow-crosses | crosses | `asset:application -> third_party:make`, crosses | identity_model | no | scorer fix | `lead_webhook.py:8` |
| scanner-fixtures-shopify-flow-crosses | crosses | `asset:application -> third_party:shopify`, crosses | identity_model | no | scorer fix | `storefront_mcp.py:12` |
| scanner-fixtures-telegram-flow-crosses | crosses | `asset:application -> third_party:telegram`, crosses | identity_model | no | scorer fix | `notify_with_retries.py:16` |
| scanner-fixtures-cerebras-flow-crosses | crosses | `asset:application -> third_party:cerebras`, crosses | identity_model | no | scorer fix | `llm_router.py:8` |
| scanner-fixtures-openrouter-flow-crosses | crosses | `asset:application -> third_party:openrouter`, crosses | identity_model | no | scorer fix | `llm_router.py:13` |
| scanner-fixtures-crisp-flow-crosses | crosses | `asset:application -> third_party:crisp`, crosses | identity_model | no | scorer fix | `support_desk.py:12` |
| chatwoot-hcaptcha-flow-crosses | crosses | `asset:application -> third_party:hcaptcha`, crosses | naming_mismatch | no | scorer fix, then label re-key | `lib/chatwoot_captcha.rb:15`, a lib class called from three controllers |
| chatwoot-telegram-flow-crosses | crosses | `asset:application -> third_party:telegram`, crosses | naming_mismatch | no | scorer fix, then label re-key | `app/models/channel/telegram.rb:35`, a model method |
| chatwoot-twilio-flow-crosses | crosses | `asset:application -> third_party:twilio`, crosses | naming_mismatch | no | scorer fix, then label re-key | `app/models/channel/twilio_sms.rb:72`, a model |
| chatwoot-postgres-flow-crosses | crosses | `asset:application -> asset:database`, crosses | naming_mismatch | no | scorer fix, then label re-key | `config/database.yml:2-5`; postgres container `docker-compose.production.yaml:38` |
| directus-auth-service-flow-stays-inside | stays inside | none | scanner_miss | **yes** | data-flows fix; label evidence fix | `authentication.ts:71,99` to `auth/drivers/openid.ts:211,328,359` through `auth/auth.ts:13` |

Counts: `identity_model` 16, `naming_mismatch` 4, `scanner_miss` 1. No label was found wrong on its expected value. A data-flows fix would solve 1 miss; the other 20 flows are already emitted and already cross.

### identity_model (16)

In each case the scanner emits the labelled flow, from the cited file or a sibling file, and the flow crosses, because the vendor or the data store is in its own boundary outside the calling code's boundary. Only the scorer key differs. A boundary scorer that keys flows with the element key at both ends matches all 16, with the same crossing.

### naming_mismatch (4, chatwoot)

Behind the same scorer key, the source end also differs. The labels name the Rails app `asset:api`; the scanner attaches these calls to the application hub `asset:application`. Before components round 1 (#210) the scanner had one merged `asset:api` component, and the labels were aligned to it on 2026-12-07. Since #210, `asset:api` is one component per controller (owner decision, 2026-12-14) and the Rails app as a whole is the hub. The label `element` text of all four is "Rails app to ...", and `chatwoot-redis-flow-crosses` in the same file already names the Rails app `asset:application`. The call sites are not controllers: a lib class (`lib/chatwoot_captcha.rb`, called from `app/controllers/api/v1/accounts_controller.rb:145`, `api/v2/accounts_controller.rb:68` and `auth/resend_confirmations_controller.rb:9`), two models and the database configuration. The expected crossing is right in all four. For hCaptcha only, a data-flows change that attributes the call to the calling controllers would also match the label as it is.

### scanner_miss (1, directus)

`AuthenticationService.login` (`api/src/services/authentication.ts:71,99`) calls `getAuthProvider(...).getUserID`; the OpenID driver's `getUserID` (`api/src/auth/drivers/openid.ts:211`) builds a `UsersService` with `getUsersService` (`api/src/auth/auth.ts:13-14`) and calls `updateOne` and `createOne` (`openid.ts:328,359`); the SAML driver does the same (`saml.ts:100`). The flow exists through the driver, inside one process, so "stays inside" is right. The scanner has no `asset:auth_service -> asset:service` flow. All `asset:api`, `asset:service` and `asset:auth_service` components of directus are in the one `api` service boundary, so the flow would not cross once emitted. This is the one miss a data-flows fix solves.

## What the scores would be after each fix (diagnostic, not a run)

Computed from the same scan, keying flows with the element key at both ends:

| After | Crossing hits | Recall | Precision |
| --- | ---: | ---: | ---: |
| nothing (this run) | 2/23 | 2/22 = 9.1% | 2/2 |
| scorer keys flows by element key | 18/23 | 18/22 = 81.8% | 18/18 |
| and the four chatwoot labels re-keyed | 22/23 | 22/22 = 100% | 22/22 |
| and a data-flows fix for directus | 23/23 | 22/22 | 22/22 |

## Not visible in the score: the application hub in the browser boundary

The scanner puts the application hub of chatwoot and marketmenow in the **browser** boundary, and no label covers either hub:

- chatwoot: the hub `@chatwoot/chatwoot` comes from `package.json:101` (the `vue` dependency) with `framework: vue`. Rails is not in the server framework list that the boundary rules read (`SERVER_FRAMEWORK_HINTS`: nest, express, serverless), so the `root` section counts as a frontend section. The 197 API controllers escape to the service boundary because `api` is a frontend server subtype (`boundaries.rules.yaml`, `frontend_server_sub_types`); the hub is not. Yet the calls the scanner attaches to the hub are server calls in Ruby (`lib/chatwoot_captcha.rb:15`, `app/models/channel/telegram.rb:35`, `config/database.yml`). As a result 190 `asset:application -> asset:api` flows and 4 `asset:application -> asset:auth_service` flows cross, from the browser into the service. In the code they are one Rails process (`Procfile:2` web, the `rails` service at `docker-compose.production.yaml:10`).
- marketmenow: the hub `adapters` comes from a nested Remotion `package.json` (`src/adapters/instagram/reels/remotion/package.json:13`, `framework: react`). The calls attached to it are Python (`src/adapters/reddit/client.py:47`). The packet's scope note leaves the adapters' boundary unlabelled (a command line tool, no deployable), so this is not measurable here.

The crossings of the labelled vendor flows do not change with this (browser to third party crosses as service to third party does), but a threat model built on these boundaries shows the browser talking to PostgreSQL and Redis, and 194 internal calls as boundary crossings. It is a boundary rule problem that does not depend on flow detection.

## Label problems found (for a label pass, not changed here)

- The four chatwoot source keys above: `asset:api` to `asset:application` (owner question 2).
- directus evidence lines: `api/src/services/authentication.ts:44` is a blank line (the class is at `:39`) in `directus-auth-service` and `directus-auth-service-flow-stays-inside`; `api/src/services/users.ts:42` is inside the constructor (the class is at `:40`) in `directus-users-service` and `directus-auth-service-flow-stays-inside`.
- `chatwoot-rails-service` cites `Procfile:3` as the web process; line 3 is the Sidekiq worker, the web process is line 2.
- `directus-auth-service-flow-stays-inside` rationale says the two classes "call each other directly"; neither imports the other, the call goes through the auth driver.
- No label measures the hub's boundary or a hub-to-controller flow, so a fix of the hub placement cannot be measured. Both are definite from the chatwoot code (one Rails process).

## Questions for a person

1. Should the boundary scorer match flow labels on the element key at both ends (vendor names, `asset:application`), as the labels were written and as the element labels are matched, instead of the data-flows kind key? `61be84ff` changed the shared key for the data-flows layer; the boundary report followed without a note.
2. In chatwoot, is "the Rails app" the application hub (`asset:application`) now that `asset:api` is one component per controller? If yes, the four flow labels are re-keyed and the hub gets an element label (service).
3. Is the application hub of a repository that has a server app and a bundled frontend (Rails with Vue) a service, as the code that it carries suggests?

## Next round (ranked)

Owner decision (2026-12-14): this lane stays with root-cause analysis and label fixes that the code proves. Boundary scanner tuning waits for a boundaries development set (DATAP-1045) and for the owner decisions of the flows lane.

1. **Boundary scorer: flow identity by element key** (evaluation code, `tests/benchmark/boundary-report.ts`), waiting for question 1. Fixes the 16 identity misses: 2/22 to 18/22 recall, precision unchanged. Not a scanner change and not a label change. Done and tested on branch `cursor/boundaries-scorer-identity-22f9` (run `20261214T175645Z-boundaries-benchmark-1e3f4a26`: 18/23, recall 18/22, precision 18/18), no pull request.
2. **Boundaries label pass 1**: fix the directus and chatwoot evidence lines and the directus rationale (proved by the code); re-key the four chatwoot sources and add a chatwoot hub element label and negative hub-to-controller flow labels only if the owner answers questions 2 and 3 yes; audit 25 matched labels with a recorded seed. The seed-20261214 sample of the scorer-fixed run was read: 25 of 25 right on the expected value, two with off evidence lines (`directus-users-service`, `directus-auth-service`).
3. **A development set for boundaries (DATAP-1045).** There is none, so a boundary rule can overfit the five packets without warning. Six to eight new repositories, checked against the sealed set by a person first, labelled from code before the scanner runs.
4. **Data-flows lane (DATAP-1040)**: a flow between services joined through a factory method of an injected driver (directus `AuthenticationService` to `UsersService`). One label.
5. **Scanner round 1: boundaries**, on hold until item 3 exists: the application hub of a frontend section goes to the service boundary when the section has server-side components (a boundary rule, no flow dependence). Would remove 194 unlabelled false crossings in chatwoot.
