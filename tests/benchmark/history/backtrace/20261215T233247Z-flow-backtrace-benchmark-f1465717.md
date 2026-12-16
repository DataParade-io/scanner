# Flow backward trace: benchmark

Scanner commit `f1465717` (dirty tree), 2026-12-15T23:32:47.347Z. Schema `flow-backtrace/1`.

**155 gold flows, 27 matched (17.4%), 128 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 22.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 39 | 30.5% | no predicted component for the gold source |
| `source_identity` | 4 | 3.1% | a predicted component for the source, with another identity |
| `sink_missing` | 2 | 1.6% | no predicted component for the gold sink |
| `data_missing` | 23 | 18.0% | a gold category is named by no flow, data item or occurrence at the flow's lines |
| `data_wrong_category` | 4 | 3.1% | the lines hold data items or occurrences, but under other categories, and no flow there carries the category |
| `link_missing` | 38 | 29.7% | endpoints and data are there, no predicted flow between them at the lines |
| `link_wrong_categories` | 1 | 0.8% | a predicted flow with the right endpoints lacks a gold category |
| `scorer_or_label` | 17 | 13.3% | everything is present and the flow still did not match (assignment, endpoint key or vendor) |

## Flow funnel

Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones. The strict match is the last gold stage.

Gold flows (155):

| Stage | Flows | Share |
| --- | ---: | ---: |
| source endpoint found | 112 | 72.3% |
| destination endpoint found | 110 | 71.0% |
| linked (a predicted flow between them, any location) | 90 | 58.1% |
| located (that flow is at the gold lines) | 67 | 43.2% |
| right data (every gold category carried) | 44 | 28.4% |
| full match (strict scorer match) | 27 | 17.4% |

Category recall (partial credit): mean share of gold categories carried is 33.8% over all gold flows and 78.1% over the located flows; 44 located flows carry every gold category.

Predicted flows in fully labelled scopes (49, matched flows plus in-scope false positives):

| Stage | Flows | Share |
| --- | ---: | ---: |
| endpoints in gold (a gold flow has this source and target) | 42 | 85.7% |
| located at gold (that gold flow is at these lines) | 42 | 85.7% |
| right data (carries every category of that gold flow) | 29 | 59.2% |
| full match (strict scorer match) | 27 | 55.1% |

Category precision: mean share of a predicted flow's categories that its gold flow has is 60.9% over all predicted flows and 71.0% over the located ones.

## By packet

