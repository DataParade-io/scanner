# Flow backward trace: data-flows-dev

Scanner commit `c61c04aa`, 2026-12-16T04:35:34.253Z. Schema `flow-backtrace/1`.

**345 gold flows, 162 matched (47.0%), 183 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 24.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 14 | 7.7% | no predicted component for the gold source |
| `source_identity` | 4 | 2.2% | a predicted component for the source, with another identity |
| `sink_missing` | 12 | 6.6% | no predicted component for the gold sink |
| `sink_identity` | 9 | 4.9% | a predicted component for the sink, with another identity |
| `data_missing` | 69 | 37.7% | a gold category is named by no flow, data item or occurrence at the flow's lines |
| `data_wrong_category` | 15 | 8.2% | the lines hold data items or occurrences, but under other categories, and no flow there carries the category |
| `link_missing` | 54 | 29.5% | endpoints and data are there, no predicted flow between them at the lines |
| `link_wrong_categories` | 6 | 3.3% | a predicted flow with the right endpoints lacks a gold category |

## Flow funnel

Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones. The strict match is the last gold stage.

Gold flows (345):

| Stage | Flows | Share |
| --- | ---: | ---: |
| source endpoint found | 327 | 94.8% |
| destination endpoint found | 306 | 88.7% |
| linked (a predicted flow between them, any location) | 276 | 80.0% |
| located (that flow is at the gold lines) | 219 | 63.5% |
| right data (every gold category carried) | 175 | 50.7% |
| full match (strict scorer match) | 162 | 47.0% |

Category recall (partial credit): mean share of gold categories carried is 54.0% over all gold flows and 85.0% over the located flows; 175 located flows carry every gold category.

Predicted flows in fully labelled scopes (186, matched flows plus in-scope false positives):

| Stage | Flows | Share |
| --- | ---: | ---: |
| endpoints in gold (a gold flow has this source and target) | 181 | 97.3% |
| located at gold (that gold flow is at these lines) | 174 | 93.5% |
| right data (carries every category of that gold flow) | 164 | 88.2% |
| full match (strict scorer match) | 162 | 87.1% |

Category precision: mean share of a predicted flow's categories that its gold flow has is 79.0% over all predicted flows and 84.5% over the located ones.

## By packet

| Packet | Gold | Matched | source_missing | source_identity | sink_missing | sink_identity | data_missing | data_wrong_category | link_missing | link_wrong_categories |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bookstack | 49 | 24 | 0 | 0 | 0 | 5 | 13 | 1 | 6 | 0 |
| hackathon-starter | 21 | 8 | 1 | 0 | 0 | 3 | 4 | 1 | 3 | 1 |
| healthchecks | 85 | 42 | 0 | 2 | 9 | 0 | 10 | 3 | 14 | 5 |
| human-essentials | 37 | 13 | 0 | 0 | 0 | 1 | 11 | 4 | 8 | 0 |
| mall | 67 | 35 | 0 | 0 | 3 | 0 | 15 | 1 | 13 | 0 |
| ntfy | 64 | 31 | 10 | 1 | 0 | 0 | 12 | 2 | 8 | 0 |
| saas-starter | 22 | 9 | 3 | 1 | 0 | 0 | 4 | 3 | 2 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | (type level) | asset:service | ntfy | server/server_twilio.go:40 | missing | - | 9 | 9 |
| 2 | (type level) | asset:storage | healthchecks | hc/lib/s3.py:87 | missing | - | 4 | 4 |
| 3 | (type level) | third_party:saas_service | healthchecks | hc/integrations/sms/transport.py:75 | mixed | asset:database | 4 | 4 |
| 4 | (type level) | asset:auth_service | saas-starter | lib/auth/session.ts:6 | missing | - | 3 | 2 |
| 5 | (type level) | third_party:email_provider | bookstack | app/Access/EmailConfirmationService.php:31 | identity | asset:database | 2 | 2 |
| 6 | (type level) | third_party:email_provider | healthchecks | hc/lib/emails.py:25 | mixed | asset:database | 2 | 2 |
| 7 | (type level) | asset:storage | mall | mall-admin/src/main/java/com/macro/mall/controller/MinioController.java:74 | missing | - | 2 | 2 |
| 8 | (type level) | actor:customer | ntfy | server/server_webpush.go:95 | mixed | actor:employee, third_party:saas_service | 2 | 2 |
| 9 | (type level) | asset:config | saas-starter | app/api/stripe/webhook/route.ts:5 | mixed | third_party:payment_processor | 2 | 2 |
| 10 | (type level) | asset:message_queue | bookstack | app/Activity/Tools/ActivityLogger.php:96 | identity | asset:database | 1 | 1 |
| 11 | (type level) | third_party:saas_service | bookstack | app/Activity/DispatchWebhookJob.php:64 | identity | asset:database | 1 | 1 |
| 12 | (type level) | third_party:saas_service | bookstack | app/Uploads/UserAvatars.php:114 | identity | asset:database, asset:api | 1 | 1 |
| 13 | (type level) | asset:service | hackathon-starter | config/nodemailer.js:19 | missing | - | 1 | 1 |
| 14 | (type level) | third_party:saas_service | hackathon-starter | controllers/contact.js:15 | identity | actor:customer | 1 | 1 |
| 15 | (type level) | third_party:saas_service | hackathon-starter | config/passport.js:452 | identity | actor:customer, third_party:messaging | 1 | 1 |
| 16 | (type level) | third_party:saas_service | hackathon-starter | config/passport.js:746 | identity | actor:customer, third_party:messaging | 1 | 1 |
| 17 | (type level) | third_party:saas_service | healthchecks | hc/integrations/webhook/transport.py:96 | missing | - | 1 | 1 |
| 18 | (type level) | third_party:saas_service | human-essentials | app/models/concerns/geocodable.rb:7 | identity | - | 1 | 1 |
| 19 | (type level) | asset:message_queue | mall | mall-portal/src/main/java/com/macro/mall/portal/component/CancelOrderSender.java:25 | missing | - | 1 | 1 |
| 20 | (type level) | third_party:email_provider | hackathon-starter | config/nodemailer.js:19 | missing | - | 1 | 0 |

