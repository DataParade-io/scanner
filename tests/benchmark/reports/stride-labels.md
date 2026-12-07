# STRIDE label report

Version `stride-report/1`. Review states counted: proposed, accepted. A label is a hit when the scanner gives the element and category the labelled status. Recall is hits over labels; precision is hits over labels where the scanner decided a status. Labels are definite cases only, not exhaustive, so scanner decisions without a label are listed, not scored.

| Packet | Labels | Hits | Recall | Decided | Precision | Element missing | Category not applied | Left unknown | Wrong status | Unlabeled decisions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chatwoot | 2 | 0 | 0.0% | 0 | n/a | 0 | 0 | 2 | 0 | 20 |
| directus | 1 | 0 | 0.0% | 0 | n/a | 0 | 0 | 1 | 0 | 3 |
| juice-shop | 9 | 0 | 0.0% | 0 | n/a | 0 | 0 | 9 | 0 | 1 |
| marketmenow | 6 | 4 | 66.7% | 4 | 100.0% | 0 | 0 | 2 | 0 | 13 |
| scanner-fixtures | 18 | 18 | 100.0% | 18 | 100.0% | 0 | 0 | 0 | 0 | 22 |
| **All** | 36 | 22 | 61.1% | 22 | 100.0% | 0 | 0 | 14 | 0 | 59 |

## By category

| Category | Labels | Hits | Recall |
| --- | ---: | ---: | ---: |
| S | 4 | 0 | 0.0% |
| T | 11 | 9 | 81.8% |
| I | 12 | 9 | 75.0% |
| D | 8 | 4 | 50.0% |
| E | 1 | 0 | 0.0% |

## Labels per packet

### chatwoot

- miss `chatwoot-rack-attack-ip-throttle-D` D expected mitigated, scanner unknown (left_unknown)
- miss `chatwoot-rack-attack-login-throttle-S` S expected mitigated, scanner unknown (left_unknown)
- unlabeled: scanner says `third_party:chatwoot` S mitigated
- unlabeled: scanner says `third_party:github` S mitigated
- unlabeled: scanner says `third_party:goo` S mitigated
- unlabeled: scanner says `third_party:hcaptcha` S mitigated
- unlabeled: scanner says `third_party:noshow` S mitigated
- unlabeled: scanner says `third_party:siv` S mitigated
- unlabeled: scanner says `flow:asset:application->asset:auth_service` T mitigated
- unlabeled: scanner says `flow:asset:application->asset:auth_service` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:hcaptcha` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:hcaptcha` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:chatwoot` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:chatwoot` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:github` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:github` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:goo` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:goo` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:noshow` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:noshow` I mitigated
- unlabeled: scanner says `flow:asset:api->third_party:siv` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:siv` I mitigated

### directus

- miss `directus-login-otp-S` S expected mitigated, scanner unknown (left_unknown)
- unlabeled: scanner says `third_party:google_ai` S mitigated
- unlabeled: scanner says `flow:asset:api->third_party:google_ai` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:google_ai` I mitigated

### juice-shop

- miss `juice-shop-login-sqli-T` T expected open, scanner unknown (left_unknown)
- miss `juice-shop-basket-idor-E` E expected open, scanner unknown (left_unknown)
- miss `juice-shop-search-union-sqli-I` I expected open, scanner unknown (left_unknown)
- miss `juice-shop-reviews-nosql-dos-D` D expected open, scanner unknown (left_unknown)
- miss `juice-shop-default-admin-password-S` S expected open, scanner unknown (left_unknown)
- miss `juice-shop-reviews-nosql-update-T` T expected open, scanner unknown (left_unknown)
- miss `juice-shop-orders-nosql-exfil-I` I expected open, scanner unknown (left_unknown)
- miss `juice-shop-change-password-no-current-S` S expected open, scanner unknown (left_unknown)
- miss `juice-shop-current-user-hash-leak-I` I expected open, scanner unknown (left_unknown)
- unlabeled: scanner says `flow:asset:api->asset:api` D mitigated