| Packet | Gold | Matched | source_missing | source_identity | sink_missing | data_missing | data_wrong_category | link_missing | link_wrong_categories | scorer_or_label |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| directus | 4 | 1 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| discourse | 6 | 3 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| drupal | 2 | 0 | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| ghost | 6 | 0 | 6 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| jarviscore | 23 | 4 | 0 | 0 | 0 | 6 | 2 | 0 | 0 | 11 |
| magento | 13 | 1 | 0 | 0 | 0 | 2 | 0 | 9 | 1 | 0 |
| marketmenow | 4 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 0 |
| nopcommerce | 10 | 0 | 9 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| omni-ai-automation | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 | 5 |
| orchard-core | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| pocketbase | 6 | 2 | 2 | 0 | 0 | 1 | 0 | 1 | 0 | 0 |
| redmine | 11 | 0 | 6 | 4 | 0 | 1 | 0 | 0 | 0 | 0 |
| scanner-fixtures | 9 | 5 | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 0 |
| scanner-fixtures-cross-file | 6 | 5 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| scanner-fixtures-kwargs | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-passthrough | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-sdk-names | 4 | 1 | 0 | 0 | 0 | 2 | 1 | 0 | 0 | 0 |
| scanner-fixtures-typescript | 4 | 0 | 3 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| spree | 4 | 0 | 3 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| strapi | 6 | 0 | 4 | 0 | 0 | 0 | 0 | 2 | 0 | 0 |
| vapor | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| vgs-django | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| wordpress | 17 | 0 | 0 | 0 | 1 | 0 | 1 | 15 | 0 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | CustomerService | asset:service | nopcommerce | src/Libraries/Nop.Services/Customers/CustomerService.cs:23 | missing | - | 6 | 0 |
| 2 | CustomerRegistrationService | asset:service | nopcommerce | src/Libraries/Nop.Services/Customers/CustomerRegistrationService.cs:21 | missing | - | 4 | 4 |
| 3 | Token | asset:auth_service | redmine | app/models/token.rb:39 | missing | - | 4 | 4 |
| 4 | CookieAuthenticationService | asset:auth_service | nopcommerce | src/Libraries/Nop.Services/Authentication/CookieAuthenticationService.cs:12 | missing | - | 3 | 3 |
| 5 | (type level) | asset:service | scanner-fixtures-typescript | raw-http-integrations/typescript/src/recordsApi.ts:11 | missing | - | 3 | 3 |
| 6 | (type level) | asset:database | spree | spree/core/app/models/spree/order.rb:1113 | missing | - | 3 | 3 |
| 7 | auth | asset:auth_service | strapi | packages/core/admin/server/src/services/auth.ts:87 | missing | - | 3 | 3 |
| 8 | PaymentsService | asset:service | ghost | ghost/core/core/server/services/members/members-api/services/payments-service.js:147 | missing | - | 2 | 2 |
| 9 | UserService | asset:auth_service | orchard-core | src/OrchardCore/OrchardCore.Users.Core/Services/UserService.cs:14 | missing | - | 2 | 2 |
| 10 | Record | asset:auth_service | pocketbase | core/record_model_auth.go:75 | missing | - | 2 | 2 |
| 11 | User | asset:auth_service | redmine | app/models/user.rb:222 | identity | actor:employee | 2 | 2 |
| 12 | AuthSource | asset:auth_service | redmine | app/models/auth_source.rb:102 | missing | - | 2 | 2 |
| 13 | LDAP | third_party:auth_provider | redmine | app/models/auth_source_ldap.rb:55 | identity | asset:auth_service | 2 | 2 |
| 14 | User Authentication API | asset:api | drupal | core/modules/user/src/Controller/UserAuthenticationController.php:192 | missing | - | 1 | 1 |
| 15 | users | asset:database | drupal | core/modules/user/src/Entity/User.php:71 | missing | - | 1 | 1 |
| 16 | RouterController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/router-controller.js:1105 | missing | - | 1 | 1 |
| 17 | MemberController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/member-controller.js:69 | missing | - | 1 | 1 |
| 18 | authenticateMembersToken | asset:auth_service | ghost | ghost/core/core/server/services/auth/members/index.js:13 | missing | - | 1 | 1 |
| 19 | MemberRepository | asset:service | ghost | ghost/core/core/server/services/members/members-api/repositories/member-repository.js:381 | missing | - | 1 | 1 |
| 20 | CustomerPassword | asset:database | nopcommerce | src/Libraries/Nop.Core/Domain/Customers/CustomerPassword.cs:6 | missing | - | 1 | 1 |

27 components block 45 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not named at the flow's lines (overlapping them, or in the same file within 5 lines) by a predicted flow, an occurrence or a data item, over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

Of 201 (gold flow, category) pairs, 117 are named by the flow layer, 80 by the occurrence layer and 80 by the data-item layer (a pair can be named by several); 75 are named by the flow layer alone.

