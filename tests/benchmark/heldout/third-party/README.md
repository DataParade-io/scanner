# Third-party development set (formerly "held-out")

> **Status, 2026-12-13: development set.** It was a held-out set until 2026-12-12. On that day we read its per-vendor misses, tuned four rules on its false positives, and rewrote its baseline twice, so its numbers were no longer unbiased and must not be quoted as held-out results. On 2026-12-13 its restrictions were lifted, because a sealed test set now does the held-out job (it lives in a separate private repository). This set is used for root-cause work like the main benchmark: its report prints per-vendor misses and false positives, and its labels are curated through the root-cause loop (see "Root-cause loop" in [`../../README.md`](../../README.md)). Its numbers are development numbers, not test results.
>
> `reports/` is still gitignored. Mismatch files and run records go to `tests/benchmark/history/` like those of the main set. The directory name `heldout/` and the `:heldout` script names stay, to keep paths and history stable. Do not copy a packet from here into `repos/`.

Seven public repositories that no rule was written against when the set was made (before 2026-12-12). They measure third-party vendor detection on code outside the main benchmark, so an improvement that only fits the main benchmark shows up as a gap between the two sets.

This is a separate benchmark root. `benchmark:run`, `benchmark:scorecard`, `benchmark:third-parties`, the census and the corpus tests read `tests/benchmark/repos/` and never see these packets. Do not copy a packet from here into `repos/`. Rules should still be general: do not write a rule for one repository here. If a rule needs a new case, add it to a fixture or to a packet in `repos/`.

## Packets

| Key | Repository | Commit | Language | Licence | Scope |
| --- | --- | --- | --- | --- | --- |
| huginn | huginn/huginn | `c769b539` | Ruby (Rails) | MIT | `app/models`, `app/controllers`, `app/jobs`, `app/importers`, `lib`, `config` |
| koel | koel/koel | `b5a0069b` | PHP (Laravel) | MIT | `app`, `config`, `routes`, `database/seeders` |
| casdoor | casdoor/casdoor | `b347f1a8` | Go | Apache-2.0 | `pp`, `email`, `captcha`, `idv` |
| readthedocs | readthedocs/readthedocs.org | `ea5705ca` | Python (Django) | MIT | `readthedocs`, `requirements` |
| dispatch | Netflix/dispatch | `dd2837e8` | Python (FastAPI) | Apache-2.0 | `src/dispatch`, `pyproject.toml` |
| ai-chatbot | vercel/ai-chatbot | `a8989b52` | TypeScript (Next.js) | Apache-2.0 | `app`, `lib`, `components`, `hooks`, `artifacts` |
| taxonomy | shadcn-ui/taxonomy | `298a8857` | TypeScript (Next.js) | MIT | `app`, `components`, `lib`, `pages`, `config`, `prisma`, `hooks` |

Every manifest pins a full commit. Tests, migrations, static assets and translation catalogs are excluded in each `manifest.yaml`. No C# repository is in the set yet. No private or customer code is used.

## Labels

