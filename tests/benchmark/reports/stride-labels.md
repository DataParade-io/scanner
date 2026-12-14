# STRIDE label report

Version `stride-report/1`. Review states counted: proposed, accepted. A label is a hit when the scanner gives the element and category the labelled status. Recall is hits over labels; precision is hits over labels where the scanner decided a status. Labels are definite cases only, not exhaustive, so scanner decisions without a label are listed, not scored.

| Packet | Labels | Hits | Recall | Decided | Precision | Element missing | Category not applied | Left unknown | Wrong status | Unlabeled decisions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chatwoot | 42 | 13 | 31.0% | 17 | 76.5% | 25 | 0 | 0 | 4 | 32 |
| directus | 4 | 2 | 50.0% | 2 | 100.0% | 2 | 0 | 0 | 0 | 5 |
| juice-shop | 9 | 7 | 77.8% | 7 | 100.0% | 0 | 0 | 2 | 0 | 1 |
| marketmenow | 16 | 4 | 25.0% | 4 | 100.0% | 12 | 0 | 0 | 0 | 8 |
| scanner-fixtures | 25 | 7 | 28.0% | 7 | 100.0% | 18 | 0 | 0 | 0 | 18 |
| **All** | 96 | 33 | 34.4% | 37 | 89.2% | 57 | 0 | 2 | 4 | 64 |

## By category

| Category | Labels | Hits | Recall |
| --- | ---: | ---: | ---: |
| S | 30 | 25 | 83.3% |
| T | 25 | 2 | 8.0% |
| I | 26 | 2 | 7.7% |
| D | 14 | 3 | 21.4% |
| E | 1 | 1 | 100.0% |

## Labels per packet

### chatwoot

- hit `chatwoot-rack-attack-ip-throttle-D` D expected mitigated, scanner mitigated
- hit `chatwoot-rack-attack-login-throttle-S` S expected mitigated, scanner mitigated
- hit `chatwoot-rack-attack-ip-throttle-application-D` D expected mitigated, scanner mitigated
- hit `chatwoot-chatwoot-entity-S` S expected mitigated, scanner mitigated (scanner evidence in another file)
- miss `chatwoot-chatwoot-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-chatwoot-I` I expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-cloudflare-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-cloudflare-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-cloudflare-I` I expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-freshdesk-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-freshdesk-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-freshdesk-I` I expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-freshdesk-D` D expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-intercom-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-intercom-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-intercom-I` I expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-google_favicon-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-google_favicon-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-google_favicon-I` I expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-google_favicon-D` D expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-gravatar-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-gravatar-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-gravatar-I` I expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-gravatar-D` D expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-hcaptcha-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-hcaptcha-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-hcaptcha-I` I expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-instagram-entity-S` S expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `chatwoot-notion-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-notion-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-notion-I` I expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-telegram-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-telegram-I` I expected mitigated, scanner no element/category (element_missing)
- hit `chatwoot-tiktok-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-bandwidth-entity-S` S expected open, scanner mitigated (wrong_status)
- miss `chatwoot-bandwidth-T` T expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-bandwidth-I` I expected mitigated, scanner no element/category (element_missing)
- miss `chatwoot-360dialog-entity-S` S expected open, scanner mitigated (wrong_status)
- miss `chatwoot-microsoft-entity-S` S expected open, scanner mitigated (wrong_status)
- miss `chatwoot-microsoft-T` T expected open, scanner no element/category (element_missing)
- miss `chatwoot-microsoft-I` I expected open, scanner no element/category (element_missing)
- miss `chatwoot-twitter-entity-S` S expected open, scanner mitigated (wrong_status)
- unlabeled: scanner says `third_party:amplitude` S mitigated
- unlabeled: scanner says `third_party:facebook_pixel` S mitigated
- unlabeled: scanner says `third_party:firebase` S mitigated
- unlabeled: scanner says `third_party:github` S mitigated
- unlabeled: scanner says `third_party:goo` S mitigated
- unlabeled: scanner says `third_party:google_analytics` S mitigated
- unlabeled: scanner says `third_party:hotjar` S mitigated
- unlabeled: scanner says `third_party:line` S mitigated
- unlabeled: scanner says `third_party:maxmind` S mitigated
- unlabeled: scanner says `third_party:microsoft_clarity` S mitigated
- unlabeled: scanner says `third_party:noshow` S mitigated
- unlabeled: scanner says `third_party:openai` S mitigated
- unlabeled: scanner says `third_party:openrouter` S mitigated
- unlabeled: scanner says `third_party:plausible` S mitigated
- unlabeled: scanner says `third_party:shopify` S mitigated
- unlabeled: scanner says `third_party:siv` S mitigated
- unlabeled: scanner says `third_party:telegram` S mitigated
- unlabeled: scanner says `flow:asset:service->third_party:analytics` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:analytics` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` D mitigated
- unlabeled: scanner says `flow:asset:service->third_party:cloud_provider` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:cloud_provider` I mitigated
- unlabeled: scanner says `flow:asset:service->asset:auth_service` T mitigated
- unlabeled: scanner says `flow:asset:service->asset:auth_service` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:crm` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:crm` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:messaging` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:messaging` I mitigated

### directus

- hit `directus-login-otp-S` S expected mitigated, scanner mitigated
- hit `directus-vercel-entity-S` S expected mitigated, scanner mitigated
- miss `directus-vercel-T` T expected mitigated, scanner no element/category (element_missing)
- miss `directus-vercel-I` I expected mitigated, scanner no element/category (element_missing)
- unlabeled: scanner says `third_party:google_ai` S mitigated
- unlabeled: scanner says `flow:asset:api->third_party:ai_provider` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:ai_provider` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:cloud_provider` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:cloud_provider` I mitigated

