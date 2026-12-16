# Data-flows development set

> **This is a development set, not a sealed test set.** Root-cause work on it is allowed, as in the root-cause loop of [`../../README.md`](../../README.md). Its numbers are development numbers. Do not copy a packet from here into `repos/`, and do not write a rule for one of these repositories.

Seven public repositories with permissive licences, none in `tests/benchmark/repos/`, `heldout/third-party/` or `heldout/components/`, picked from [docs/dev-set-candidates.md](../../../../docs/dev-set-candidates.md). Each packet is a list of files where personal data moves. They measure the data-flows layer on code the flow rules were not written against. The packets are shared with the boundaries and STRIDE development sets.

The sealed test set was not opened or read. The owner decided on 2026-12-14 that these sets may be built without a sealed-set check; drop a packet if a check later finds it in the sealed set.

## Packets

| Key | Repository | Commit | Language, framework | Licence | Flow scope files | Lines |
| --- | --- | --- | --- | --- | ---: | ---: |
| saas-starter | nextjs/saas-starter | `6e33e58b` | TypeScript, Next.js | MIT | 12 | 1,125 |
| hackathon-starter | sahat/hackathon-starter | `c2f904c7` | JavaScript, Express | MIT | 6 | 3,017 |
| healthchecks | healthchecks/healthchecks | `adabf919` | Python, Django | BSD-3-Clause | 10 | 2,830 |
| human-essentials | rubyforgood/human-essentials | `8bea86f6` | Ruby, Rails | MIT | 14 | 1,222 |
| ntfy | binwiederhier/ntfy | `077dc2a6` | Go | Apache-2.0 (dual with GPL-2.0) | 7 | 2,924 |
| bookstack | BookStackApp/BookStack | `bb541b77` | PHP, Laravel | MIT | 13 | 2,079 |
| mall | macrozheng/mall | `dcaa93b3` | Java, Spring Boot | Apache-2.0 | 12 | 2,114 |

The scope files of each packet are listed in [`../two-draft/scopes/`](../two-draft/scopes/). Every manifest pins a full commit; the manifest scope also holds the surrounding code (models, config, dependency files) so the scan sees the same project the labellers saw.

## Labels

Two independent drafts (Opus 5.5 and Sonnet 5.5) read every flow scope file in full and wrote every data flow in them; only flows where both agree are labels. The method, the merge rule and the brief are in [`../two-draft/`](../two-draft/README.md). Conventions follow the owner decisions in [`../../README.md`](../../README.md) ("Data-flow and occurrence conventions"): declarations are not flows, movement inside one component is not a flow, inbound request flows are one per controller file, `user_id` is `pd:UID`, comments are never evidence.

Label passes 3 and 4 (2026-12-15) read every accepted record in full against the code (`review_method: full_read`), split ranges that held several data-access calls into one record per call, and applied the lead decisions of 2026-12-15 listed in [`../../README.md`](../../README.md): a stored password hash is `pd:Password`, a call into a business service is not a flow, a bare `token` is `dpx:AccessToken`, and the caller role rule (`auth_service` or `service`). The counts in the table below are those of the two-draft merge; the labels after pass 4 are counted in [`../../root-cause/data-flows-label-pass-4/README.md`](../../root-cause/data-flows-label-pass-4/README.md).

