# Held-out third-party vendor set

Seven public repositories that no rule was written against. They measure third-party vendor detection on code the rules have not seen, so an improvement that only fits the main benchmark shows up as a gap between the two sets.

This is a separate benchmark root. `benchmark:run`, `benchmark:scorecard`, `benchmark:third-parties`, the census and the corpus tests read `tests/benchmark/repos/` and never see these packets. Do not copy a packet from here into `repos/`, and do not write or tune a rule against these repositories. If a rule needs a new case, add it to a fixture or to a packet in `repos/`.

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

`repos/<key>/annotations/third_parties.yaml` uses the normal `third-party-labels/1` format. All records are `review_state: proposed`, `proposed_by: claude-sonnet-5.5`, `proposed_at: 2026-12-12`. A person has to accept them before they count as headline gold.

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
pnpm run benchmark:third-parties:heldout      # all proposed labels, prints the report
pnpm run benchmark:third-parties:heldout -- --write-report    # also writes reports/third-party-vendors.{json,md} here
pnpm run benchmark:third-parties:heldout -- --check-only      # check cited files and lines against the clones, no scan
pnpm run benchmark:third-parties:heldout -- huginn koel       # named packets only
```

The scripts take `--root <dir>` (relative to the package root): `node dist/tests/benchmark/scripts/materialize-repo.js --root tests/benchmark/heldout/third-party --all` and `node dist/tests/benchmark/scripts/run-third-party-report.js --root tests/benchmark/heldout/third-party`. Clones, report and packets all live under that root.

Compare against the main set with `pnpm run benchmark:third-parties -- --accepted-only`. A rule change that lifts recall on the main set but not here is overfit.

## Baseline

Scanner: `origin/develop` at `52ae32b5` (DATAP-819), unchanged. Run on 2026-12-12 with `enableAiInference: false`, all proposed labels counted. Full output: `reports/third-party-vendors.md` and `.json`.

| Packet | Gold | Predicted | Recall | Certain recall | Vendor recall | Precision | No SDK mapping | Raw HTTP missed | Provenance wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ai-chatbot | 10 | 1 | 0.0% | 0.0% | 0.0% | 0.0% | 9 | 1 | 0 |
| casdoor | 20 | 5 | 25.0% | 25.0% | 25.0% | 100.0% | 9 | 6 | 0 |
| dispatch | 13 | 11 | 53.8% | 50.0% | 53.8% | 63.6% | 5 | 1 | 0 |
| huginn | 24 | 4 | 8.3% | 9.5% | 12.5% | 75.0% | 8 | 13 | 1 |
| koel | 25 | 2 | 8.0% | 15.4% | 8.0% | 100.0% | 13 | 10 | 0 |
| readthedocs | 10 | 3 | 30.0% | 42.9% | 30.0% | 100.0% | 2 | 5 | 0 |
| taxonomy | 4 | 3 | 50.0% | 50.0% | 50.0% | 66.7% | 2 | 0 | 0 |
| **All** | **106** | **29** | **19.8%** | **25.3%** | **20.8%** | **75.9%** | **48** | **36** | **1** |

- Recall 21 of 106. Certain recall 20 of 79. Vendor recall 22 of 106. Precision 22 of 29.
- Misses by cause: 48 `no_sdk_mapping` (SDK route, not reported), 36 `raw_http_missed`, 1 `provenance_wrong` (Huginn Raindrop: reported, but not at a cited file).
- Declared-only: 5, none reported by the scanner.
- False positives (7): `open-meteo` (ai-chatbot; the scanner spells the name with a hyphen, the label is `open_meteo`, so ai-chatbot precision is 0.0% from a naming gap); `gmail`, `google_calendar`, `google_docs`, `google_drive` (dispatch; the label is `google_workspace`); `google_identity` (huginn; Google OAuth login, not labelled as a separate vendor); `shadcn` (taxonomy; not a vendor the app sends data to). Four of the seven are naming granularity, so treat precision as a floor and read `reports/third-party-vendors.md` per packet.
- Most misses are vendors the rules do not know: raw HTTP to vendor hosts (Koel Saloon connectors, Huginn agents, Casdoor captcha and payment providers) and SDKs in Ruby, PHP and Go.
