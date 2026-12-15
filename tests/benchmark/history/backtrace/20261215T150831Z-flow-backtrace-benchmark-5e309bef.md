# Flow backward trace: benchmark

Scanner commit `5e309bef` (dirty tree), 2026-12-15T15:08:31.437Z. Schema `flow-backtrace/1`.

**134 gold flows, 26 matched (19.4%), 108 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 25.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 38 | 35.2% | no predicted component for the gold source |
| `source_identity` | 4 | 3.7% | a predicted component for the source, with another identity |
| `data_missing` | 21 | 19.4% | a gold category is named by no flow, data item or occurrence at the flow's lines |
| `data_wrong_category` | 4 | 3.7% | the lines hold data items or occurrences, but under other categories, and no flow there carries the category |
| `link_missing` | 39 | 36.1% | endpoints and data are there, no predicted flow between them at the lines |
| `scorer_or_label` | 2 | 1.9% | everything is present and the flow still did not match (assignment, endpoint key or vendor) |

## Flow funnel

Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones. The strict match is the last gold stage.

Gold flows (134):

| Stage | Flows | Share |
| --- | ---: | ---: |
| source endpoint found | 92 | 68.7% |
| destination endpoint found | 92 | 68.7% |
| linked (a predicted flow between them, any location) | 70 | 52.2% |
| located (that flow is at the gold lines) | 45 | 33.6% |
| right data (every gold category carried) | 28 | 20.9% |
| full match (strict scorer match) | 26 | 19.4% |

Category recall (partial credit): mean share of gold categories carried is 24.5% over all gold flows and 73.0% over the located flows; 28 located flows carry every gold category.

Predicted flows in fully labelled scopes (51, matched flows plus in-scope false positives):

| Stage | Flows | Share |
| --- | ---: | ---: |
| endpoints in gold (a gold flow has this source and target) | 44 | 86.3% |
| located at gold (that gold flow is at these lines) | 44 | 86.3% |
| right data (carries every category of that gold flow) | 27 | 52.9% |
| full match (strict scorer match) | 26 | 51.0% |

Category precision: mean share of a predicted flow's categories that its gold flow has is 58.2% over all predicted flows and 67.4% over the located ones.

## By packet

