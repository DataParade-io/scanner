# LINDDUN labels (DATAP-1070)

LINDDUN applicability labels for the five STRIDE packets of the main set (`repos/chatwoot`, `repos/directus`, `repos/marketmenow`, `repos/scanner-fixtures`, `stride-packets/juice-shop`) and for the eight packets of the development set in [`../heldout/linddun/`](../heldout/linddun/README.md). The label format, the keys and the scoring are in [`../README.md`](../README.md#linddun-labels-linddunyaml-datap-1070). The sealed test set was not opened.

## Method

Two-draft method ([`../two-draft/README.md`](../two-draft/README.md), DATAP-918), as for the STRIDE labels:

1. [`scopes/`](scopes/) lists the files of each packet: the files that move or store personal data (controllers, models, services, vendor clients, database and cache configuration). The development packets reuse the boundaries and STRIDE scope lists of the same packets.
2. Two drafters read every scope file in full at the pinned commit, independently and without scanner output, reports, run records or other labels, following [`brief.md`](brief.md): draft A by claude-opus-5.5, draft B by claude-sonnet-5.5. Each wrote rows of subject key, category, `applies` or `not_applicable`, cited lines and a rationale.
3. [`merge-drafts.mjs`](merge-drafts.mjs) keeps a row as a label only when both drafts wrote the same subject key and category with the same expected value. It never picks a side: every other row goes to [`disagreements.yaml`](disagreements.yaml) (development set: [`../heldout/linddun/disagreements.yaml`](../heldout/linddun/disagreements.yaml)) with `decision: null`, for a person.
4. The labels were committed before any LINDDUN benchmark run.

Every label has `review_state`, `proposed_by` and `provenance` (`review_method`, `adjudicated_in_run`, `reviewed_by`, `reviewed_at`, the two `draft_ids`). `reviewed_by` is a model name; no person has reviewed these labels. `adjudicated_in_run` is the run record of the first committed-tree run that scored the label.

Labels are definite cases, not exhaustive: a scanner decision on an element and category without a label is counted as an unlabelled decision and listed, not scored.

## Labels

| Packet | Labels | Applies | Not applicable | L | I | Nr | D | Dd | U | Nc | Uncertain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chatwoot | 39 | 31 | 8 | 11 | 9 | 2 | 3 | 9 | 4 | 1 | 10 |
| directus | 39 | 35 | 4 | 12 | 7 | 3 | 4 | 7 | 5 | 1 | 24 |
| juice-shop | 30 | 29 | 1 | 7 | 8 | 5 | 0 | 8 | 1 | 1 | 9 |
| marketmenow | 41 | 36 | 5 | 8 | 9 | 2 | 5 | 10 | 6 | 1 | 19 |
| scanner-fixtures | 59 | 42 | 17 | 16 | 10 | 0 | 10 | 11 | 11 | 1 | 16 |
| **All** | **208** | **173** | **35** | **54** | **43** | **12** | **22** | **45** | **27** | **5** | **78** |

`Uncertain` counts labels where at least one drafter set `uncertain: true`; they count like the others.

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists 59 rows: 5 where both drafts labelled the same pair with opposite values, 27 that only draft A wrote and 27 that only draft B wrote. Many one-sided rows are the same element under two vendor keys (for example `third_party:github` and `third_party:github_auth`), which the merge does not reconcile.
