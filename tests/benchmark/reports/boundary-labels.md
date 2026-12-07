# Trust boundary label report

Version `boundary-report/1`, boundary rules v2. Review states counted: proposed, accepted. Boundary accuracy is the share of labelled elements whose innermost boundary kind is the labelled one. Crossing accuracy is the share of labelled flows whose crossing is the labelled one; recall and precision treat crossing as the positive class. Labels are definite cases only, not exhaustive.

| Packet | Element labels | Boundary hits | Boundary accuracy | Flow labels | Crossing hits | Crossing accuracy | Crossing recall | Crossing precision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chatwoot | 6 | 5 | 83.3% | 5 | 3 | 60.0% | 60.0% | 100.0% |
| directus | 7 | 7 | 100.0% | 6 | 5 | 83.3% | 100.0% | 100.0% |
| juice-shop | 2 | 2 | 100.0% | 0 | 0 | n/a | n/a | n/a |
| marketmenow | 4 | 4 | 100.0% | 4 | 4 | 100.0% | 100.0% | 100.0% |
| scanner-fixtures | 8 | 8 | 100.0% | 8 | 8 | 100.0% | 100.0% | 100.0% |
| **All** | 27 | 26 | 96.3% | 23 | 20 | 87.0% | 90.9% | 100.0% |

Misses: element or flow missing 4, flow end without a boundary 0, wrong boundary kind 0, wrong crossing 0.

## By boundary kind

| Labelled kind | Labels | Hits | Accuracy |
| --- | ---: | ---: | ---: |
| service | 4 | 4 | 100.0% |
| data_store | 4 | 4 | 100.0% |
| third_party | 19 | 18 | 94.7% |

## Labels per packet

### chatwoot

- hit `chatwoot-rails-service` expected service, scanner service
- hit `chatwoot-postgres-data-store` expected data_store, scanner data_store
- hit `chatwoot-redis-cache` expected data_store, scanner data_store
- hit `chatwoot-hcaptcha-third-party` expected third_party, scanner third_party
- miss `chatwoot-telegram-third-party` expected third_party, scanner none (element_missing)
- hit `chatwoot-twilio-third-party` expected third_party, scanner third_party
- hit `chatwoot-hcaptcha-flow-crosses` expected crosses, scanner crosses
- miss `chatwoot-telegram-flow-crosses` expected crosses, scanner none (element_missing)
- hit `chatwoot-twilio-flow-crosses` expected crosses, scanner crosses
- miss `chatwoot-postgres-flow-crosses` expected crosses, scanner none (element_missing)
- hit `chatwoot-redis-flow-crosses` expected crosses, scanner crosses

### directus

- hit `directus-users-service` expected service, scanner service
- hit `directus-auth-service` expected service, scanner service
- hit `directus-database-data-store` expected data_store, scanner data_store
- hit `directus-openai-third-party` expected third_party, scanner third_party
- hit `directus-anthropic-third-party` expected third_party, scanner third_party
- hit `directus-google-gemini-third-party` expected third_party, scanner third_party
- hit `directus-aws-ses-third-party` expected third_party, scanner third_party
- hit `directus-openai-flow-crosses` expected crosses, scanner crosses
- hit `directus-anthropic-flow-crosses` expected crosses, scanner crosses
- hit `directus-gemini-flow-crosses` expected crosses, scanner crosses
- hit `directus-ses-flow-crosses` expected crosses, scanner crosses
- hit `directus-service-database-flow-crosses` expected crosses, scanner crosses
- miss `directus-auth-service-flow-stays-inside` expected does not cross, scanner none (element_missing)

### juice-shop

- hit `juice-shop-express-api-service` expected service, scanner service
- hit `juice-shop-sqlite-data-store` expected data_store, scanner data_store

### marketmenow

- hit `marketmenow-reddit-third-party` expected third_party, scanner third_party
- hit `marketmenow-linkedin-third-party` expected third_party, scanner third_party
- hit `marketmenow-instagram-third-party` expected third_party, scanner third_party
- hit `marketmenow-facebook-graph-third-party` expected third_party, scanner third_party
- hit `marketmenow-reddit-flow-crosses` expected crosses, scanner crosses
- hit `marketmenow-linkedin-flow-crosses` expected crosses, scanner crosses
- hit `marketmenow-instagram-flow-crosses` expected crosses, scanner crosses
- hit `marketmenow-facebook-graph-flow-crosses` expected crosses, scanner crosses

### scanner-fixtures

- hit `scanner-fixtures-meta-conversions-api-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-google-analytics-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-make-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-shopify-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-telegram-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-cerebras-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-openrouter-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-crisp-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-meta-conversions-api-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-google-analytics-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-make-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-shopify-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-telegram-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-cerebras-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-openrouter-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-crisp-flow-crosses` expected crosses, scanner crosses
