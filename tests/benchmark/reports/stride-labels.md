# STRIDE label report

Version `stride-report/1`. Review states counted: proposed, accepted. A label is a hit when the scanner gives the element and category the labelled status. Recall is hits over labels. Precision (labelled) is hits over labels where the scanner decided a status. Labels are definite cases only, not exhaustive, so a scanner decision without a label is unknown: the precision of all decisions lies between the bounds, where every unknown decision is wrong or right. Only components and flows with a location in the manifest scope are read, and internal hub flows are not scored.

| Packet | Labels | Hits | Recall | Decided | Precision (labelled) | Unlabeled decisions | Labelled share of decisions | Precision bounds | Element missing | Category not applied | Left unknown | Wrong status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chatwoot | 42 | 34 | 81.0% | 40 | 85.0% | 48 | 45.5% | 38.6% to 93.2% | 0 | 0 | 2 | 6 |
| directus | 4 | 4 | 100.0% | 4 | 100.0% | 3 | 57.1% | 57.1% to 100.0% | 0 | 0 | 0 | 0 |
| juice-shop | 9 | 7 | 77.8% | 7 | 100.0% | 0 | 100.0% | 100.0% to 100.0% | 0 | 0 | 2 | 0 |
| marketmenow | 16 | 16 | 100.0% | 16 | 100.0% | 0 | 100.0% | 100.0% to 100.0% | 0 | 0 | 0 | 0 |
| scanner-fixtures | 25 | 25 | 100.0% | 25 | 100.0% | 7 | 78.1% | 78.1% to 100.0% | 0 | 0 | 0 | 0 |
| **All** | 96 | 86 | 89.6% | 92 | 93.5% | 58 | 61.3% | 57.3% to 96.0% | 0 | 0 | 4 | 6 |

## By category

| Category | Labels | Hits | Recall |
| --- | ---: | ---: | ---: |
| S | 30 | 25 | 83.3% |
| T | 25 | 24 | 96.0% |
| I | 26 | 24 | 92.3% |
| D | 14 | 12 | 85.7% |
| E | 1 | 1 | 100.0% |

## Labels per packet

### chatwoot

