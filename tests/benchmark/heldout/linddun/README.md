# LINDDUN development set

> **This is a development set, not a sealed test set.** Root-cause work on it is allowed, as in the root-cause loop of [`../../README.md`](../../README.md). Its numbers are development numbers. Do not copy a packet from here into `repos/` or `stride-packets/`, and do not write a rule for one of these repositories.

LINDDUN labels for the eight packets of the STRIDE development set ([`../stride/README.md`](../stride/README.md)), at the same pins. None of the eight is in `tests/benchmark/repos/`, `stride-packets/`, `heldout/third-party/` or `heldout/components/`. The sealed test set was not opened.

The labels, the method and the provenance are as for the main set ([`../../linddun/README.md`](../../linddun/README.md)): two independent drafts (claude-opus-5.5 and claude-sonnet-5.5) read the scope files in [`../../linddun/scopes/`](../../linddun/scopes/) without scanner output, and only rows where both agree are labels. No person has reviewed them.

Run it with `npx -y pnpm@9.15.9 run benchmark:materialize:linddun-dev` (once) and `npx -y pnpm@9.15.9 run benchmark:linddun-dev`; runs are recorded as eval `linddun`, set `linddun-dev`.

## Labels

| Packet | Labels | Applies | Not applicable | L | I | Nr | D | Dd | U | Nc | Uncertain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bookstack | 45 | 38 | 7 | 9 | 11 | 4 | 4 | 11 | 5 | 1 | 14 |
| hackathon-starter | 52 | 47 | 5 | 7 | 12 | 3 | 5 | 15 | 9 | 1 | 11 |
| healthchecks | 36 | 30 | 6 | 7 | 10 | 3 | 1 | 10 | 4 | 1 | 12 |
| human-essentials | 33 | 25 | 8 | 8 | 9 | 3 | 2 | 8 | 2 | 1 | 5 |
| mall | 32 | 20 | 12 | 7 | 8 | 4 | 1 | 7 | 4 | 1 | 13 |
| nodegoat | 25 | 22 | 3 | 4 | 7 | 4 | 0 | 7 | 2 | 1 | 9 |
| ntfy | 38 | 34 | 4 | 8 | 9 | 2 | 3 | 9 | 6 | 1 | 4 |
| saas-starter | 31 | 28 | 3 | 5 | 9 | 4 | 1 | 9 | 2 | 1 | 0 |
| **All** | **292** | **244** | **48** | **55** | **75** | **27** | **17** | **76** | **34** | **8** | **68** |

## Disagreements

[`disagreements.yaml`](disagreements.yaml) lists 291 rows: 10 where both drafts labelled the same pair with opposite values, 107 that only draft A wrote and 174 that only draft B wrote. hackathon-starter has 98 of them, almost all the same OAuth providers under two vendor keys (`third_party:github` against `third_party:github_auth`).
