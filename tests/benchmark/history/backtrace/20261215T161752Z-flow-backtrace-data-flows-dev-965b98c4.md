# Flow backward trace: data-flows-dev

Scanner commit `965b98c4` (dirty tree), 2026-12-15T16:17:52.477Z. Schema `flow-backtrace/1`.

**329 gold flows, 49 matched (14.9%), 280 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 12.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 14 | 5.0% | no predicted component for the gold source |
| `source_identity` | 4 | 1.4% | a predicted component for the source, with another identity |
| `sink_missing` | 15 | 5.4% | no predicted component for the gold sink |
| `sink_identity` | 15 | 5.4% | a predicted component for the sink, with another identity |
| `data_missing` | 98 | 35.0% | a gold category is named by no flow, data item or occurrence at the flow's lines |
| `data_wrong_category` | 28 | 10.0% | the lines hold data items or occurrences, but under other categories, and no flow there carries the category |
| `link_missing` | 97 | 34.6% | endpoints and data are there, no predicted flow between them at the lines |
| `link_wrong_categories` | 7 | 2.5% | a predicted flow with the right endpoints lacks a gold category |
| `scorer_or_label` | 2 | 0.7% | everything is present and the flow still did not match (assignment, endpoint key or vendor) |

## Flow funnel

Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones. The strict match is the last gold stage.

Gold flows (329):

| Stage | Flows | Share |
| --- | ---: | ---: |
| source endpoint found | 311 | 94.5% |
| destination endpoint found | 281 | 85.4% |
| linked (a predicted flow between them, any location) | 239 | 72.6% |
| located (that flow is at the gold lines) | 80 | 24.3% |
| right data (every gold category carried) | 53 | 16.1% |
| full match (strict scorer match) | 49 | 14.9% |

Category recall (partial credit): mean share of gold categories carried is 17.3% over all gold flows and 71.3% over the located flows; 53 located flows carry every gold category.

Predicted flows in fully labelled scopes (61, matched flows plus in-scope false positives):

| Stage | Flows | Share |
| --- | ---: | ---: |
| endpoints in gold (a gold flow has this source and target) | 57 | 93.4% |
| located at gold (that gold flow is at these lines) | 52 | 85.2% |
| right data (carries every category of that gold flow) | 49 | 80.3% |
| full match (strict scorer match) | 49 | 80.3% |

Category precision: mean share of a predicted flow's categories that its gold flow has is 75.0% over all predicted flows and 88.0% over the located ones.

## By packet

| Packet | Gold | Matched | source_missing | source_identity | sink_missing | sink_identity | data_missing | data_wrong_category | link_missing | link_wrong_categories | scorer_or_label |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bookstack | 50 | 1 | 0 | 0 | 0 | 6 | 20 | 1 | 20 | 0 | 2 |
| hackathon-starter | 22 | 5 | 1 | 0 | 0 | 3 | 7 | 1 | 4 | 1 | 0 |
| healthchecks | 74 | 29 | 0 | 2 | 12 | 5 | 9 | 5 | 6 | 6 | 0 |
| human-essentials | 32 | 6 | 0 | 0 | 0 | 1 | 11 | 4 | 10 | 0 | 0 |
| mall | 65 | 0 | 0 | 0 | 3 | 0 | 18 | 2 | 42 | 0 | 0 |
| ntfy | 64 | 0 | 10 | 1 | 0 | 0 | 29 | 11 | 13 | 0 | 0 |
| saas-starter | 22 | 8 | 3 | 1 | 0 | 0 | 4 | 4 | 2 | 0 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | (type level) | third_party:email_provider | healthchecks | hc/integrations/sms/transport.py:56 | mixed | asset:database, asset:auth_service | 11 | 11 |
| 2 | (type level) | asset:service | ntfy | server/server_twilio.go:40 | missing | - | 9 | 9 |
| 3 | (type level) | third_party:saas_service | healthchecks | hc/integrations/sms/transport.py:75 | mixed | asset:database | 4 | 4 |
| 4 | (type level) | asset:storage | healthchecks | hc/lib/s3.py:87 | missing | - | 3 | 3 |
| 5 | (type level) | asset:auth_service | saas-starter | lib/auth/session.ts:6 | missing | - | 3 | 2 |
| 6 | (type level) | third_party:email_provider | bookstack | app/Access/EmailConfirmationService.php:31 | identity | asset:database | 2 | 2 |
| 7 | (type level) | asset:storage | mall | mall-admin/src/main/java/com/macro/mall/controller/MinioController.java:74 | missing | - | 2 | 2 |
| 8 | (type level) | actor:customer | ntfy | server/server_webpush.go:95 | mixed | actor:employee, third_party:saas_service | 2 | 2 |
| 9 | (type level) | asset:config | saas-starter | app/api/stripe/webhook/route.ts:5 | mixed | third_party:payment_processor | 2 | 2 |
| 10 | (type level) | asset:message_queue | bookstack | app/Activity/Tools/ActivityLogger.php:96 | identity | asset:database | 1 | 1 |
| 11 | (type level) | asset:storage | bookstack | app/Uploads/UserAvatars.php:127 | identity | asset:database, asset:api | 1 | 1 |
| 12 | (type level) | third_party:saas_service | bookstack | app/Activity/DispatchWebhookJob.php:64 | identity | asset:database | 1 | 1 |
| 13 | (type level) | third_party:saas_service | bookstack | app/Uploads/UserAvatars.php:114 | identity | asset:database, asset:api | 1 | 1 |
| 14 | (type level) | asset:service | hackathon-starter | config/nodemailer.js:19 | missing | - | 1 | 1 |
| 15 | (type level) | third_party:saas_service | hackathon-starter | controllers/contact.js:15 | identity | actor:customer | 1 | 1 |
| 16 | (type level) | third_party:saas_service | hackathon-starter | config/passport.js:452 | identity | actor:customer, third_party:messaging | 1 | 1 |
| 17 | (type level) | third_party:saas_service | hackathon-starter | config/passport.js:746 | identity | actor:customer, third_party:messaging | 1 | 1 |
| 18 | (type level) | third_party:saas_service | healthchecks | hc/integrations/webhook/transport.py:96 | missing | - | 1 | 1 |
| 19 | (type level) | third_party:saas_service | human-essentials | app/models/concerns/geocodable.rb:7 | identity | - | 1 | 1 |
| 20 | (type level) | asset:message_queue | mall | mall-portal/src/main/java/com/macro/mall/portal/component/CancelOrderSender.java:25 | missing | - | 1 | 1 |

