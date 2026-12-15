# Flow backward trace: benchmark

Scanner commit `43557ead`, 2026-12-15T03:35:32.415Z. Schema `flow-backtrace/1`.

**200 gold flows, 11 matched (5.5%), 189 missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: 658.

## Missed flows by first break

| First break | Flows | Share of missed | Meaning |
| --- | ---: | ---: | --- |
| `source_missing` | 57 | 30.2% | no predicted component for the gold source |
| `source_identity` | 6 | 3.2% | a predicted component for the source, with another identity |
| `data_missing` | 48 | 25.4% | a gold category has no data item or occurrence at the flow's lines |
| `data_wrong_category` | 8 | 4.2% | the lines hold data items, but under other categories |
| `link_missing` | 67 | 35.4% | endpoints and data are there, no predicted flow between them at the lines |
| `link_wrong_categories` | 1 | 0.5% | a predicted flow with the right endpoints lacks a gold category |
| `scorer_or_label` | 2 | 1.1% | everything is present and the flow still did not match (assignment, endpoint key or vendor) |

## By packet

| Packet | Gold | Matched | source_missing | source_identity | data_missing | data_wrong_category | link_missing | link_wrong_categories | scorer_or_label |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| directus | 6 | 2 | 1 | 0 | 1 | 0 | 1 | 0 | 1 |
| discourse | 16 | 5 | 1 | 1 | 1 | 0 | 7 | 0 | 1 |
| drupal | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| easy-school | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| ghost | 7 | 0 | 7 | 0 | 0 | 0 | 0 | 0 | 0 |
| gitea | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| hyperswitch-vault | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| jarviscore | 4 | 0 | 0 | 0 | 3 | 1 | 0 | 0 | 0 |
| keycloak | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| magento | 42 | 2 | 0 | 0 | 4 | 0 | 36 | 0 | 0 |
| marketmenow | 4 | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 0 |
| medusa | 12 | 0 | 9 | 1 | 1 | 0 | 1 | 0 | 0 |
| medusa-customer | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| nopcommerce | 9 | 0 | 8 | 0 | 0 | 0 | 1 | 0 | 0 |
| omni-ai-automation | 6 | 0 | 0 | 0 | 6 | 0 | 0 | 0 | 0 |
| orchard-core | 3 | 0 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| pocketbase | 7 | 1 | 2 | 0 | 2 | 0 | 2 | 0 | 0 |
| posthog-user | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| redmine | 12 | 0 | 7 | 4 | 1 | 0 | 0 | 0 | 0 |
| saleor | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| scanner-fixtures | 9 | 0 | 0 | 0 | 8 | 0 | 0 | 1 | 0 |
| scanner-fixtures-cross-file | 6 | 0 | 0 | 0 | 6 | 0 | 0 | 0 | 0 |
| scanner-fixtures-kwargs | 3 | 0 | 0 | 0 | 3 | 0 | 0 | 0 | 0 |
| scanner-fixtures-passthrough | 2 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 |
| scanner-fixtures-sdk-names | 4 | 0 | 0 | 0 | 3 | 1 | 0 | 0 | 0 |
| scanner-fixtures-typescript | 4 | 0 | 3 | 0 | 1 | 0 | 0 | 0 | 0 |
| spree | 9 | 0 | 7 | 0 | 2 | 0 | 0 | 0 | 0 |
| strapi | 7 | 0 | 3 | 0 | 0 | 0 | 4 | 0 | 0 |
| vapor | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| vgs-django | 2 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 |
| wordpress | 16 | 0 | 0 | 0 | 2 | 3 | 11 | 0 | 0 |

## Top 20 components that block gold flows

Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.