- hit `chatwoot-rack-attack-ip-throttle-D` D expected mitigated, scanner mitigated
- hit `chatwoot-rack-attack-login-throttle-S` S expected mitigated, scanner mitigated
- hit `chatwoot-rack-attack-ip-throttle-application-D` D expected mitigated, scanner mitigated
- hit `chatwoot-chatwoot-entity-S` S expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `chatwoot-chatwoot-T` T expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `chatwoot-chatwoot-I` I expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `chatwoot-cloudflare-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-cloudflare-T` T expected mitigated, scanner mitigated
- hit `chatwoot-cloudflare-I` I expected mitigated, scanner mitigated
- hit `chatwoot-freshdesk-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-freshdesk-T` T expected mitigated, scanner mitigated
- hit `chatwoot-freshdesk-I` I expected mitigated, scanner mitigated
- hit `chatwoot-freshdesk-D` D expected mitigated, scanner mitigated
- hit `chatwoot-intercom-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-intercom-T` T expected mitigated, scanner mitigated
- hit `chatwoot-intercom-I` I expected mitigated, scanner mitigated
- hit `chatwoot-google_favicon-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-google_favicon-T` T expected mitigated, scanner mitigated
- hit `chatwoot-google_favicon-I` I expected mitigated, scanner mitigated
- miss `chatwoot-google_favicon-D` D expected mitigated, scanner unknown (left_unknown)
- hit `chatwoot-gravatar-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-gravatar-T` T expected mitigated, scanner mitigated
- hit `chatwoot-gravatar-I` I expected mitigated, scanner mitigated
- miss `chatwoot-gravatar-D` D expected mitigated, scanner unknown (left_unknown)
- hit `chatwoot-hcaptcha-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-hcaptcha-T` T expected mitigated, scanner mitigated
- hit `chatwoot-hcaptcha-I` I expected mitigated, scanner mitigated
- hit `chatwoot-instagram-entity-S` S expected mitigated, scanner mitigated (scanner evidence in another file)
- hit `chatwoot-notion-entity-S` S expected mitigated, scanner mitigated
- hit `chatwoot-notion-T` T expected mitigated, scanner mitigated
- hit `chatwoot-notion-I` I expected mitigated, scanner mitigated
- hit `chatwoot-telegram-T` T expected mitigated, scanner mitigated
- hit `chatwoot-telegram-I` I expected mitigated, scanner mitigated
- hit `chatwoot-tiktok-entity-S` S expected mitigated, scanner mitigated
- miss `chatwoot-bandwidth-entity-S` S expected open, scanner mitigated (wrong_status)
- hit `chatwoot-bandwidth-T` T expected mitigated, scanner mitigated
- hit `chatwoot-bandwidth-I` I expected mitigated, scanner mitigated
- miss `chatwoot-360dialog-entity-S` S expected open, scanner mitigated (wrong_status)
- miss `chatwoot-microsoft-entity-S` S expected open, scanner mitigated (wrong_status)
- miss `chatwoot-microsoft-T` T expected open, scanner mitigated (wrong_status)
- miss `chatwoot-microsoft-I` I expected open, scanner mitigated (wrong_status)
- miss `chatwoot-twitter-entity-S` S expected open, scanner mitigated (wrong_status)
- unlabeled: scanner says `third_party:amplitude` S mitigated
- unlabeled: scanner says `third_party:facebook_pixel` S mitigated
- unlabeled: scanner says `third_party:firebase` S mitigated
- unlabeled: scanner says `third_party:google_analytics` S mitigated
- unlabeled: scanner says `third_party:hotjar` S mitigated
- unlabeled: scanner says `third_party:line` S mitigated
- unlabeled: scanner says `third_party:maxmind` S mitigated
- unlabeled: scanner says `third_party:microsoft_clarity` S mitigated
- unlabeled: scanner says `third_party:openai` S mitigated
- unlabeled: scanner says `third_party:openrouter` S mitigated
- unlabeled: scanner says `third_party:plausible` S mitigated
- unlabeled: scanner says `third_party:shopify` S mitigated
- unlabeled: scanner says `third_party:telegram` S mitigated
- unlabeled: scanner says `flow:asset:application->third_party:amplitude` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:amplitude` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:360dialog` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:360dialog` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:facebook_graph` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:facebook_graph` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:facebook_pixel` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:facebook_pixel` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:firebase` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:firebase` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:google_analytics` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:google_analytics` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:hotjar` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:hotjar` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:instagram` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:instagram` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:line` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:line` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:maxmind` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:maxmind` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:microsoft_clarity` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:microsoft_clarity` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:openai` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:openai` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:openrouter` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:openrouter` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:plausible` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:plausible` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:shopify` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:shopify` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:shopify` D mitigated
- unlabeled: scanner says `flow:asset:application->third_party:tiktok` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:tiktok` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:twitter` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:twitter` I mitigated

### directus

- hit `directus-login-otp-S` S expected mitigated, scanner mitigated
- hit `directus-vercel-entity-S` S expected mitigated, scanner mitigated
- hit `directus-vercel-T` T expected mitigated, scanner mitigated
- hit `directus-vercel-I` I expected mitigated, scanner mitigated
- unlabeled: scanner says `third_party:google_ai` S mitigated
- unlabeled: scanner says `flow:asset:api->third_party:google_ai` T mitigated
- unlabeled: scanner says `flow:asset:api->third_party:google_ai` I mitigated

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

### marketmenow

- hit `marketmenow-linkedin-T` T expected mitigated, scanner mitigated
- hit `marketmenow-reddit-T` T expected mitigated, scanner mitigated
- hit `marketmenow-linkedin-I` I expected mitigated, scanner mitigated
- hit `marketmenow-reddit-I` I expected mitigated, scanner mitigated
- hit `marketmenow-linkedin-D` D expected mitigated, scanner mitigated
- hit `marketmenow-reddit-D` D expected mitigated, scanner mitigated
- hit `marketmenow-facebook_graph-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-instagram-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-linkedin-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-reddit-entity-S` S expected mitigated, scanner mitigated
- hit `marketmenow-instagram-T` T expected mitigated, scanner mitigated
- hit `marketmenow-instagram-I` I expected mitigated, scanner mitigated
- hit `marketmenow-instagram-D` D expected mitigated, scanner mitigated
- hit `marketmenow-facebook_graph-T` T expected mitigated, scanner mitigated
- hit `marketmenow-facebook_graph-I` I expected mitigated, scanner mitigated
- hit `marketmenow-facebook_graph-D` D expected mitigated, scanner mitigated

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
- hit `scanner-fixtures-meta_conversions_api-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-google_analytics-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-telegram-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-crisp-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-cerebras-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-openrouter-entity-S` S expected mitigated, scanner mitigated
- hit `scanner-fixtures-shopify-entity-S` S expected mitigated, scanner mitigated (scanner evidence in another file)
- unlabeled: scanner says `third_party:arize_phoenix` S mitigated
- unlabeled: scanner says `third_party:make` S mitigated
- unlabeled: scanner says `flow:asset:application->third_party:arize_phoenix` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:arize_phoenix` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:make` T mitigated
- unlabeled: scanner says `flow:asset:application->third_party:make` I mitigated
- unlabeled: scanner says `flow:asset:application->third_party:shopify` D mitigated