5 of 155 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:UID | 10 | 6 | 9 | 1 | 1 |
| dpx:SessionToken | 7 | 2 | 7 | 0 | 0 |
| pd:EmailAddress | 6 | 4 | 4 | 2 | 1 |
| pd:Communication | 5 | 5 | 5 | 0 | 0 |
| pd:SocialMediaCommunication | 3 | 3 | 3 | 0 | 0 |
| pd:Transaction | 3 | 3 | 3 | 0 | 0 |
| pd:Name | 3 | 2 | 1 | 2 | 1 |
| pd:Password | 2 | 1 | 2 | 0 | 2 |
| pd:TelephoneNumber | 2 | 1 | 2 | 0 | 2 |
| pd:Username | 2 | 0 | 2 | 0 | 2 |
| dpx:AccessToken | 1 | 1 | 0 | 1 | 0 |
| dpx:ClientSecret | 1 | 1 | 1 | 0 | 0 |
| pd:PhysicalAddress | 1 | 1 | 1 | 0 | 0 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| no_flow_at_location: data_transfer | 24 | 18 | 24 | data_transfer (48) | - |
| assignment_blocked: a strict match exists and the one-to-one rule dropped it | 11 | 11 | 0 | data_transfer (11) | flow-controls/tls (11), detector-signals/python-string-method (10), payload-category/message-endpoint (10) |
| same_identity_endpoint_key_or_vendor_differs | 11 | 6 | 0 | data_transfer (6), api_call (5) | flow-controls/timeout (9), flow-controls/tls (9), payload-category/message-text (9) |
| other_identity_at_location: asset:database->asset:database instead of asset:auth_service->asset:auth_service | 7 | 7 | 0 | data_transfer (7) | - |
| categories_differ: predicted lacks pd:UID | 6 | 0 | 0 | data_transfer (5), api_call (1) | flow-controls/tls (6), payload-category/message-text (5), third-party-services/linkedin-url-host (4) |
| categories_differ: predicted none | 4 | 0 | 0 | data_transfer (3), api_call (1) | flow-controls/tls (3), flow-authentication/api-key (2), third-party-services/arize-phoenix-import (2) |
| other_identity_at_location: asset:service->third_party:saas_service instead of asset:service->third_party:messaging | 4 | 4 | 0 | data_transfer (4) | data-category/access-token (4), detector-signals/py-property-decorator (4), flow-authentication/bearer (4) |
| categories_differ: predicted lacks pd:Transaction | 3 | 0 | 0 | data_transfer (2), api_call (1) | flow-controls/tls (3), data-category/email-address (2), third-party-services/stripe-url-host (2) |
| other_identity_at_location: asset:auth_service->asset:database instead of asset:auth_service->asset:auth_service | 2 | 2 | 0 | data_transfer (2) | data-category/email-address (2), data-category/password (1), flow-structure/password-verification (1) |
| other_identity_at_location: asset:service->asset:database instead of asset:service->asset:service | 2 | 2 | 0 | data_transfer (2) | data-category/email-address (2), data-category/password (2), data-category/physical-address (2) |
| no_flow_at_location: api_call | 1 | 1 | 1 | api_call (2) | - |
| same_identity_other_lines | 1 | 1 | 1 | data_transfer (1), database_query (1) | data-category/email-address (1), data-category/password (1), flow-structure/password-verification (1) |
| categories_differ: predicted lacks pd:Name | 1 | 0 | 0 | data_transfer (1) | data-category/email-address (1), flow-controls/tls (1), third-party-services/stripe-url-host (1) |
| categories_differ: predicted lacks pd:Name, pd:Communication | 1 | 0 | 0 | api_call (1) | data-category/email-address (1), data-category/telephone-number (1), detector-signals/py-env-read-call (1) |
| categories_differ: predicted lacks pd:TelephoneNumber | 1 | 0 | 0 | data_transfer (1) | detector-signals/python-string-method (1), flow-controls/tls (1), payload-category/message-endpoint (1) |

## Matched flows to check

Of 27 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 7 |
| `gold_has_no_categories` | 5 |
| `flow_type_ancestor` | 15 |
| `scanner_flow_covers_many_gold` | 8 |
| `categories_not_evidenced_by_data` | 19 |
| `broad_scanner_flow` | 2 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `overlaps_missed_gold` | 18 |
| `overlaps_unscored_gold` | 1 |
| `endpoint_not_in_gold` | 3 |

| Packet | Total | overlaps_missed_gold | overlaps_unscored_gold | endpoint_not_in_gold |
| --- | ---: | ---: | ---: | ---: |
| easy-school | 1 | 0 | 1 | 0 |
| keycloak | 3 | 0 | 0 | 3 |
| marketmenow | 4 | 4 | 0 | 0 |
| omni-ai-automation | 2 | 2 | 0 | 0 |
| scanner-fixtures | 4 | 4 | 0 | 0 |
| scanner-fixtures-cross-file | 1 | 1 | 0 | 0 |
| scanner-fixtures-sdk-names | 3 | 3 | 0 | 0 |
| scanner-fixtures-typescript | 4 | 4 | 0 | 0 |

Rules behind the false positives (first rule of the flow):

| Rule | Flows |
| --- | ---: |
| data-category/access-token | 4 |
| data-category/email-address | 4 |
| detector-signals/py-env-read-call | 2 |
| flow-authentication/api-key | 2 |
| flow-authentication/bearer | 2 |
| flow-controls/timeout | 2 |
| data-category/physical-address | 1 |
| payload-category/compound-email | 1 |
| third-party-routes/google-api-drive | 1 |
| third-party-routes/google-api-gmail | 1 |

## How to read this

- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.
- Data is tested at the flow's evidence lines (overlapping, or in the same file within 5 lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences, data items and the categories carried by predicted flows at those lines, by exact category or (for occurrences and data items) a more specific child. The data step counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15); each found category reports which layer named it. A wrong category needs an occurrence or data item on the very lines.
- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.
- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.