| # | Component | Identity | Packet | File:line | State | Predicted instead | Flows blocked | First break |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 1 | (type level) | asset:database | spree | spree/core/app/models/spree/order.rb:1113 | missing | - | 7 | 7 |
| 2 | (type level) | actor:customer | nopcommerce | src/Libraries/Nop.Services/Customers/CustomerRegistrationService.cs:140 | missing | - | 6 | 6 |
| 3 | Token | asset:auth_service | redmine | app/models/token.rb:39 | missing | - | 4 | 4 |
| 4 | PaymentsService | asset:service | ghost | ghost/core/core/server/services/members/members-api/services/payments-service.js:147 | missing | - | 3 | 3 |
| 5 | (type level) | asset:service | scanner-fixtures-typescript | raw-http-integrations/typescript/src/recordsApi.ts:11 | missing | - | 3 | 3 |
| 6 | User | asset:auth_service | redmine | app/models/user.rb:222 | identity | actor:employee | 2 | 2 |
| 7 | AuthSource | asset:auth_service | redmine | app/models/auth_source.rb:102 | missing | - | 2 | 2 |
| 8 | LDAP | third_party:auth_provider | redmine | app/models/auth_source_ldap.rb:55 | identity | asset:auth_service | 2 | 2 |
| 9 | auth | asset:auth_service | strapi | packages/core/admin/server/src/services/auth.ts:87 | missing | - | 2 | 2 |
| 10 | UsersService | asset:service | directus | api/src/services/users.ts:42 | missing | - | 1 | 1 |
| 11 | EmailToken | asset:auth_service | discourse | app/models/email_token.rb:3 | missing | - | 1 | 1 |
| 12 | SendGrid | third_party:email_provider | discourse | config/routes.rb:38 | identity | asset:api | 1 | 1 |
| 13 | User Authentication API | asset:api | drupal | core/modules/user/src/Controller/UserAuthenticationController.php:192 | missing | - | 1 | 1 |
| 14 | users | asset:database | drupal | core/modules/user/src/Entity/User.php:71 | missing | - | 1 | 1 |
| 15 | RouterController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/router-controller.js:1105 | missing | - | 1 | 1 |
| 16 | MemberController | asset:api | ghost | ghost/core/core/server/services/members/members-api/controllers/member-controller.js:69 | missing | - | 1 | 1 |
| 17 | authenticateMembersToken | asset:auth_service | ghost | ghost/core/core/server/services/auth/members/index.js:13 | missing | - | 1 | 1 |
| 18 | MemberRepository | asset:service | ghost | ghost/core/core/server/services/members/members-api/repositories/member-repository.js:381 | missing | - | 1 | 1 |
| 19 | access_token | asset:database | gitea | models/auth/access_token.go:19 | missing | - | 1 | 1 |
| 20 | Locker | asset:database | hyperswitch-vault | src/routes/data/types.rs:197 | missing | - | 1 | 1 |

41 components block 63 gold flows in all; the table lists the first 20.

## Data categories that block flows

Gold categories not found as a data item or occurrence at the flow's lines (overlapping them, or in the same file within 5 lines), over missed flows. `First break` counts flows where the data step is the first break; `Elsewhere` counts failures where the category does exist in the same file farther away.

20 of 200 gold flows pass the data step only through items near the lines, none overlapping them.

| Category | Flows failed | First break | Missing | Wrong category | Elsewhere |
| --- | ---: | ---: | ---: | ---: | ---: |
| pd:Communication | 29 | 28 | 26 | 3 | 0 |
| pd:EmailAddress | 12 | 8 | 9 | 3 | 5 |
| dpx:SessionToken | 12 | 4 | 6 | 6 | 0 |
| dpx:AccessToken | 11 | 11 | 10 | 1 | 0 |
| pd:Password | 10 | 7 | 8 | 2 | 7 |
| pd:UID | 9 | 9 | 8 | 1 | 2 |
| pd:PhysicalAddress | 5 | 4 | 2 | 3 | 3 |
| pd:PaymentCard | 5 | 2 | 5 | 0 | 0 |
| pd:SocialMediaCommunication | 3 | 3 | 3 | 0 | 0 |
| pd:TelephoneNumber | 3 | 3 | 3 | 0 | 3 |
| pd:Name | 2 | 2 | 1 | 1 | 1 |
| dpx:ClientSecret | 1 | 1 | 1 | 0 | 0 |
| pd:DeviceBased | 1 | 1 | 1 | 0 | 0 |
| pd:IPAddress | 1 | 1 | 1 | 0 | 0 |
| pd:Transaction | 1 | 1 | 1 | 0 | 0 |

## Link mechanisms

What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).

| Mechanism | Flows | First break | Gated | Gold flow types | Rules of the predicted flow |
| --- | ---: | ---: | ---: | --- | --- |
| no_flow_at_location: data_transfer | 60 | 49 | 39 | data_transfer (99) | - |
| categories_differ: predicted none | 20 | 0 | 0 | data_transfer (15), api_call (5) | flow-controls/tls (17), flow-authentication/api-key (11), detector-signals/py-env-read-call (10) |
| same_identity_endpoint_key_or_vendor_differs | 8 | 0 | 0 | api_call (4), data_transfer (4) | flow-controls/timeout (7), flow-controls/tls (7), data-category/access-token (4) |
| same_identity_other_lines | 6 | 5 | 2 | data_transfer (5), database_query (2), api_call (1) | - |
| other_identity_at_location: asset:database->asset:database instead of asset:service->asset:service | 4 | 3 | 0 | data_transfer (4) | - |
| no_flow_at_location: api_call | 3 | 3 | 5 | api_call (8) | - |
| categories_differ: predicted lacks pd:EmailAddress | 3 | 1 | 0 | data_transfer (2), api_call (1) | data-category/session-token (3), detector-signals/py-env-read-call (3), third-party-routes/shopify-storefront-mcp-hint (3) |
| other_identity_at_location: asset:database->asset:database instead of asset:auth_service->asset:auth_service | 3 | 2 | 0 | data_transfer (2), database_query (1) | - |
| other_identity_at_location: asset:service->third_party:saas_service instead of asset:service->third_party:messaging | 3 | 0 | 0 | data_transfer (3) | data-category/access-token (3), detector-signals/py-property-decorator (3), flow-authentication/bearer (3) |
| assignment_blocked: a strict match exists and the one-to-one rule dropped it | 2 | 2 | 0 | data_transfer (2) | - |
| other_identity_at_location: asset:service->asset:database instead of asset:database->asset:database | 2 | 2 | 0 | database_query (2) | data-category/social-security-number (2), db-clients/python-django-model-class-creation (2), flow-protocol/sql-engine (2) |
| no_flow_at_location: database_query | 1 | 1 | 7 | database_query (8) | - |
| categories_differ: predicted lacks pd:Communication | 1 | 0 | 0 | api_call (1) | data-category/email-address (1), data-category/session-token (1), flow-controls/tls (1) |
| categories_differ: predicted lacks pd:IPAddress, pd:DeviceBased | 1 | 0 | 0 | api_call (1) | data-category/email-address (1), data-category/telephone-number (1), detector-signals/py-env-read-call (1) |
| categories_differ: predicted lacks pd:Transaction | 1 | 0 | 0 | api_call (1) | detector-signals/py-env-read-call (1), flow-controls/timeout (1), flow-controls/tls (1) |

