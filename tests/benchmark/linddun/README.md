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

## Audit

A third reader (claude-opus-5.5, fresh context, no draft and no scanner output) checked a seeded random sample of 25 of the 208 agreed labels against the pinned code (seed 20261214, `tests/benchmark/root-cause/seeded-sample.js` over the sorted label ids): 21 right, 0 wrong, 4 uncertain. The 25 labels have `review_method: audit_sample`, `audit_seed: 20261214` and the verdict in `provenance.note`; all verdicts are in the `audit` block of [`disagreements.yaml`](disagreements.yaml). The uncertain ones are three marketmenow labels that rest on the Instagram Business Account id being a person's id (it may be the brand's), and scanner-fixtures `third_party:crisp` D, `not_applicable`, where the Crisp session id in the URL could count as a browser identifier. They stay `accepted`.

## Baseline

First run on 2026-12-14 on commit `7a1da1dc` (labels committed, no scanner change), from a clean work tree. Its record, [`history/runs/20261214T213603Z-linddun-benchmark-7a1da1dc.json`](../history/runs/20261214T213603Z-linddun-benchmark-7a1da1dc.json), is every label's `adjudicated_in_run`. The baseline is the second run, on `79085721` (the audit notes and run ids added, no label decision changed), with the same numbers: [`history/runs/20261214T214324Z-linddun-benchmark-79085721.json`](../history/runs/20261214T214324Z-linddun-benchmark-79085721.json), mismatch file with the same name in `history/mismatches/`.

| Category | Applies | Hits | Recall | Not applicable | Wrongly applied | Precision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L | 46 | 7 | 15.2% | 8 | 0 | 100.0% |
| I | 38 | 1 | 2.6% | 5 | 0 | 100.0% |
| Nr | 12 | 5 | 41.7% | 0 | 0 | 100.0% |
| D | 3 | 0 | 0.0% | 19 | 0 | n/a |
| Dd | 43 | 1 | 2.3% | 2 | 0 | 100.0% |
| U | 26 | 10 | 38.5% | 1 | 1 | 90.9% |
| Nc | 5 | 5 | 100.0% | 0 | 0 | 100.0% |
| **All** | **173** | **29** | **16.8%** | **35** | **1** | **96.7%** |

140 of the 144 misses are `element_missing` (the scanner has no element with the label's key) and 4 are `category_not_applied`. The scanner made 145 decisions on elements and categories with no label (unlabelled decisions, not scored).

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists 59 rows: 5 where both drafts labelled the same pair with opposite values, 27 that only draft A wrote and 27 that only draft B wrote. Many one-sided rows are the same element under two vendor keys (for example `third_party:github` and `third_party:github_auth`), which the merge does not reconcile.