`repos/<key>/annotations/third_parties.yaml` uses the normal `third-party-labels/1` format. All records are `review_state: proposed`, by `claude-sonnet-5.5` on 2026-12-12. They were bulk-accepted without a reading on 2026-12-12 and then set back to `proposed`, because nobody had reviewed them. A spot check of 11 records against the code found no hard errors. Human review is [DATAP-1033](https://dataparade.atlassian.net/browse/DATAP-1033).

The labels come from reading the code, not from running the scanner. Each record cites the manifest entry, the imports and the call sites by file and line. A script checked that every cited manifest and import line names its package, and `--check-only` checks that every cited file and line exists in the clone. Ruby has no import statement, so Huginn "imports" cite the first line that uses the gem (`Aws::S3`, `Twilio::REST`).

| Packet | Sends data | Uncertain | Declared only |
| --- | ---: | ---: | ---: |
| huginn | 24 | 3 | 0 |
| koel | 25 | 12 | 3 |
| casdoor | 20 | 0 | 1 |
| readthedocs | 10 | 3 | 1 |
| dispatch | 13 | 1 | 0 |
| ai-chatbot | 10 | 8 | 0 |
| taxonomy | 4 | 0 | 0 |
| **All** | **106** | **27** | **5** |

Counts of "Uncertain" are among the vendors that send data. Koel and ai-chatbot are mostly uncertain because the vendor is chosen at run time (an admin picks the LLM provider in Koel, the AI Gateway routes the model in ai-chatbot). Use `Certain recall` when you want a number that leaves these out.

Judgement calls a reviewer should look at:

- Koel records Saloon connectors as `raw_http` against the `saloonphp/saloon` manifest entry. Saloon is an HTTP wrapper, not a vendor SDK.
- Dispatch folds Gmail, Drive, Docs, Calendar and Groups into one `google_workspace` vendor (alias `google`) and Microsoft Teams plus Graph into `microsoft_teams`. The components layer names the Google products separately, so those four reported vendors count as false positives in the report below. They are a naming mismatch, not wrong detections.
- ai-chatbot folds AI Gateway, Vercel Blob and BotID into one `vercel` record. Taxonomy puts Vercel Web Analytics under `vercel` and GitHub login plus the star-count fetch under `github`.
- Casdoor names are `microsoft`, `gmail`, `wechat_pay` and `alibaba_cloud`; captcha vendors carry `non_personal` because only a token is sent.
- Huginn user-configured endpoints (Website, Post, Webhook, RSS, FTP, MQTT, SMTP) are not vendors. OpenAI, Gmail and Jira are uncertain because the base URL or host is user-supplied.

## Run

```bash
pnpm run benchmark:materialize:heldout        # clones the seven pinned commits into heldout/third-party/.cache/ (gitignored)
pnpm run benchmark:third-parties:heldout      # all labels, prints the report with per-vendor misses and false positives
pnpm run benchmark:third-parties:heldout:mismatches   # also writes the mismatch file to tests/benchmark/history/mismatches/
pnpm run benchmark:third-parties:heldout -- --write-report    # also writes reports/ here (gitignored, do not commit)
pnpm run benchmark:third-parties:heldout -- --check-only      # check cited files and lines against the clones, no scan
pnpm run benchmark:third-parties:heldout -- huginn koel       # named packets only
```

The scripts take `--root <dir>` (relative to the package root): `node dist/tests/benchmark/scripts/materialize-repo.js --root tests/benchmark/heldout/third-party --all` and `node dist/tests/benchmark/scripts/run-third-party-report.js --root tests/benchmark/heldout/third-party`. Clones, report and packets all live under that root.

Compare against the main set with `pnpm run benchmark:third-parties -- --accepted-only`. A rule change that lifts recall on the main set but not here is overfit.

## Baseline

Run on 2026-12-12 with `enableAiInference: false`, all labels counted. "Develop" is `origin/develop` at `a032fe0d`, after the SDK mapping rules chosen from benchmark misses (#179). "Popular SDKs" adds 118 vendor rules chosen from public ecosystem popularity (the official SDK packages of widely used SaaS and API vendors), independently of both sets: no rule was picked from a miss list or from the labels of either set.

| Set | Scanner | Gold | Predicted | Recall | Certain recall | Vendor recall | Precision | No SDK mapping | Raw HTTP missed | Provenance wrong |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Held-out | develop | 106 | 32 | 22.6% | 27.8% | 23.6% | 78.1% | 45 | 36 | 1 |
| Held-out | popular SDKs | 106 | 38 | 28.3% | 35.4% | 29.2% | 81.6% | 40 | 35 | 1 |
| Main benchmark | develop | 234 | 99 | 38.0% | 41.7% | 39.3% | 92.9% | 44 | 98 | 3 |
| Main benchmark | popular SDKs | 234 | 101 | 38.9% | 41.7% | 40.2% | 93.1% | 42 | 98 | 3 |

Held-out by packet with the popular SDK rules:

| Packet | Gold | Predicted | Recall | Certain recall | Vendor recall | Precision | No SDK mapping | Raw HTTP missed | Provenance wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ai-chatbot | 10 | 2 | 10.0% | 50.0% | 10.0% | 50.0% | 8 | 1 | 0 |
| casdoor | 20 | 6 | 30.0% | 30.0% | 30.0% | 100.0% | 8 | 6 | 0 |
| dispatch | 13 | 12 | 61.5% | 58.3% | 61.5% | 66.7% | 4 | 1 | 0 |
| huginn | 24 | 6 | 16.7% | 19.0% | 20.8% | 83.3% | 6 | 13 | 1 |
| koel | 25 | 3 | 12.0% | 23.1% | 12.0% | 100.0% | 13 | 9 | 0 |
| readthedocs | 10 | 4 | 40.0% | 42.9% | 40.0% | 100.0% | 1 | 5 | 0 |
| taxonomy | 4 | 5 | 100.0% | 100.0% | 100.0% | 80.0% | 0 | 0 | 0 |
| **All** | **106** | **38** | **28.3%** | **35.4%** | **29.2%** | **81.6%** | **40** | **35** | **1** |

- Held-out recall 30 of 106 (develop 24). Main benchmark recall 91 of 234 (develop 89). The gain generalises: the held-out set gains 5.7 points, against 0.9 on the main set.
- Precision did not fall on either set. A first draft of the rules added false positives (own-code names such as a `LemonSqueezy` integration namespace, a `CHARGEBEE_*` constant, a `Pusher` namespace, and `rollbar/rollbar` listed as a suggested package in a `composer.lock`). Those patterns were narrowed or dropped before the numbers above.
- Misses by cause on held-out: 40 `no_sdk_mapping`, 35 `raw_http_missed`, 1 `provenance_wrong`. Declared-only: 5, none reported by the scanner.
- Precision is a floor: the Google Workspace and Vercel naming gaps described above still count as false positives.
- Most remaining misses are raw HTTP to vendor hosts and vendors that the rules do not name.
