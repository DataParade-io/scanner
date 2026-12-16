# Flow backward trace: data-flows-dev

Scanner commit `381b84d6`, 2026-12-16T05:22:00.272Z. Schema `flow-backtrace/1`.

**356 gold flows, 167 matched (46.9%), 189 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 25.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 14 | 7.4% | no predicted component for the gold source |
| `source_identity` | 3 | 1.6% | a predicted component for the source, with another identity |
| `sink_missing` | 12 | 6.3% | no predicted component for the gold sink |
| `sink_identity` | 9 | 4.8% | a predicted component for the sink, with another identity |
| `data_missing` | 73 | 38.6% | a gold category is named by no flow, data item or occurrence at the flow's lines |
| `data_wrong_category` | 14 | 7.4% | the lines hold data items or occurrences, but under other categories, and no flow there carries the category |
| `link_missing` | 55 | 29.1% | endpoints and data are there, no predicted flow between them at the lines |
| `link_wrong_categories` | 9 | 4.8% | a predicted flow with the right endpoints lacks a gold category |

## Flow funnel

Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones. The strict match is the last gold stage.

Gold flows (356):

| Stage | Flows | Share |
| --- | ---: | ---: |
| source endpoint found | 339 | 95.2% |
| destination endpoint found | 318 | 89.3% |
| linked (a predicted flow between them, any location) | 288 | 80.9% |
| located (that flow is at the gold lines) | 230 | 64.6% |
| right data (every gold category carried) | 182 | 51.1% |
| full match (strict scorer match) | 167 | 46.9% |

Category recall (partial credit): mean share of gold categories carried is 54.3% over all gold flows and 84.0% over the located flows; 182 located flows carry every gold category.

Predicted flows in fully labelled scopes (192, matched flows plus in-scope false positives):

| Stage | Flows | Share |
| --- | ---: | ---: |
| endpoints in gold (a gold flow has this source and target) | 187 | 97.4% |
| located at gold (that gold flow is at these lines) | 179 | 93.2% |
| right data (carries every category of that gold flow) | 169 | 88.0% |
| full match (strict scorer match) | 167 | 87.0% |

Category precision: mean share of a predicted flow's categories that its gold flow has is 78.3% over all predicted flows and 84.0% over the located ones.

## By packet

| Packet | Gold | Matched | source_missing | source_identity | sink_missing | sink_identity | data_missing | data_wrong_category | link_missing | link_wrong_categories |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bookstack | 48 | 24 | 0 | 0 | 0 | 5 | 14 | 1 | 4 | 0 |
| hackathon-starter | 20 | 8 | 1 | 0 | 0 | 3 | 3 | 1 | 3 | 1 |
| healthchecks | 91 | 45 | 0 | 2 | 9 | 0 | 13 | 2 | 14 | 6 |
| human-essentials | 40 | 14 | 0 | 0 | 0 | 1 | 11 | 4 | 10 | 0 |
| mall | 68 | 35 | 0 | 0 | 3 | 0 | 15 | 1 | 14 | 0 |
| ntfy | 69 | 33 | 11 | 1 | 0 | 0 | 12 | 2 | 8 | 2 |
| saas-starter | 20 | 8 | 2 | 0 | 0 | 0 | 5 | 3 | 2 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | (type level) | asset:service | ntfy | server/server_twilio.go:40 | missing | - | 10 | 10 |
| 2 | (type level) | asset:storage | healthchecks | hc/lib/s3.py:87 | missing | - | 4 | 4 |
| 3 | (type level) | third_party:saas_service | healthchecks | hc/integrations/sms/transport.py:75 | mixed | asset:database | 4 | 4 |
| 4 | (type level) | third_party:email_provider | bookstack | app/Access/EmailConfirmationService.php:31 | identity | asset:database | 2 | 2 |
| 5 | (type level) | third_party:email_provider | healthchecks | hc/lib/emails.py:25 | mixed | asset:database | 2 | 2 |
| 6 | (type level) | asset:storage | mall | mall-admin/src/main/java/com/macro/mall/controller/MinioController.java:74 | missing | - | 2 | 2 |
| 7 | (type level) | actor:customer | ntfy | server/server_webpush.go:95 | mixed | actor:employee, third_party:saas_service | 2 | 2 |
| 8 | (type level) | asset:auth_service | saas-starter | lib/auth/session.ts:53 | missing | - | 2 | 2 |
| 9 | (type level) | asset:message_queue | bookstack | app/Activity/Tools/ActivityLogger.php:96 | identity | asset:database | 1 | 1 |
| 10 | (type level) | third_party:saas_service | bookstack | app/Activity/DispatchWebhookJob.php:64 | identity | asset:database | 1 | 1 |
| 11 | (type level) | third_party:saas_service | bookstack | app/Uploads/UserAvatars.php:147 | identity | asset:database, asset:api | 1 | 1 |
| 12 | (type level) | asset:service | hackathon-starter | config/nodemailer.js:19 | missing | - | 1 | 1 |
| 13 | (type level) | third_party:saas_service | hackathon-starter | controllers/contact.js:15 | identity | actor:customer | 1 | 1 |
| 14 | (type level) | third_party:saas_service | hackathon-starter | config/passport.js:452 | identity | actor:customer, third_party:messaging | 1 | 1 |
| 15 | (type level) | third_party:saas_service | hackathon-starter | config/passport.js:751 | identity | actor:customer, third_party:messaging | 1 | 1 |
| 16 | (type level) | third_party:saas_service | healthchecks | hc/integrations/webhook/transport.py:96 | missing | - | 1 | 1 |
| 17 | (type level) | third_party:saas_service | human-essentials | app/models/concerns/geocodable.rb:7 | identity | - | 1 | 1 |
| 18 | (type level) | asset:message_queue | mall | mall-portal/src/main/java/com/macro/mall/portal/component/CancelOrderSender.java:25 | missing | - | 1 | 1 |
| 19 | (type level) | third_party:email_provider | hackathon-starter | config/nodemailer.js:19 | missing | - | 1 | 0 |
| 20 | (type level) | third_party:messaging | ntfy | server/server_webpush.go:254 | missing | - | 1 | 0 |