| Packet | Gold | Matched | source_missing | source_identity | data_missing | data_wrong_category | link_missing | scorer_or_label |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| directus | 4 | 2 | 0 | 0 | 0 | 0 | 2 | 0 |
| discourse | 7 | 4 | 0 | 0 | 0 | 0 | 3 | 0 |
| drupal | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| ghost | 7 | 0 | 7 | 0 | 0 | 0 | 0 | 0 |
| hyperswitch-vault | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| jarviscore | 4 | 1 | 0 | 0 | 2 | 1 | 0 | 0 |
| magento | 13 | 2 | 0 | 0 | 2 | 0 | 9 | 0 |
| marketmenow | 4 | 0 | 0 | 0 | 4 | 0 | 0 | 0 |
| nopcommerce | 9 | 0 | 8 | 0 | 0 | 0 | 1 | 0 |
| omni-ai-automation | 6 | 0 | 0 | 0 | 3 | 0 | 1 | 2 |
| orchard-core | 3 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| pocketbase | 7 | 1 | 2 | 0 | 1 | 0 | 3 | 0 |
| redmine | 11 | 0 | 6 | 4 | 0 | 0 | 1 | 0 |
| scanner-fixtures | 9 | 5 | 0 | 0 | 4 | 0 | 0 | 0 |
| scanner-fixtures-cross-file | 6 | 5 | 0 | 0 | 1 | 0 | 0 | 0 |
| scanner-fixtures-kwargs | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-passthrough | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-sdk-names | 4 | 1 | 0 | 0 | 2 | 1 | 0 | 0 |
| scanner-fixtures-typescript | 4 | 0 | 3 | 0 | 1 | 0 | 0 | 0 |
| spree | 4 | 0 | 3 | 0 | 1 | 0 | 0 | 0 |
| strapi | 6 | 0 | 2 | 0 | 0 | 0 | 4 | 0 |
| vapor | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| vgs-django | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| wordpress | 16 | 0 | 0 | 0 | 0 | 2 | 14 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | (type level) | actor:customer | nopcommerce | src/Libraries/Nop.Services/Customers/CustomerRegistrationService.cs:140 | missing | - | 6 | 6 |
| 2 | Token | asset:auth_service | redmine | app/models/token.rb:39 | missing | - | 4 | 4 |
| 3 | PaymentsService | asset:service | ghost | ghost/core/core/server/services/members/members-api/services/payments-service.js:147 | missing | - | 3 | 3 |
| 4 | (type level) | asset:service | scanner-fixtures-typescript | raw-http-integrations/typescript/src/recordsApi.ts:11 | missing | - | 3 | 3 |
| 5 | (type level) | asset:database | spree | spree/core/app/models/spree/order.rb:1113 | missing | - | 3 | 3 |
| 6 | User | asset:auth_service | redmine | app/models/user.rb:222 | identity | actor:employee | 2 | 2 |
| 7 | AuthSource | asset:auth_service | redmine | app/models/auth_source.rb:102 | missing | - | 2 | 2 |
| 8 | LDAP | third_party:auth_provider | redmine | app/models/auth_source_ldap.rb:55 | identity | asset:auth_service | 2 | 2 |
| 9 | User Authentication API | asset:api | drupal | core/modules/user/src/Controller/UserAuthenticationController.php:192 | missing | - | 1 | 1 |
| 10 | users | asset:database | drupal | core/modules/user/src/Entity/User.php:71 | missing | - | 1 | 1 |
| 11 | RouterController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/router-controller.js:1105 | missing | - | 1 | 1 |
| 12 | MemberController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/member-controller.js:69 | missing | - | 1 | 1 |
| 13 | authenticateMembersToken | asset:auth_service | ghost | ghost/core/core/server/services/auth/members/index.js:13 | missing | - | 1 | 1 |
| 14 | MemberRepository | asset:service | ghost | ghost/core/core/server/services/members/members-api/repositories/member-repository.js:381 | missing | - | 1 | 1 |
| 15 | Locker | asset:database | hyperswitch-vault | src/routes/data/types.rs:197 | missing | - | 1 | 1 |
| 16 | CustomerPassword | asset:database | nopcommerce | src/Libraries/Nop.Core/Domain/Customers/CustomerPassword.cs:6 | missing | - | 1 | 1 |
| 17 | Customer | asset:database | nopcommerce | src/Libraries/Nop.Services/Customers/CustomerService.cs:34 | missing | - | 1 | 1 |
| 18 | (type level) | actor:customer | orchard-core | src/OrchardCore/OrchardCore.Users.Core/Services/UserService.cs:250 | missing | - | 1 | 1 |
| 19 | OpenIdTokenStore | asset:auth_service | orchard-core | src/OrchardCore/OrchardCore.OpenId.Core/YesSql/Stores/OpenIdTokenStore.cs:41 | missing | - | 1 | 1 |
| 20 | UserStore | asset:database | orchard-core | src/OrchardCore/OrchardCore.Users.Core/Services/UserStore.cs:112 | missing | - | 1 | 1 |

25 components block 42 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not named at the flow's lines (overlapping them, or in the same file within 5 lines) by a predicted flow, an occurrence or a data item, over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

Of 164 (gold flow, category) pairs, 78 are named by the flow layer, 66 by the occurrence layer and 66 by the data-item layer (a pair can be named by several); 52 are named by the flow layer alone.

