# Trust boundary label report

Version `boundary-report/1`, boundary rules v1. Review states counted: proposed, accepted. Boundary accuracy is the share of labelled elements whose innermost boundary kind is the labelled one. Crossing accuracy is the share of labelled flows whose crossing is the labelled one; recall and precision treat crossing as the positive class. Labels are definite cases only, not exhaustive.

| Packet | Element labels | Boundary hits | Boundary accuracy | Flow labels | Crossing hits | Crossing accuracy | Crossing recall | Crossing precision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chatwoot | 3 | 3 | 100.0% | 2 | 2 | 100.0% | 100.0% | 100.0% |
| directus | 2 | 2 | 100.0% | 3 | 3 | 100.0% | 100.0% | 100.0% |
| juice-shop | 1 | 1 | 100.0% | 0 | 0 | n/a | n/a | n/a |
| marketmenow | 2 | 2 | 100.0% | 2 | 2 | 100.0% | 100.0% | 100.0% |
| scanner-fixtures | 2 | 2 | 100.0% | 2 | 2 | 100.0% | 100.0% | 100.0% |
| **All** | 10 | 10 | 100.0% | 9 | 9 | 100.0% | 100.0% | 100.0% |

Misses: element or flow missing 0, flow end without a boundary 0, wrong boundary kind 0, wrong crossing 0.

## By boundary kind

| Labelled kind | Labels | Hits | Accuracy |
| --- | ---: | ---: | ---: |
| third_party | 7 | 7 | 100.0% |
| data_store | 1 | 1 | 100.0% |
| service | 2 | 2 | 100.0% |

## Labels per packet

### chatwoot

- hit `chatwoot-stripe-third-party` expected third_party, scanner third_party
- hit `chatwoot-hcaptcha-third-party` expected third_party, scanner third_party
- hit `chatwoot-redis-data-store` expected data_store, scanner data_store
- hit `chatwoot-hcaptcha-flow-crosses` expected crosses, scanner crosses
- hit `chatwoot-aws-ses-flow-crosses` expected crosses, scanner crosses

### directus

- hit `directus-items-service` expected service, scanner service
- hit `directus-google-ai-third-party` expected third_party, scanner third_party
- hit `directus-google-ai-flow-crosses` expected crosses, scanner crosses
- hit `directus-ses-flow-crosses` expected crosses, scanner crosses
- hit `directus-api-service-flow-stays-inside` expected does not cross, scanner does not cross

### juice-shop

- hit `juice-shop-express-api-service` expected service, scanner service

### marketmenow

- hit `marketmenow-reddit-third-party` expected third_party, scanner third_party
- hit `marketmenow-linkedin-third-party` expected third_party, scanner third_party
- hit `marketmenow-reddit-flow-crosses` expected crosses, scanner crosses
- hit `marketmenow-linkedin-flow-crosses` expected crosses, scanner crosses

### scanner-fixtures

- hit `scanner-fixtures-crisp-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-telegram-third-party` expected third_party, scanner third_party
- hit `scanner-fixtures-crisp-flow-crosses` expected crosses, scanner crosses
- hit `scanner-fixtures-telegram-flow-crosses` expected crosses, scanner crosses