### juice-shop

- hit `juice-shop-login-sqli-T` T expected open, scanner open
- hit `juice-shop-basket-idor-E` E expected open, scanner open
- hit `juice-shop-search-union-sqli-I` I expected open, scanner open (scanner evidence in another file)
- hit `juice-shop-reviews-nosql-dos-D` D expected open, scanner open (scanner evidence in another file)
- hit `juice-shop-default-admin-password-S` S expected open, scanner open
- hit `juice-shop-reviews-nosql-update-T` T expected open, scanner open
- hit `juice-shop-orders-nosql-exfil-I` I expected open, scanner open
- miss `juice-shop-change-password-no-current-S` S expected open, scanner unknown (left_unknown)
- miss `juice-shop-current-user-hash-leak-I` I expected open, scanner unknown (left_unknown)
- unlabeled: scanner says `flow:asset:api->asset:api` D mitigated

### marketmenow

- miss `marketmenow-linkedin-T` T expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-reddit-T` T expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-linkedin-I` I expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-reddit-I` I expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-linkedin-D` D expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-reddit-D` D expected mitigated, scanner no element/category (element_missing)
- hit `marketmenow-facebook_graph-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-instagram-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-linkedin-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-reddit-entity-S` S expected mitigated, scanner mitigated
- miss `marketmenow-instagram-T` T expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-instagram-I` I expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-instagram-D` D expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-facebook_graph-T` T expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-facebook_graph-I` I expected mitigated, scanner no element/category (element_missing)
- miss `marketmenow-facebook_graph-D` D expected mitigated, scanner no element/category (element_missing)
- unlabeled: scanner says `third_party:figma` S mitigated
- unlabeled: scanner says `third_party:openai` S mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` D mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` D mitigated

### scanner-fixtures

- miss `scanner-fixtures-meta_conversions_api-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-meta_conversions_api-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-meta_conversions_api-D` D expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-google_analytics-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-google_analytics-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-google_analytics-D` D expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-telegram-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-telegram-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-telegram-D` D expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-crisp-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-crisp-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-cerebras-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-cerebras-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-openrouter-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-openrouter-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-shopify-T` T expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-shopify-I` I expected mitigated, scanner no element/category (element_missing)
- miss `scanner-fixtures-make-D` D expected mitigated, scanner no element/category (element_missing)
- hit `scanner-fixtures-meta_conversions_api-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-google_analytics-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-telegram-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-crisp-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-cerebras-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-openrouter-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-shopify-entity-S` S expected mitigated, scanner mitigated (scanner evidence in another file)
- unlabeled: scanner says `third_party:arize_phoenix` S mitigated
- unlabeled: scanner says `third_party:firecrawl` S mitigated
- unlabeled: scanner says `third_party:make` S mitigated
- unlabeled: scanner says `third_party:perplexity` S mitigated
- unlabeled: scanner says `flow:asset:service->third_party:monitoring` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:monitoring` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:analytics` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:analytics` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:analytics` D mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:saas_service` D mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:ai_provider` D mitigated
- unlabeled: scanner says `flow:asset:service->third_party:messaging` T mitigated
- unlabeled: scanner says `flow:asset:service->third_party:messaging` I mitigated
- unlabeled: scanner says `flow:asset:service->third_party:messaging` D mitigated