22 components block 48 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not named at the flow's lines (overlapping them, or in the same file within 5 lines) by a predicted flow, an occurrence or a data item, over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

Of 418 (gold flow, category) pairs, 69 are named by the flow layer, 148 by the occurrence layer and 148 by the data-item layer (a pair can be named by several); 18 are named by the flow layer alone.

45 of 329 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:UID | 61 | 56 | 53 | 8 | 50 |
| dpx:AccessToken | 29 | 21 | 25 | 4 | 0 |
| pd:Name | 18 | 16 | 12 | 6 | 2 |
| pd:EmailAddress | 16 | 12 | 13 | 3 | 10 |
| pd:Username | 12 | 11 | 10 | 2 | 9 |
| pd:IPAddress | 11 | 10 | 9 | 2 | 0 |
| pd:Tracking | 11 | 5 | 9 | 2 | 11 |
| dpx:PasswordVerifier | 10 | 10 | 5 | 5 | 0 |
| pd:Purchase | 9 | 9 | 8 | 1 | 0 |
| dpx:FirstName | 8 | 8 | 8 | 0 | 8 |
| pd:TelephoneNumber | 8 | 5 | 8 | 0 | 7 |
| dpx:LastName | 6 | 6 | 6 | 0 | 6 |
| pd:Communication | 6 | 2 | 2 | 4 | 0 |
| pd:BirthDate | 5 | 5 | 5 | 0 | 5 |
| pd:PostalCode | 5 | 5 | 4 | 1 | 0 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| no_flow_at_location: database_query | 93 | 47 | 6 | database_query (99) | - |
| same_identity_other_lines | 46 | 22 | 0 | database_query (28), api_call (18) | data-category/session-token (27), data-category/email-address (26), data-category/physical-address (20) |
| no_flow_at_location: data_transfer | 18 | 9 | 16 | data_transfer (34) | - |
| no_flow_at_location: api_call | 18 | 6 | 12 | api_call (30) | - |
| categories_differ: predicted none | 10 | 3 | 0 | database_query (10) | - |
| categories_differ: predicted lacks pd:UID | 6 | 4 | 0 | database_query (6) | data-category/email-address (3), data-category/session-token (2) |
| other_identity_at_location: asset:service->asset:database instead of asset:auth_service->asset:database | 6 | 4 | 0 | database_query (6) | - |
| other_identity_at_location: asset:database->asset:database instead of asset:auth_service->asset:database | 4 | 3 | 0 | database_query (4) | - |
| other_identity_at_location: asset:database->asset:database instead of asset:service->asset:database | 3 | 2 | 0 | database_query (3) | - |
| no_flow_at_location: file_transfer | 2 | 0 | 6 | file_transfer (8) | - |
| no_flow_at_location: webhook | 2 | 1 | 2 | webhook (4) | - |
| assignment_blocked: a strict match exists and the one-to-one rule dropped it | 2 | 2 | 0 | database_query (2) | data-category/email-address (2), data-category/password (2), data-category/physical-address (2) |
| categories_differ: predicted lacks dpx:PasswordVerifier | 2 | 0 | 0 | database_query (2) | data-category/password (2) |
| other_identity_at_location: asset:auth_service->asset:auth_service instead of asset:auth_service->asset:database | 2 | 0 | 0 | database_query (2) | - |
| other_identity_at_location: asset:auth_service->asset:database instead of asset:api->asset:database | 2 | 1 | 0 | database_query (2) | - |

## Matched flows to check

Of 49 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 10 |
| `gold_has_no_categories` | 24 |
| `scanner_flow_covers_many_gold` | 2 |
| `categories_not_evidenced_by_data` | 2 |
| `broad_scanner_flow` | 2 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `overlaps_missed_gold` | 6 |
| `no_personal_data` | 2 |
| `unlabelled_location` | 4 |

| Packet | Total | overlaps_missed_gold | no_personal_data | unlabelled_location |
| --- | ---: | ---: | ---: | ---: |
| bookstack | 2 | 2 | 0 | 0 |
| hackathon-starter | 4 | 1 | 0 | 3 |
| mall | 2 | 0 | 2 | 0 |
| saas-starter | 4 | 3 | 0 | 1 |

Rules behind the false positives (first rule of the flow):

| Rule | Flows |
| --- | ---: |
| data-category/session-token | 4 |
| data-category/email-address | 2 |
| actor-signals/backend-req-user | 1 |
| auth-libraries/typescript-passport-call | 1 |
| third-party-services/alibaba-cloud-import | 1 |
| third-party-services/alipay-import | 1 |

## How to read this

- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.
- Data is tested at the flow's evidence lines (overlapping, or in the same file within 5 lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences, data items and the categories carried by predicted flows at those lines, by exact category or (for occurrences and data items) a more specific child. The data step counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15); each found category reports which layer named it. A wrong category needs an occurrence or data item on the very lines.
- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.
- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.

