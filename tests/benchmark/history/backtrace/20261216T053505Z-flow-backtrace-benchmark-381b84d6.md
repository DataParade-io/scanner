# Flow backward trace: benchmark

Scanner commit `381b84d6`, 2026-12-16T05:35:05.004Z. Schema `flow-backtrace/1`.

**148 gold flows, 43 matched (29.1%), 105 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 28.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 32 | 30.5% | no predicted component for the gold source |
| `source_identity` | 4 | 3.8% | a predicted component for the source, with another identity |
| `sink_missing` | 2 | 1.9% | no predicted component for the gold sink |
| `data_missing` | 17 | 16.2% | a gold category is named by no flow, data item or occurrence at the flow's lines |
| `data_wrong_category` | 5 | 4.8% | the lines hold data items or occurrences, but under other categories, and no flow there carries the category |
| `link_missing` | 38 | 36.2% | endpoints and data are there, no predicted flow between them at the lines |
| `link_wrong_categories` | 1 | 1.0% | a predicted flow with the right endpoints lacks a gold category |
| `scorer_or_label` | 6 | 5.7% | everything is present and the flow still did not match (assignment, endpoint key or vendor) |

## Flow funnel

Flow funnel (compass metrics; the strict match stays the headline). Stages are cumulative: a flow counts at a stage only if it passed the earlier ones. The strict match is the last gold stage.

Gold flows (148):

| Stage | Flows | Share |
| --- | ---: | ---: |
| source endpoint found | 112 | 75.7% |
| destination endpoint found | 110 | 74.3% |
| linked (a predicted flow between them, any location) | 92 | 62.2% |
| located (that flow is at the gold lines) | 67 | 45.3% |
| right data (every gold category carried) | 50 | 33.8% |
| full match (strict scorer match) | 43 | 29.1% |

Category recall (partial credit): mean share of gold categories carried is 36.7% over all gold flows and 81.1% over the located flows; 50 located flows carry every gold category.

Predicted flows in fully labelled scopes (71, matched flows plus in-scope false positives):

| Stage | Flows | Share |
| --- | ---: | ---: |
| endpoints in gold (a gold flow has this source and target) | 64 | 90.1% |
| located at gold (that gold flow is at these lines) | 63 | 88.7% |
| right data (carries every category of that gold flow) | 46 | 64.8% |
| full match (strict scorer match) | 43 | 60.6% |

Category precision: mean share of a predicted flow's categories that its gold flow has is 67.6% over all predicted flows and 76.1% over the located ones.

## By packet

