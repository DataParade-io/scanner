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

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists 55 rows for a person: no row where both drafts labelled the same key and disagreed; 34 that only draft A wrote (12 elements, 22 flows), 20 that only draft B wrote (13 elements, 7 flows), and 1 invalid draft row (a flow key that named a vendor instead of a third-party subtype). Most one-sided element rows are the same vendor under two keys (hackathon-starter: `github` against `github_auth`, `linkedin` against `linkedin_auth`, `twitter` against `twitter_auth`). Nine one-sided flow rows are in-process flows that draft A labelled as not crossing (`asset:api` to `asset:auth_service` or `asset:service`) and draft B left out; deciding them would add the negatives this set lacks (only 3 of 62 agreed flows do not cross).

## Run

```bash
npx -y pnpm@9.15.9 run benchmark:materialize:boundaries-dev           # clones the seven pinned commits into heldout/boundaries/.cache/ (gitignored)
npx -y pnpm@9.15.9 run benchmark:boundaries-dev -- --check-only        # every cited file and line exists in the clone
npx -y pnpm@9.15.9 run benchmark:boundaries-dev                        # boundary report, writes a run record (set boundaries-dev)
npx -y pnpm@9.15.9 run benchmark:boundaries-dev:mismatches             # also writes the boundary mismatch file to tests/benchmark/history/mismatches/
```

The report runner takes `--root tests/benchmark/heldout/boundaries`; with `--mismatches` it writes a `boundary-mismatches/1` file ([`../../history/README.md`](../../history/README.md)). `tests/unit/benchmark/boundaries-devset.spec.ts` checks the packets without a clone.