10 of 134 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:EmailAddress | 8 | 5 | 4 | 4 | 3 |
| pd:UID | 7 | 7 | 6 | 1 | 0 |
| dpx:SessionToken | 7 | 1 | 4 | 3 | 0 |
| pd:Communication | 5 | 5 | 5 | 0 | 0 |
| pd:PhysicalAddress | 4 | 3 | 1 | 3 | 2 |
| pd:SocialMediaCommunication | 3 | 3 | 3 | 0 | 0 |
| pd:Password | 3 | 1 | 2 | 1 | 2 |
| dpx:AccessToken | 2 | 2 | 1 | 1 | 0 |
| pd:Name | 2 | 2 | 1 | 1 | 1 |
| pd:TelephoneNumber | 2 | 2 | 2 | 0 | 2 |
| dpx:ClientSecret | 1 | 1 | 1 | 0 | 0 |
| pd:Transaction | 1 | 1 | 1 | 0 | 0 |
| pd:PaymentCard | 1 | 0 | 1 | 0 | 0 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| no_flow_at_location: data_transfer | 25 | 19 | 24 | data_transfer (49) | - |
| same_identity_endpoint_key_or_vendor_differs | 8 | 2 | 0 | api_call (4), data_transfer (4) | flow-controls/timeout (7), flow-controls/tls (7), payload-category/message-text (7) |
| other_identity_at_location: asset:database->asset:database instead of asset:auth_service->asset:auth_service | 7 | 7 | 0 | data_transfer (5), database_query (2) | - |
| categories_differ: predicted none | 5 | 0 | 0 | data_transfer (3), api_call (2) | flow-controls/tls (4), flow-controls/timeout (2), flow-authentication/api-key (2) |
| no_flow_at_location: api_call | 3 | 3 | 6 | api_call (9) | - |
| categories_differ: predicted lacks pd:UID | 3 | 0 | 0 | data_transfer (2), api_call (1) | flow-controls/tls (3), payload-category/message-text (2), payload-category/message-endpoint (2) |
| other_identity_at_location: asset:database->asset:database instead of asset:service->asset:service | 3 | 3 | 0 | data_transfer (3) | - |
| other_identity_at_location: asset:service->third_party:saas_service instead of asset:service->third_party:messaging | 3 | 1 | 0 | data_transfer (3) | data-category/access-token (3), detector-signals/py-property-decorator (3), flow-authentication/bearer (3) |
| same_identity_other_lines | 3 | 3 | 0 | data_transfer (2), database_query (1) | - |
| categories_differ: predicted lacks pd:TelephoneNumber | 1 | 0 | 0 | data_transfer (1) | detector-signals/python-string-method (1), flow-controls/tls (1), payload-category/message-endpoint (1) |
| categories_differ: predicted lacks pd:Transaction | 1 | 0 | 0 | api_call (1) | detector-signals/py-env-read-call (1), flow-controls/timeout (1), flow-controls/tls (1) |
| categories_differ: predicted lacks pd:UID, pd:Name | 1 | 0 | 0 | data_transfer (1) | data-category/email-address (1), flow-controls/tls (1), third-party-services/stripe-url-host (1) |
| other_identity_at_location: asset:api->asset:auth_service instead of asset:auth_service->asset:auth_service | 1 | 1 | 0 | data_transfer (1) | auth-libraries/typescript-token-middleware-content (1), data-category/access-token (1), data-category/session-token (1) |
| other_identity_at_location: asset:service->asset:auth_service instead of asset:database->asset:database | 1 | 1 | 0 | data_transfer (1) | data-category/password (1), flow-structure/password-verification (1) |
| other_identity_at_location: asset:service->third_party:saas_service instead of third_party:saas_service->third_party:saas_service | 1 | 1 | 0 | api_call (1) | data-category/email-address (1), data-category/social-security-number (1), data-category/telephone-number (1) |

## Matched flows to check

Of 26 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 8 |
| `gold_has_no_categories` | 3 |
| `flow_type_ancestor` | 13 |
| `scanner_flow_covers_many_gold` | 4 |
| `categories_not_evidenced_by_data` | 19 |
| `broad_scanner_flow` | 1 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `overlaps_missed_gold` | 21 |
| `overlaps_unscored_gold` | 1 |
| `endpoint_not_in_gold` | 3 |

| Packet | Total | overlaps_missed_gold | overlaps_unscored_gold | endpoint_not_in_gold |
| --- | ---: | ---: | ---: | ---: |
| easy-school | 1 | 0 | 1 | 0 |
| jarviscore | 3 | 3 | 0 | 0 |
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
| data-category/email-address | 4 |
| data-category/access-token | 3 |
| detector-signals/py-env-read-call | 3 |
| flow-authentication/bearer | 3 |
| flow-authentication/api-key | 2 |
| flow-controls/timeout | 2 |
| data-category/physical-address | 1 |
| detector-signals/python-string-method | 1 |
| flow-controls/tls | 1 |
| payload-category/compound-email | 1 |
| third-party-routes/google-api-drive | 1 |
| third-party-routes/google-api-gmail | 1 |

## How to read this

- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.
- Data is tested at the flow's evidence lines (overlapping, or in the same file within 5 lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences, data items and the categories carried by predicted flows at those lines, by exact category or (for occurrences and data items) a more specific child. The data step counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15); each found category reports which layer named it. A wrong category needs an occurrence or data item on the very lines.
- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.
- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.