### marketmenow

- hit `marketmenow-linkedin-T` T expected mitigated, scanner mitigated
- hit `marketmenow-reddit-T` T expected mitigated, scanner mitigated
- hit `marketmenow-linkedin-I` I expected mitigated, scanner mitigated
- hit `marketmenow-reddit-I` I expected mitigated, scanner mitigated
- miss `marketmenow-linkedin-D` D expected mitigated, scanner unknown (left_unknown)
- miss `marketmenow-reddit-D` D expected mitigated, scanner unknown (left_unknown)
- unlabeled: scanner says `third_party:facebook_graph` S mitigated
- unlabeled: scanner says `third_party:figma` S mitigated
- unlabeled: scanner says `third_party:instagram` S mitigated
- unlabeled: scanner says `third_party:linkedin` S mitigated
- unlabeled: scanner says `third_party:reddit` S mitigated
- unlabeled: scanner says `flow:asset:application->third_party:openai` D mitigated
- unlabeled: scanner says `flow:asset:application->third_party:facebook_graph` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:facebook_graph` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:figma` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:figma` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:figma` D mitigated
- unlabeled: scanner says `flow:asset:application->third_party:instagram` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:instagram` I mitigated

### scanner-fixtures

- hit `scanner-fixtures-meta_conversions_api-T` T expected mitigated, scanner mitigated
- hit `scanner-fixtures-meta_conversions_api-I` I expected mitigated, scanner mitigated
- hit `scanner-fixtures-meta_conversions_api-D` D expected mitigated, scanner mitigated
- hit `scanner-fixtures-google_analytics-T` T expected mitigated, scanner mitigated
- hit `scanner-fixtures-google_analytics-I` I expected mitigated, scanner mitigated
- hit `scanner-fixtures-google_analytics-D` D expected mitigated, scanner mitigated
- hit `scanner-fixtures-telegram-T` T expected mitigated, scanner mitigated
- hit `scanner-fixtures-telegram-I` I expected mitigated, scanner mitigated
- hit `scanner-fixtures-telegram-D` D expected mitigated, scanner mitigated
- hit `scanner-fixtures-crisp-T` T expected mitigated, scanner mitigated
- hit `scanner-fixtures-crisp-I` I expected mitigated, scanner mitigated
- hit `scanner-fixtures-cerebras-T` T expected mitigated, scanner mitigated
- hit `scanner-fixtures-cerebras-I` I expected mitigated, scanner mitigated
- hit `scanner-fixtures-openrouter-T` T expected mitigated, scanner mitigated
- hit `scanner-fixtures-openrouter-I` I expected mitigated, scanner mitigated
- hit `scanner-fixtures-shopify-T` T expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `scanner-fixtures-shopify-I` I expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `scanner-fixtures-make-D` D expected mitigated, scanner mitigated
- unlabeled: scanner says `third_party:arize_phoenix` S mitigated
- unlabeled: scanner says `third_party:cerebras` S mitigated
- unlabeled: scanner says `third_party:crisp` S mitigated
- unlabeled: scanner says `third_party:firecrawl` S mitigated
- unlabeled: scanner says `third_party:google_analytics` S mitigated
- unlabeled: scanner says `third_party:make` S mitigated
- unlabeled: scanner says `third_party:meta_conversions_api` S mitigated
- unlabeled: scanner says `third_party:openrouter` S mitigated
- unlabeled: scanner says `third_party:perplexity` S mitigated
- unlabeled: scanner says `third_party:shopify` S mitigated
- unlabeled: scanner says `third_party:telegram` S mitigated
- unlabeled: scanner says `flow:asset:application->third_party:arize_phoenix` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:arize_phoenix` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:make` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:make` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:perplexity` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:perplexity` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:perplexity` D mitigated
- unlabeled: scanner says `flow:asset:application->third_party:shopify` D mitigated
- unlabeled: scanner says `flow:asset:application->third_party:firecrawl` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:firecrawl` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:firecrawl` D mitigated
