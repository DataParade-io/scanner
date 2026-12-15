# Boundaries development set

> **This is a development set, not a sealed test set.** Root-cause work on it is allowed, as in the root-cause loop of [`../../README.md`](../../README.md). Its numbers are development numbers. Do not copy a packet from here into `repos/` or `stride-packets/`, and do not write a rule for one of these repositories.

Trust-boundary labels for the seven repositories of the data-flows development set ([`../data-flows/README.md`](../data-flows/README.md)): none is in `tests/benchmark/repos/`, `stride-packets/`, `heldout/third-party/` or `heldout/components/`. The main set has boundary labels for four packets only (chatwoot, directus, marketmenow, juice-shop); this set adds seven more on other stacks. The sealed test set was not opened.

## Labels

`repos/<key>/annotations/boundaries.yaml` uses the normal `boundary-labels/1` format (`tests/benchmark/boundary-labels.ts`):

- `element_boundary`: the innermost boundary kind of a component, keyed like the scanner's components (`asset:<subtype>`, `actor:<subtype>`, `third_party:<vendor key>`).
- `flow_crossing`: whether a flow crosses a boundary, keyed `flow:<type>:<subtype>-><type>:<subtype>` (a third party by its subtype).

They were made with the two-draft method ([`../two-draft/README.md`](../two-draft/README.md)): two independent drafts read the boundary scope files of each packet (deployment files, configuration and the flow scope files) from the code, without scanner output. Only labels where both drafts agree are here, with `review_state: accepted`. Like the main set's boundary labels they are definite cases, not exhaustive, so there is no precision over unlabelled elements. No person has reviewed them.

| Packet | Elements | Service | Data store | Third party | External actor | Flows | Cross | Do not cross |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| saas-starter | 6 | 2 | 2 | 1 | 1 | 9 | 9 | 0 |
| hackathon-starter | 12 | 3 | 2 | 6 | 1 | 7 | 7 | 0 |
| healthchecks | 8 | 2 | 3 | 2 | 1 | 11 | 10 | 1 |
| human-essentials | 10 | 2 | 3 | 4 | 1 | 5 | 5 | 0 |
| ntfy | 10 | 2 | 2 | 4 | 2 | 9 | 9 | 0 |
| bookstack | 12 | 3 | 4 | 4 | 1 | 9 | 9 | 0 |
| mall | 12 | 3 | 5 | 2 | 2 | 12 | 10 | 2 |
| **All** | **70** | **17** | **21** | **23** | **9** | **62** | **59** | **3** |

No element was labelled `worker`, `browser`, `system` or `other`: none of the scope files runs in a browser or as a separately deployed worker.

## Conventions

- **A backend that hosts several APIs is the application** (lead decision, 2026-12-15; the owner can reverse it). The first labelling keyed every whole backend as `asset:api`. `asset:api` is one controller or resource API (`../../README.md`, "An API component is one per controller or resource"), and each of these packets' `asset:api` label names the whole server process with its many handlers, so the 38 labels with that key (7 element labels and the flows from or to them) are re-keyed to `asset:application`: saas-starter 7, hackathon-starter 4, healthchecks 8, human-essentials 4, ntfy 6, bookstack 2, mall 7. Each has `provenance.review_method: lead_decision`, `decided_by: lead`, `decided_at: '2026-12-15'` and a `rekey_note`. Expected values, evidence and rationales are unchanged. mall has two Spring Boot servers (portal and admin) under one label; it stays one `asset:application` label. The rows of `disagreements.yaml` keep the keys the drafts wrote.

## Audit

A third reader (claude-opus-5.5, fresh context, no draft and no scanner output) read a seeded random sample of 25 of the 132 labels against the pinned code (seed 20261214, `tests/benchmark/root-cause/seeded-sample.js`): 22 right, 1 wrong, 2 uncertain (95% Wilson interval for the right share: 70% to 96%). No label was changed; the notes are in the `audit` block of [`disagreements.yaml`](disagreements.yaml).