21 components block 39 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not named at the flow's lines (overlapping them, or in the same file within 5 lines) by a predicted flow, an occurrence or a data item, over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

Of 408 (gold flow, category) pairs, 194 are named by the flow layer, 156 by the occurrence layer and 156 by the data-item layer (a pair can be named by several); 80 are named by the flow layer alone.

15 of 345 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:UID | 28 | 23 | 27 | 1 | 20 |
| pd:Name | 18 | 16 | 12 | 6 | 2 |
| pd:EmailAddress | 12 | 10 | 10 | 2 | 8 |
| pd:IPAddress | 11 | 10 | 9 | 2 | 0 |
| pd:Tracking | 11 | 5 | 9 | 2 | 11 |
| dpx:AccessToken | 10 | 8 | 9 | 1 | 0 |
| pd:Purchase | 9 | 9 | 8 | 1 | 0 |
| dpx:FirstName | 8 | 8 | 8 | 0 | 8 |
| pd:TelephoneNumber | 6 | 3 | 6 | 0 | 6 |
| dpx:LastName | 5 | 5 | 5 | 0 | 5 |
| pd:BirthDate | 5 | 5 | 5 | 0 | 5 |
| pd:Password | 5 | 5 | 3 | 2 | 3 |
| pd:SecretText | 5 | 5 | 4 | 1 | 0 |
| pd:Transaction | 5 | 5 | 5 | 0 | 0 |
| dpx:SessionToken | 5 | 3 | 5 | 0 | 0 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| same_identity_other_lines | 47 | 27 | 0 | database_query (29), api_call (18) | data-category/email-address (15), data-category/session-token (12), third-party-services/stripe-import (10) |
| no_flow_at_location: api_call | 18 | 6 | 11 | api_call (29) | - |
| categories_differ: predicted none | 12 | 3 | 0 | database_query (12) | - |
| no_flow_at_location: data_transfer | 11 | 4 | 7 | data_transfer (18) | - |
| other_identity_at_location: asset:service->asset:database instead of asset:auth_service->asset:database | 10 | 9 | 0 | database_query (10) | data-category/password (5), data-category/email-address (2), data-category/physical-address (1) |
| categories_differ: predicted lacks pd:UID | 7 | 3 | 0 | database_query (7) | data-category/email-address (4), data-category/session-token (3) |
| categories_differ: predicted lacks pd:Name | 4 | 0 | 0 | database_query (4) | data-category/email-address (3), data-category/password (2), data-category/physical-address (1) |
| categories_differ: predicted lacks pd:IPAddress | 3 | 0 | 0 | database_query (3) | - |
| categories_differ: predicted lacks pd:SecretText | 3 | 0 | 0 | data_transfer (2), database_query (1) | data-category/email-address (1), data-category/session-token (1) |
| categories_differ: predicted lacks pd:Username | 3 | 0 | 0 | database_query (3) | data-category/password (1) |
| other_identity_at_location: asset:auth_service->asset:database instead of asset:api->asset:database | 3 | 1 | 0 | database_query (3) | - |
| no_flow_at_location: file_transfer | 2 | 0 | 6 | file_transfer (8) | - |
| no_flow_at_location: webhook | 2 | 1 | 2 | webhook (4) | - |
| categories_differ: predicted lacks dpx:AccessToken | 2 | 0 | 0 | database_query (2) | data-category/email-address (1), data-category/session-token (1) |
| categories_differ: predicted lacks pd:Location, pd:Name | 2 | 0 | 0 | database_query (2) | data-category/email-address (1), data-category/physical-address (1), data-category/access-token (1) |

## Matched flows to check

Of 162 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 41 |
| `gold_has_no_categories` | 64 |
| `scanner_flow_covers_many_gold` | 4 |
| `categories_not_evidenced_by_data` | 39 |
| `broad_scanner_flow` | 2 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `duplicate_of_matched_flow` | 1 |
| `overlaps_missed_gold` | 15 |
| `unlabelled_file` | 2 |
| `no_personal_data` | 2 |
| `unlabelled_location` | 4 |

| Packet | Total | duplicate_of_matched_flow | overlaps_missed_gold | unlabelled_file | no_personal_data | unlabelled_location |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| bookstack | 10 | 1 | 7 | 2 | 0 | 0 |
| hackathon-starter | 4 | 0 | 1 | 0 | 0 | 3 |
| mall | 6 | 0 | 4 | 0 | 2 | 0 |
| saas-starter | 4 | 0 | 3 | 0 | 0 | 1 |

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