| Packet | Gold | Matched | source_missing | source_identity | sink_missing | data_missing | data_wrong_category | link_missing | link_wrong_categories | scorer_or_label |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| directus | 4 | 1 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| discourse | 6 | 3 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| drupal | 2 | 0 | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| ghost | 6 | 0 | 6 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| jarviscore | 23 | 20 | 0 | 0 | 0 | 1 | 2 | 0 | 0 | 0 |
| magento | 13 | 1 | 0 | 0 | 0 | 2 | 1 | 9 | 0 | 0 |
| marketmenow | 4 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 0 |
| nopcommerce | 4 | 0 | 3 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| omni-ai-automation | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 | 5 |
| orchard-core | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| pocketbase | 6 | 2 | 2 | 0 | 0 | 1 | 0 | 1 | 0 | 0 |
| redmine | 11 | 0 | 6 | 4 | 0 | 1 | 0 | 0 | 0 | 0 |
| scanner-fixtures | 9 | 7 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 |
| scanner-fixtures-cross-file | 6 | 4 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 |
| scanner-fixtures-kwargs | 3 | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 1 | 0 |
| scanner-fixtures-passthrough | 2 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-sdk-names | 4 | 1 | 0 | 0 | 0 | 2 | 1 | 0 | 0 | 0 |
| scanner-fixtures-typescript | 4 | 1 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| spree | 4 | 0 | 3 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| strapi | 5 | 0 | 3 | 0 | 0 | 0 | 0 | 2 | 0 | 0 |
| vapor | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| vgs-django | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| wordpress | 17 | 0 | 0 | 0 | 1 | 0 | 1 | 15 | 0 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | Token | asset:auth_service | redmine | app/models/token.rb:39 | missing | - | 4 | 4 |
| 2 | (type level) | asset:service | scanner-fixtures-typescript | raw-http-integrations/typescript/src/recordsApi.ts:11 | missing | - | 3 | 3 |
| 3 | (type level) | asset:database | spree | spree/core/app/models/spree/order.rb:1113 | missing | - | 3 | 3 |
| 4 | PaymentsService | asset:service | ghost | ghost/core/core/server/services/members/members-api/services/payments-service.js:147 | missing | - | 2 | 2 |
| 5 | UserService | asset:auth_service | orchard-core | src/OrchardCore/OrchardCore.Users.Core/Services/UserService.cs:14 | missing | - | 2 | 2 |
| 6 | Record | asset:auth_service | pocketbase | core/record_model_auth.go:75 | missing | - | 2 | 2 |
| 7 | User | asset:auth_service | redmine | app/models/user.rb:222 | identity | actor:employee | 2 | 2 |
| 8 | AuthSource | asset:auth_service | redmine | app/models/auth_source.rb:102 | missing | - | 2 | 2 |
| 9 | LDAP | third_party:auth_provider | redmine | app/models/auth_source_ldap.rb:55 | identity | asset:auth_service | 2 | 2 |
| 10 | auth | asset:auth_service | strapi | packages/core/admin/server/src/services/auth.ts:87 | missing | - | 2 | 2 |
| 11 | User Authentication API | asset:api | drupal | core/modules/user/src/Controller/UserAuthenticationController.php:192 | missing | - | 1 | 1 |
| 12 | users | asset:database | drupal | core/modules/user/src/Entity/User.php:71 | missing | - | 1 | 1 |
| 13 | RouterController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/router-controller.js:1105 | missing | - | 1 | 1 |
| 14 | MemberController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/member-controller.js:69 | missing | - | 1 | 1 |
| 15 | authenticateMembersToken | asset:auth_service | ghost | ghost/core/core/server/services/auth/members/index.js:13 | missing | - | 1 | 1 |
| 16 | MemberRepository | asset:service | ghost | ghost/core/core/server/services/members/members-api/repositories/member-repository.js:381 | missing | - | 1 | 1 |
| 17 | CookieAuthenticationService | asset:auth_service | nopcommerce | src/Libraries/Nop.Services/Authentication/CookieAuthenticationService.cs:12 | missing | - | 1 | 1 |
| 18 | CustomerPassword | asset:database | nopcommerce | src/Libraries/Nop.Core/Domain/Customers/CustomerPassword.cs:6 | missing | - | 1 | 1 |
| 19 | Customer | asset:database | nopcommerce | src/Libraries/Nop.Services/Customers/CustomerService.cs:34 | missing | - | 1 | 1 |
| 20 | OpenIdTokenStore | asset:auth_service | orchard-core | src/OrchardCore/OrchardCore.OpenId.Core/YesSql/Stores/OpenIdTokenStore.cs:41 | missing | - | 1 | 1 |

25 components block 38 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not named at the flow's lines (overlapping them, or in the same file within 5 lines) by a predicted flow, an occurrence or a data item, over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

Of 194 (gold flow, category) pairs, 124 are named by the flow layer, 72 by the occurrence layer and 72 by the data-item layer (a pair can be named by several); 81 are named by the flow layer alone.