20 components block 38 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not named at the flow's lines (overlapping them, or in the same file within 5 lines) by a predicted flow, an occurrence or a data item, over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

Of 424 (gold flow, category) pairs, 204 are named by the flow layer, 156 by the occurrence layer and 156 by the data-item layer (a pair can be named by several); 88 are named by the flow layer alone.

15 of 356 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:UID | 28 | 23 | 28 | 0 | 21 |
| pd:Name | 18 | 16 | 13 | 5 | 2 |
| pd:EmailAddress | 15 | 11 | 12 | 3 | 11 |
| pd:IPAddress | 12 | 11 | 10 | 2 | 0 |
| pd:Tracking | 12 | 5 | 10 | 2 | 12 |
| dpx:AccessToken | 11 | 9 | 10 | 1 | 0 |
| pd:Purchase | 9 | 9 | 8 | 1 | 0 |
| dpx:FirstName | 8 | 8 | 8 | 0 | 8 |
| pd:Password | 7 | 6 | 4 | 3 | 5 |
| pd:TelephoneNumber | 6 | 3 | 6 | 0 | 6 |
| dpx:LastName | 5 | 5 | 5 | 0 | 5 |
| pd:BirthDate | 5 | 5 | 5 | 0 | 5 |
| pd:SecretText | 5 | 5 | 4 | 1 | 0 |
| pd:Transaction | 5 | 5 | 5 | 0 | 0 |
| dpx:SessionToken | 5 | 3 | 5 | 0 | 0 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| same_identity_other_lines | 48 | 27 | 0 | database_query (30), api_call (18) | data-category/email-address (14), data-category/session-token (12), third-party-services/stripe-import (10) |
| no_flow_at_location: api_call | 17 | 4 | 12 | api_call (29) | - |
| categories_differ: predicted none | 12 | 3 | 0 | database_query (12) | - |
| no_flow_at_location: data_transfer | 11 | 4 | 5 | data_transfer (16) | - |
| other_identity_at_location: asset:service->asset:database instead of asset:auth_service->asset:database | 11 | 10 | 0 | database_query (11) | data-category/password (6), data-category/email-address (2), data-category/telephone-number (1) |
| categories_differ: predicted lacks pd:UID | 8 | 4 | 0 | database_query (8) | data-category/email-address (5), data-category/session-token (4) |
| categories_differ: predicted lacks pd:Username | 5 | 2 | 0 | database_query (5) | data-category/password (3) |
| categories_differ: predicted lacks pd:IPAddress | 4 | 0 | 0 | database_query (4) | - |
| categories_differ: predicted lacks pd:Name | 4 | 0 | 0 | database_query (4) | data-category/email-address (3), data-category/password (2), data-category/physical-address (1) |
| other_identity_at_location: asset:auth_service->asset:database instead of asset:api->asset:database | 4 | 3 | 0 | database_query (4) | - |
| categories_differ: predicted lacks dpx:AccessToken | 3 | 0 | 0 | database_query (3) | data-category/session-token (2), data-category/email-address (1), data-category/password (1) |
| categories_differ: predicted lacks pd:SecretText | 3 | 0 | 0 | data_transfer (2), database_query (1) | data-category/email-address (1), data-category/session-token (1) |
| no_flow_at_location: file_transfer | 2 | 0 | 6 | file_transfer (8) | - |
| no_flow_at_location: webhook | 2 | 1 | 2 | webhook (4) | - |
| categories_differ: predicted lacks pd:Location, pd:Name | 2 | 0 | 0 | database_query (2) | data-category/email-address (1), data-category/physical-address (1), data-category/access-token (1) |

## Matched flows to check

Of 167 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 45 |
| `gold_has_no_categories` | 64 |
| `scanner_flow_covers_many_gold` | 3 |
| `categories_not_evidenced_by_data` | 42 |
| `broad_scanner_flow` | 2 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `overlaps_missed_gold` | 12 |
| `unlabelled_file` | 4 |
| `no_personal_data` | 4 |
| `unlabelled_location` | 5 |

| Packet | Total | overlaps_missed_gold | unlabelled_file | no_personal_data | unlabelled_location |
| --- | ---: | ---: | ---: | ---: | ---: |
| bookstack | 10 | 5 | 2 | 2 | 1 |
| hackathon-starter | 4 | 0 | 2 | 0 | 2 |
| mall | 6 | 4 | 0 | 2 | 0 |
| saas-starter | 5 | 3 | 0 | 0 | 2 |

Rules behind the false positives (first rule of the flow):

| Rule | Flows |
| --- | ---: |
| data-category/session-token | 4 |
| data-category/email-address | 2 |
| actor-signals/backend-req-user | 1 |
| auth-libraries/typescript-passport-call | 1 |
| third-party-services/alibaba-cloud-import | 1 |
| third-party-services/alipay-import | 1 |
| third-party-services/stripe-import | 1 |

## How to read this

- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.
- Data is tested at the flow's evidence lines (overlapping, or in the same file within 5 lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences, data items and the categories carried by predicted flows at those lines, by exact category or (for occurrences and data items) a more specific child. The data step counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15); each found category reports which layer named it. A wrong category needs an occurrence or data item on the very lines.
- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.
- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.