## Matched flows to check

Of 11 matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):

| Flag | Matched flows |
| --- | ---: |
| `superset_categories` | 1 |
| `gold_has_no_categories` | 5 |
| `flow_type_ancestor` | 1 |
| `scanner_flow_covers_many_gold` | 2 |
| `categories_not_evidenced_by_data` | 3 |

## False positives

Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.

| Bucket | Flows |
| --- | ---: |
| `duplicate_of_matched_flow` | 4 |
| `overlaps_missed_gold` | 63 |
| `overlaps_unscored_gold` | 25 |
| `endpoint_not_in_gold` | 174 |
| `unlabelled_file` | 47 |
| `no_personal_data` | 261 |
| `unlabelled_location` | 84 |

| Packet | Total | duplicate_of_matched_flow | overlaps_missed_gold | overlaps_unscored_gold | endpoint_not_in_gold | unlabelled_file | no_personal_data | unlabelled_location |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| directus | 17 | 0 | 1 | 2 | 3 | 0 | 0 | 11 |
| discourse | 329 | 0 | 2 | 9 | 15 | 1 | 253 | 49 |
| drupal | 8 | 0 | 0 | 1 | 1 | 3 | 0 | 3 |
| easy-school | 3 | 0 | 1 | 0 | 0 | 0 | 0 | 2 |
| ghost | 14 | 0 | 0 | 1 | 13 | 0 | 0 | 0 |
| gitea | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| jarviscore | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| keycloak | 9 | 4 | 0 | 0 | 2 | 3 | 0 | 0 |
| magento | 48 | 0 | 0 | 4 | 0 | 30 | 2 | 12 |
| marketmenow | 7 | 0 | 4 | 0 | 2 | 0 | 0 | 1 |
| medusa | 3 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| omni-ai-automation | 7 | 0 | 4 | 0 | 0 | 0 | 1 | 2 |
| pocketbase | 6 | 0 | 2 | 2 | 1 | 1 | 0 | 0 |
| posthog-user | 12 | 0 | 0 | 1 | 3 | 0 | 5 | 3 |
| redmine | 45 | 0 | 2 | 2 | 41 | 0 | 0 | 0 |
| saleor | 9 | 0 | 1 | 0 | 8 | 0 | 0 | 0 |
| scanner-fixtures | 9 | 0 | 9 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-cross-file | 6 | 0 | 6 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-kwargs | 3 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-passthrough | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-sdk-names | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| scanner-fixtures-typescript | 5 | 0 | 5 | 0 | 0 | 0 | 0 | 0 |
| spree | 26 | 0 | 0 | 1 | 25 | 0 | 0 | 0 |
| strapi | 10 | 0 | 0 | 1 | 0 | 9 | 0 | 0 |
| vgs-django | 3 | 0 | 2 | 0 | 0 | 0 | 0 | 1 |
| wordpress | 68 | 0 | 8 | 1 | 59 | 0 | 0 | 0 |

Rules behind the false positives (first rule of the flow):

| Rule | Flows |
| --- | ---: |
| data-category/email-address | 13 |
| detector-signals/py-env-read-call | 11 |
| flow-authentication/bearer | 9 |
| data-category/access-token | 5 |
| data-category/session-token | 4 |
| flow-authentication/api-key | 3 |
| actor-signals/backend-admin-role | 2 |
| auth-libraries/ruby-devise-content | 2 |
| data-category/password | 2 |
| data-category/payment-card | 2 |
| detector-signals/python-string-method | 2 |
| flow-controls/timeout | 2 |
| flow-protocol/sql-engine | 2 |
| third-party-routes/llm-model-prefix-groq | 2 |
| actor-signals/rails-customer-model | 1 |

## How to read this

- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.
- Data is tested at the flow's evidence lines (overlapping, or in the same file within 5 lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences and data items, by exact category or a more specific child. A wrong category needs an item on the very lines. When the data step fails but a predicted flow between the endpoints already carries every gold category, the data step is marked bypassed and the break moves on.
- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.
- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.