- Wrong: ntfy `flow:asset:service->asset:database` has the right key and crossing, but one of its three evidence lines (`server/server_account.go:825`, a magic-link write from an account handler) belongs to `flow:asset:api->asset:database`. Scoring uses the key, so the score is not affected.
- Uncertain: healthchecks `asset:service` to `asset:storage` (the S3 client talks to any operator-configured S3-compatible endpoint, so `asset:storage` and a cloud vendor both fit; the crossing holds either way) and mall's RabbitMQ labelled `data_store` (the brief's model has no broker kind, so `data_store` against `other` is a convention to decide).

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists 55 rows for a person: no row where both drafts labelled the same key and disagreed; 34 that only draft A wrote (12 elements, 22 flows), 20 that only draft B wrote (13 elements, 7 flows), and 1 invalid draft row (a flow key that named a vendor instead of a third-party subtype). Most one-sided element rows are the same vendor under two keys (hackathon-starter: `github` against `github_auth`, `linkedin` against `linkedin_auth`, `twitter` against `twitter_auth`). Nine one-sided flow rows are in-process flows that draft A labelled as not crossing (`asset:api` to `asset:auth_service` or `asset:service`) and draft B left out; deciding them would add the negatives this set lacks (only 3 of 62 agreed flows do not cross).

## Baseline

Run on 2026-12-14 on commit `cfe8bc70` (the data-flows set's commits plus this set; no scanner change), from a clean work tree, after every label was committed. Record: [`history/runs/20261214T183858Z-boundaries-boundaries-dev-cfe8bc70.json`](../../history/runs/20261214T183858Z-boundaries-boundaries-dev-cfe8bc70.json).

Re-run after merging `origin/develop` `39a78298` (Scanner round 9 and the boundaries root-cause pass #215, whose `--mismatches` format this set now uses), on `b07b90c5`: the same numbers. Record [`history/runs/20261214T193348Z-boundaries-boundaries-dev-b07b90c5.json`](../../history/runs/20261214T193348Z-boundaries-boundaries-dev-b07b90c5.json); its mismatch file (`boundary-mismatches/1`, 84 misses with the scanner elements near each, nothing classified yet) has the same name in `history/mismatches/`. The first run's mismatch file was written by an earlier format of this branch and was replaced by this one.

| Set | Element labels | Boundary accuracy | Flow labels | Crossing accuracy | Crossing recall | Crossing precision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| This set | 70 | 48.6% (34) | 62 | 22.6% (14) | 23.7% (14/59) | 100.0% |
| Main set, same scanner | 27 | 100.0% (27) | 23 | 8.7% (2) | 9.1% | 100.0% |

| Packet | Element labels | Boundary hits | Flow labels | Crossing hits |
| --- | ---: | ---: | ---: | ---: |
| saas-starter | 6 | 4 | 9 | 1 |
| hackathon-starter | 12 | 6 | 7 | 3 |
| healthchecks | 8 | 4 | 11 | 1 |
| human-essentials | 10 | 5 | 5 | 2 |
| ntfy | 10 | 5 | 9 | 3 |
| bookstack | 12 | 4 | 9 | 2 |
| mall | 12 | 6 | 12 | 2 |

Every miss is `element_missing`: the scanner has no component or flow with the labelled key. By key: 48 flow keys, 13 vendors, 7 `asset:config`, 5 `asset:service`, 4 `asset:storage`, 2 `asset:cache`, 2 `actor:admin`, and 1 each of `asset:message_queue`, `actor:customer` and `asset:auth_service`. Where the scanner has the key, the boundary kind and the crossing were always right. Element accuracy on the main set is 100% on 27 labels; here it is 48.6%, so the main number does not carry over to unseen code.

## Run

```bash
npx -y pnpm@9.15.9 run benchmark:materialize:boundaries-dev           # clones the seven pinned commits into heldout/boundaries/.cache/ (gitignored)
npx -y pnpm@9.15.9 run benchmark:boundaries-dev -- --check-only        # every cited file and line exists in the clone
npx -y pnpm@9.15.9 run benchmark:boundaries-dev                        # boundary report, writes a run record (set boundaries-dev)
npx -y pnpm@9.15.9 run benchmark:boundaries-dev:mismatches             # also writes the boundary mismatch file to tests/benchmark/history/mismatches/
```

The report runner takes `--root tests/benchmark/heldout/boundaries`; with `--mismatches` it writes a `boundary-mismatches/1` file ([`../../history/README.md`](../../history/README.md)). `tests/unit/benchmark/boundaries-devset.spec.ts` checks the packets without a clone.
