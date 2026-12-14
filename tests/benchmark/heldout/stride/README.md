# STRIDE development set

> **This is a development set, not a sealed test set.** Root-cause work on it is allowed, as in the root-cause loop of [`../../README.md`](../../README.md). Its numbers are development numbers. Do not copy a packet from here into `repos/` or `stride-packets/`, and do not write a rule for one of these repositories.

STRIDE labels for the seven repositories of the data-flows development set ([`../data-flows/README.md`](../data-flows/README.md)) and for OWASP NodeGoat, a deliberately vulnerable Express app whose tutorial documents each flaw: a known-answer packet like `stride-packets/juice-shop`. None of the eight is in `tests/benchmark/repos/`, `stride-packets/`, `heldout/third-party/` or `heldout/components/`. The sealed test set was not opened.

## Labels

`repos/<key>/annotations/stride.yaml` uses the normal `stride-labels/1` format (`tests/benchmark/stride-labels.ts`): one STRIDE category of one element (keyed like the scanner's components and flows) is definitely `mitigated`, with the line of the control, or definitely `open`, with the line that shows the weakness. NodeGoat is marked `example_app: true` and every label cites its tutorial page at the pinned commit.

They were made with the two-draft method ([`../two-draft/README.md`](../two-draft/README.md)): two independent drafts read the STRIDE scope files of each packet (auth, session, rate-limit and security configuration, plus the flow scope files) from the code, without scanner output. Only labels where both drafts agree on the element, category and status are here, with `review_state: accepted`, except five that the audit below found wrong, which are `needs_adjudication` and do not count. Like the main set's STRIDE labels they are definite cases, not exhaustive: a scanner decision without a label is listed, not counted wrong. No person has reviewed them.

| Packet | Labels | Mitigated | Open | S | T | R | I | D | E | Process | Data store | External entity | Data flow |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| saas-starter | 15 | 12 | 3 | 3 | 4 | 2 | 5 | 0 | 1 | 8 | 1 | 2 | 4 |
| hackathon-starter | 15 | 9 | 6 | 3 | 4 | 0 | 5 | 2 | 1 | 7 | 1 | 1 | 6 |
| healthchecks | 22 | 22 | 0 | 4 | 7 | 0 | 6 | 4 | 1 | 8 | 1 | 2 | 11 |
| human-essentials | 13 | 13 | 0 | 3 | 3 | 3 | 2 | 0 | 2 | 8 | 2 | 2 | 1 |
| ntfy | 23 | 20 | 3 | 5 | 5 | 1 | 3 | 8 | 1 | 9 | 0 | 3 | 11 |
| bookstack | 18 | 18 | 0 | 3 | 3 | 3 | 2 | 4 | 3 | 12 | 2 | 2 | 2 |
| mall | 15 | 8 | 7 | 2 | 5 | 1 | 6 | 1 | 0 | 6 | 3 | 1 | 5 |
| nodegoat | 14 | 1 | 13 | 2 | 3 | 1 | 5 | 2 | 1 | 8 | 4 | 0 | 2 |
| **All** | **135** | **103** | **32** | **25** | **34** | **11** | **34** | **21** | **10** | **66** | **14** | **13** | **42** |

The table counts all 135 agreed labels; 130 count after the audit.

## Audit

A third reader (claude-opus-5.5, fresh context, no draft and no scanner output) read a seeded random sample of 25 of the 135 agreed labels against the pinned code (seed 20261214, `tests/benchmark/root-cause/seeded-sample.js`): 19 right, 5 wrong, 1 uncertain (95% Wilson interval for the right share: 57% to 89%). Two agreeing drafts are much less reliable for STRIDE than for flows (25 of 25) or boundaries (22 of 25), so expect about one STRIDE label in five that is not yet audited to be wrong. The five wrong labels were set to `needs_adjudication`, with the audit note appended to the rationale; nothing was deleted:

- mall `asset:api` S, labelled mitigated by the JWT filter: the whitelisted `/sso/getAuthCode` returns the reset code in the response (`UmsMemberController.java` 76-78) and `/sso/updatePassword` accepts it (`UmsMemberServiceImpl.java` 122-135), so any member account can be taken over.
- bookstack `asset:auth_service` I, labelled mitigated by timing balance: the dummy hash has cost 04 against real cost 12 (`LoginService.php:185`), and registration reveals existing emails.
- human-essentials `asset:api` I, labelled mitigated by partner scoping: `distributions_controller.rb:16` finds a distribution by id without a partner check.
- human-essentials `flow:actor:customer->asset:api` T: the cited CSRF and strong-parameter controls protect the process, not the flow; `force_ssl` is commented out.
- nodegoat `asset:database` T: the `$where` injection is in a read-only query, so it discloses (I) or blocks (D) rather than tampers.

The uncertain one is mall `asset:api` D (an upload size cap, but no rate limit anywhere). Notes for all 25 are in the `audit` block of [`disagreements.yaml`](disagreements.yaml).

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists 96 rows for a person: 7 where both drafts labelled the same element and category with opposite statuses (healthchecks `asset:api` I and R, ntfy `asset:database` I, mall `asset:auth_service` S and T and `asset:service` T and E), 46 that only draft A wrote, 40 that only draft B wrote, and 3 invalid draft rows (a flow key that named a vendor instead of a third-party subtype).

## Baseline

The current baseline is the second run below, on the 130 labels that count after the audit.

First run on 2026-12-14 on commit `1e76c79e` (the data-flows and boundaries sets' commits plus this set; no scanner change), from a clean work tree, after every label was committed. A first attempt on `77e962ee` stopped at the label check, before any scan: an ntfy label cites `twilio/client.go`, which the manifest's sparse scope left out; `1e76c79e` adds `twilio/` to that manifest and changes no label. Record: [`history/runs/20261214T184557Z-stride-stride-dev-1e76c79e.json`](../../history/runs/20261214T184557Z-stride-stride-dev-1e76c79e.json); mismatch file with the same name in `history/mismatches/` (129 misses and 58 unlabelled decisions, nothing classified yet).

| Set | Labels | Hits | Recall | Decided | Precision | Element missing | Left unknown | Wrong status | Unlabelled decisions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| This set | 135 | 6 | 4.4% | 9 | 66.7% | 59 | 67 | 3 | 58 |
| Main set, same scanner | 36 | 10 | 27.8% | 10 | 100.0% | 24 | 2 | 0 | 91 |

| Packet | Labels | Hits | Decided | Wrong status | Unlabelled decisions |
| --- | ---: | ---: | ---: | ---: | ---: |
| saas-starter | 15 | 0 | 0 | 0 | 0 |
| hackathon-starter | 15 | 2 | 4 | 2 | 34 |
| healthchecks | 22 | 1 | 1 | 0 | 10 |
| human-essentials | 13 | 0 | 0 | 0 | 5 |
| ntfy | 23 | 0 | 0 | 0 | 0 |
| bookstack | 18 | 0 | 0 | 0 | 2 |
| mall | 15 | 0 | 1 | 1 | 1 |
| nodegoat | 14 | 3 | 3 | 0 | 6 |

By category, recall is S 2/25, T 1/34, R 0/11, I 1/34, D 1/21, E 1/10. The three wrong statuses: hackathon-starter `flow:asset:api->third_party:saas_service` T and I (labelled mitigated, scanner open) and mall `asset:api` S (labelled mitigated, scanner open). Most misses are elements the scanner has no key for (59) or categories it leaves unknown (67), so the main set's 27.8% recall does not carry over.

Second run, after the audit, on commit `97b87aa4` (the five audited labels held back; no other change), from a clean work tree. Record: [`history/runs/20261214T185102Z-stride-stride-dev-97b87aa4.json`](../../history/runs/20261214T185102Z-stride-stride-dev-97b87aa4.json); mismatch file with the same name (124 misses and 59 unlabelled decisions).

| Run | Labels | Hits | Recall | Decided | Precision | Element missing | Left unknown | Wrong status | Unlabelled decisions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Before the audit (`1e76c79e`) | 135 | 6 | 4.4% | 9 | 66.7% | 59 | 67 | 3 | 58 |
| After the audit (`97b87aa4`) | 130 | 6 | 4.6% | 8 | 75.0% | 57 | 65 | 2 | 59 |

Re-run after merging `origin/develop` `39a78298` (Scanner round 9), on `49916001`: the same numbers as the second run. Record [`history/runs/20261214T193453Z-stride-stride-dev-49916001.json`](../../history/runs/20261214T193453Z-stride-stride-dev-49916001.json), with its mismatch file.

The audit removed one of the three wrong statuses: mall `asset:api` S, where the scanner said open and the audit agrees the threat is open. That decision is now an unlabelled one. By category after the audit: S 2/24, T 1/32, R 0/11, I 1/32, D 1/21, E 1/10.

## Run

```bash
npx -y pnpm@9.15.9 run benchmark:materialize:stride-dev           # clones the eight pinned commits into heldout/stride/.cache/ (gitignored)
npx -y pnpm@9.15.9 run benchmark:stride-dev -- --check-only        # every cited file and line exists in the clone
npx -y pnpm@9.15.9 run benchmark:stride-dev                        # STRIDE report, writes a run record (set stride-dev)
npx -y pnpm@9.15.9 run benchmark:stride-dev:mismatches             # also writes the STRIDE mismatch file to tests/benchmark/history/mismatches/
```

The report runner takes `--root tests/benchmark/heldout/stride`; with `--mismatches` it writes a `stride-mismatches/1` file with the missed labels and the scanner's decisions that have no label ([`../../history/README.md`](../../history/README.md)). `tests/unit/benchmark/stride-devset.spec.ts` checks the packets without a clone.