Each label is a `data_flows` record with a `flow_canonical` block: the identity key `flow:<type>:<subtype>-><type>:<subtype>`, both typed endpoints (a third party's endpoint key is its vendor, or its subtype for email and auth providers; the vendor is asserted only when both drafts named the same one), the flow type and the data categories both drafts gave.

| Packet | Flows | DB query | API call | Webhook | Queue | File | Other | With a third party | Uncertain | No category | Exhaustive files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| saas-starter | 22 | 12 | 5 | 1 | 0 | 0 | 4 | 3 | 8 | 2 | 6 of 12 |
| hackathon-starter | 22 | 13 | 7 | 0 | 0 | 0 | 2 | 5 | 8 | 2 | 1 of 6 |
| healthchecks | 74 | 50 | 6 | 2 | 0 | 3 | 13 | 16 | 27 | 34 | 3 of 10 |
| human-essentials | 32 | 19 | 6 | 0 | 0 | 2 | 5 | 6 | 11 | 9 | 2 of 14 |
| ntfy | 64 | 47 | 16 | 1 | 0 | 0 | 0 | 15 | 4 | 7 | 0 of 7 |
| bookstack | 50 | 35 | 9 | 0 | 1 | 1 | 4 | 9 | 13 | 10 | 6 of 13 |
| mall | 65 | 49 | 4 | 2 | 1 | 2 | 7 | 5 | 12 | 18 | 6 of 12 |
| **All** | **329** | **225** | **53** | **6** | **2** | **8** | **35** | **59** | **83** | **82** | **24 of 74** |

"Exhaustive files" are the scope files in the packet's `data_flows` layer scope: the files with no disputed row. Precision counts only scanner flows in those files. ntfy has none yet, so it adds to recall only.

## Audit

A third reader (claude-opus-5.5, fresh context, no draft and no scanner output) read a seeded random sample of 25 of the 329 labels against the pinned code (seed 20261214, the walk of `tests/benchmark/root-cause/seeded-sample.js` over the sorted label ids). All 25 were right. The sample and the reader's notes are in the `audit` block of [`disagreements.yaml`](disagreements.yaml). With 25 of 25, the 95% Wilson interval for the share of right labels is 87% to 100%.

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists every row the drafts did not agree on, with both rows verbatim and an empty `decision` for a person.

| Packet | Differ | Only in A | Only in B | Invalid | Categories differ (merged) |
| --- | ---: | ---: | ---: | ---: | ---: |
| saas-starter | 25 | 2 | 2 | 0 | 6 |
| hackathon-starter | 39 | 22 | 4 | 0 | 5 |
| healthchecks | 2 | 38 | 5 | 0 | 15 |
| human-essentials | 2 | 37 | 0 | 0 | 19 |
| ntfy | 16 | 14 | 4 | 0 | 11 |
| bookstack | 1 | 13 | 0 | 0 | 9 |
| mall | 11 | 5 | 13 | 0 | 26 |
| **All** | **96** | **131** | **28** | **0** | **91** |

255 rows are open (differ, only in A, only in B); the 91 category differences were merged with the categories both drafts gave and are listed for review. Patterns:

- **Which component sends** (76 of the 96 rows that differ disagree only on the source). Draft A tends to treat helper modules called by a handler as part of the API, or login code as `asset:auth_service`; draft B treats the same modules as `asset:service` or the handler as `asset:api`. The brief defines these subtypes, but where code sits between them (`lib/db/queries.ts` in saas-starter, the auth controllers of hackathon-starter) the drafts chose differently.
- **Database reads.** Draft A labelled every read of a record (index and show actions, lookups), draft B mostly writes and reads that return personal data. Most of the "only in A" rows in healthchecks, human-essentials and hackathon-starter are such reads.
- **Vendors.** Six rows agree on the endpoint but name different vendors (for example a generic SMTP provider against a named one).

## Baseline

Run on 2026-12-14 on commit `a9e95dac` (develop `00bd56dd` plus the candidates doc and this set; no scanner change), from a clean work tree, after every label was committed. Nobody looked at scanner output for these packets before that. Record: [`history/runs/20261214T183541Z-scorecard-data-flows-dev-a9e95dac.json`](../../history/runs/20261214T183541Z-scorecard-data-flows-dev-a9e95dac.json); mismatch file with the same name in `history/mismatches/` (337 entries, nothing classified yet).

| Gold | Matched | Recall | Predicted in fully labelled files | Precision | Scanner flows without a location |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 329 | 1 | 0.3% | 9 | 0.0% (0/9) | 184 |

| Packet | Gold | Matched | False positives in scope |
| --- | ---: | ---: | ---: |
| saas-starter | 22 | 0 | 1 |
| hackathon-starter | 22 | 0 | 3 |
| healthchecks | 74 | 1 | 0 |
| human-essentials | 32 | 0 | 0 |
| ntfy | 64 | 0 | 0 |
| bookstack | 50 | 0 | 3 |
| mall | 65 | 0 | 2 |
| **All** | **329** | **1** | **9** |

Re-run after merging `origin/develop` `39a78298` (Scanner round 9, components label pass 2), on `ae142399`: the same numbers (recall 1/329, precision 0/9, 184 flows without a location). Record [`history/runs/20261214T193143Z-scorecard-data-flows-dev-ae142399.json`](../../history/runs/20261214T193143Z-scorecard-data-flows-dev-ae142399.json), with its mismatch file.

Mechanical causes in the mismatch file (a reason to look, not a root cause): of the 328 misses, 284 have no scanner flow overlapping the labelled lines, 43 have one with another endpoint identity, and 1 has the same identity with another endpoint key. Of the 9 false positives, 5 are anchored on an import or on a file's first line (the Stripe import of `app/api/stripe/checkout/route.ts`, the Alipay and Aliyun OSS imports in mall, `require('mongoose')` in hackathon-starter's `app.js`, `<?php` of BookStack's `RegisterController.php`). The main set's data-flows recall on the same scanner is 5.5%; this set has no labels written against the scanner's flow model, so the gap is the overfitting signal the set exists to show.

## Run

```bash
npx -y pnpm@9.15.9 run benchmark:materialize:data-flows-dev           # clones the seven pinned commits into heldout/data-flows/.cache/ (gitignored)
npx -y pnpm@9.15.9 run benchmark:check:data-flows-dev                 # every cited file and line exists in the clone, every scope file exists
npx -y pnpm@9.15.9 run benchmark:scorecard:data-flows-dev             # data-flows scorecard, writes a run record (set data-flows-dev)
npx -y pnpm@9.15.9 run benchmark:scorecard:data-flows-dev:mismatches  # also writes the flow mismatch file to tests/benchmark/history/mismatches/
```

The runners take `--root tests/benchmark/heldout/data-flows`. `--flow-mismatches` writes a `flow-mismatches/1` file ([`../../history/README.md`](../../history/README.md)). `tests/unit/benchmark/data-flows-devset.spec.ts` checks the packets without a clone.
