# Data flows label pass 5

Labels, conventions and the pins that follow from them. No scanner, rule-pack or scorer change. Main set only: marketmenow, omni-ai-automation, scanner-fixtures and vgs-django.

The pass started from leads: lines where the scanner reported a vendor flow and no label existed (label gaps listed in PR #308). A lead is not a label. Each one was decided from the code, and every file in the data-flow scope of marketmenow, omni-ai-automation and scanner-fixtures was then read in full for requests that no lead named. `review_method` is `mismatch_adjudication` for a record that began as a lead and `full_read` for the four that did not.

## Changes

| Change | Records |
| --- | ---: |
| Vendor key: `endpoint_key` held the vendor's kind (`saas_service`, `messaging`); now the vendor | 14 (marketmenow 4, omni-ai-automation 9, vgs-django 1) |
| Added from a lead | 10 (marketmenow 9, scanner-fixtures 1) |
| Added from reading the files, not a lead | 4 (marketmenow) |

Accepted flows in these four packets: 23 to 37. No record was rejected.

### Added records

| Lines | Vendor | Lead |
| --- | --- | --- |
| marketmenow `instagram/adapter.py` 166-169 | Instagram, Facebook Graph | yes |
| marketmenow `instagram/adapter.py` 176 | Instagram (the method returns early for other tokens, line 174) | yes |
| marketmenow `instagram/adapter.py` 284-288 | Facebook Graph (Instagram was labelled) | no |
| marketmenow `instagram/adapter.py` 310 (last attempt after the retry loop) | Instagram, Facebook Graph | no |
| marketmenow `instagram/adapter.py` 315-318 | Instagram, Facebook Graph | yes |
| marketmenow `instagram/token_manager.py` 48-56, 66-69 | Facebook Graph | yes |
| marketmenow `linkedin/api_client.py` 44-47, 55-62 | LinkedIn | yes |
| marketmenow `reddit/client.py` 160 | Reddit | no |
| scanner-fixtures `support_desk.py` 30 | Crisp | yes |

`_base_url_for_token` (`instagram/adapter.py` 22-27) picks graph.instagram.com or graph.facebook.com from the token, so one request has two possible vendors. The components layer already has an accepted Facebook Graph record for this file.

### Leads not labelled

Nine leads are calls to a private helper of the same class. The request itself is the flow, and it is labelled:

- marketmenow `instagram/adapter.py` 236, 244, 265, 337 call `_post_with_retry`; the requests are at 284 and 310.
- marketmenow `reddit/client.py` 47, 70, 90 call `_get`; the request is at 160. Lines 129 and 148 call `_post`; the request is at 170.

## Scores

Scanner: develop at `7e504e01`, unchanged. These four packets only, strict matches; other packets have no label change.

| | Old labels | Vendor key only | All changes |
| --- | --- | --- | --- |
| Recall | 7 of 23 (30.4%) | 10 of 23 (43.5%) | 12 of 37 (32.4%) |
| Precision (fully labelled files) | 7 of 15 (46.7%) | 9 of 15 (60.0%) | 11 of 15 (73.3%) |

The vendor-key fix and ten of the added records came from scanner mismatches, so they favour the scanner. The four added records that did not come from a lead add nothing to its matches.

Audit: all 37 accepted records of the four packets were read against the code, in place of a sample of 25 matched records (only 12 match).

## Open points for a person

1. omni-ai-automation labels Instagram messages as `messaging` and Instagram posts as `saas_service`, and does the same for Facebook. The kind follows what the request does. It is consistent within the packet, so it is unchanged. Should a vendor have one kind in every flow instead?
2. Pass 3 asked whether the fixtures that cite a client constructor should cite the call. That is still open. `storefront_mcp.py` belongs to it: the record cites the connection (line 16), and the tool calls are at 19 and 21-27.