6 of 148 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:EmailAddress | 7 | 6 | 5 | 2 | 1 |
| pd:Communication | 6 | 6 | 6 | 0 | 0 |
| pd:UID | 6 | 2 | 5 | 1 | 1 |
| dpx:AccessToken | 5 | 4 | 4 | 1 | 0 |
| dpx:SessionToken | 5 | 1 | 5 | 0 | 0 |
| pd:SocialMediaCommunication | 3 | 3 | 3 | 0 | 0 |
| pd:Name | 3 | 2 | 1 | 2 | 1 |
| pd:Password | 2 | 1 | 2 | 0 | 2 |
| dpx:ClientSecret | 1 | 1 | 1 | 0 | 0 |
| pd:PhysicalAddress | 1 | 1 | 1 | 0 | 0 |
| pd:TelephoneNumber | 1 | 0 | 1 | 0 | 1 |
| pd:Username | 1 | 0 | 1 | 0 | 1 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| no_flow_at_location: data_transfer | 22 | 16 | 18 | data_transfer (40) | - |
| same_identity_endpoint_key_or_vendor_differs | 11 | 6 | 0 | data_transfer (6), api_call (5) | flow-controls/timeout (9), flow-controls/tls (9), payload-category/message-text (8) |
| categories_differ: predicted none | 7 | 1 | 0 | data_transfer (6), api_call (1) | flow-controls/tls (3), third-party-services/arize-phoenix-import (2), third-party-routes/shopify-storefront-mcp-hint (2) |
| other_identity_at_location: asset:database->asset:database instead of asset:auth_service->asset:auth_service | 7 | 7 | 0 | data_transfer (7) | - |
| other_identity_at_location: asset:service->third_party:saas_service instead of asset:service->third_party:messaging | 4 | 4 | 0 | data_transfer (4) | data-category/access-token (4), detector-signals/py-property-decorator (4), flow-controls/timeout (4) |
| other_identity_at_location: asset:auth_service->asset:database instead of asset:auth_service->asset:auth_service | 3 | 3 | 0 | data_transfer (3) | data-category/email-address (2), data-category/password (1), flow-structure/password-verification (1) |
| same_identity_other_lines | 2 | 2 | 1 | data_transfer (2), database_query (1) | data-category/email-address (1), data-category/password (1), flow-structure/password-verification (1) |
| other_identity_at_location: asset:service->asset:database instead of asset:service->asset:service | 2 | 2 | 0 | data_transfer (2) | data-category/email-address (2), data-category/password (2), data-category/physical-address (2) |
| no_flow_at_location: api_call | 1 | 1 | 1 | api_call (2) | - |
| categories_differ: predicted lacks pd:Communication | 1 | 0 | 0 | data_transfer (1) | flow-controls/tls (1), payload-category/person-key (1), third-party-services/linkedin-url-host (1) |
| categories_differ: predicted lacks pd:EmailAddress | 1 | 0 | 0 | data_transfer (1) | - |
| categories_differ: predicted lacks pd:Name | 1 | 0 | 0 | data_transfer (1) | data-category/email-address (1), flow-controls/tls (1), third-party-services/stripe-url-host (1) |
| categories_differ: predicted lacks pd:Name, pd:Communication | 1 | 0 | 0 | api_call (1) | data-category/email-address (1), data-category/telephone-number (1), detector-signals/py-env-read-call (1) |
| categories_differ: predicted lacks pd:UID | 1 | 0 | 0 | data_transfer (1) | flow-controls/tls (1), third-party-services/linkedin-url-host (1) |
| other_identity_at_location: asset:api->asset:auth_service instead of asset:auth_service->asset:auth_service | 1 | 1 | 0 | data_transfer (1) | auth-libraries/typescript-token-middleware-content (1), data-category/access-token (1), data-category/session-token (1) |

## Matched flows to check

Of 43 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 4 |
| `gold_has_no_categories` | 7 |
| `flow_type_ancestor` | 29 |
| `scanner_flow_covers_many_gold` | 4 |
| `categories_not_evidenced_by_data` | 33 |
| `broad_scanner_flow` | 4 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `overlaps_missed_gold` | 24 |
| `overlaps_unscored_gold` | 1 |
| `endpoint_not_in_gold` | 3 |

| Packet | Total | overlaps_missed_gold | overlaps_unscored_gold | endpoint_not_in_gold |
| --- | ---: | ---: | ---: | ---: |
| easy-school | 1 | 0 | 1 | 0 |
| jarviscore | 3 | 3 | 0 | 0 |
| keycloak | 3 | 0 | 0 | 3 |
| marketmenow | 5 | 5 | 0 | 0 |
| omni-ai-automation | 4 | 4 | 0 | 0 |
| scanner-fixtures | 2 | 2 | 0 | 0 |
| scanner-fixtures-cross-file | 2 | 2 | 0 | 0 |
| scanner-fixtures-kwargs | 2 | 2 | 0 | 0 |
| scanner-fixtures-sdk-names | 3 | 3 | 0 | 0 |
| scanner-fixtures-typescript | 3 | 3 | 0 | 0 |

Rules behind the false positives (first rule of the flow):

| Rule | Flows |
| --- | ---: |
| data-category/access-token | 5 |
| data-category/email-address | 5 |
| flow-controls/timeout | 5 |
| flow-controls/tls | 2 |
| data-category/physical-address | 1 |
| detector-signals/py-env-read-call | 1 |
| flow-authentication/api-key | 1 |
| flow-authentication/bearer | 1 |
| payload-category/compound-email | 1 |
| third-party-routes/google-api-drive | 1 |
| third-party-routes/google-api-gmail | 1 |
| third-party-routes/shopify-storefront-mcp-hint | 1 |
| third-party-services/arize-phoenix-import | 1 |

## How to read this

- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.
- Data is tested at the flow's evidence lines (overlapping, or in the same file within 5 lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences, data items and the categories carried by predicted flows at those lines, by exact category or (for occurrences and data items) a more specific child. The data step counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15); each found category reports which layer named it. A wrong category needs an occurrence or data item on the very lines.
- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.
- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.

