# Agent Instructions

## Project management with Kanbus

Use Kanbus for task management.
Why: Kanbus task management is MANDATORY here; every task must live in Kanbus.
When: Create/update the Kanbus task before coding; close it only after the change lands.
How: See CONTRIBUTING_AGENT.md for the Kanbus workflow, hierarchy, status rules, priorities, command examples, and the mistakes to avoid. Never inspect project/ or issue JSON directly (including with cat or jq); use Kanbus commands only.
Performance: Prefer kbs (Rust) when available; kanbus (Python) is equivalent but slower.
Warning: Editing project/ directly violates The Way. Do not read or write anything in project/; work only through Kanbus.


## Rules, not code (DATAP-1004)

Every detection heuristic goes in a rule pack, not in `src/`. A heuristic is a regex, a name list, a
keyword vocabulary or a classification table that decides what code means. Packs are
`patterns/*.rules.yaml` files in the `rules/v1` format. Code reads them with
`getRuleEngine().pack(name, kind)`. Never write an inline regex or word list in `src/`. Details:
[docs/rules/README.md](docs/rules/README.md).

Add a rule:
- Pick the pack whose description fits, or create `patterns/<pack>.rules.yaml`. `pack:` equals the
  file name. `kind:` selects the settings and outcome shapes (`src/rules/kinds*.ts`). A new kind
  goes in a `kinds*.ts` file.
- The rule id is `<pack>/<name>` and is unique across all packs. The loader rejects any other id.
- A rule needs `reason` and at least one positive and one negative fixture. A rule without them
  does not load, and a pack that does not load stops the scanner at startup.
- A name list is `match.words`, not a TypeScript `Set`. Read it with `wordList(pack, signal)`
  (`src/rules/word-list.ts`).
- Run `npx -y pnpm@9 exec jest tests/unit/rules`. `rule-fixtures.spec.ts` runs every fixture of every rule.
- Run `pnpm run rules:catalog` and commit the new `docs/rules/catalog.md`. `rules-catalog.spec.ts`
  fails when it is stale.

Two guards fail the unit tests (`tests/unit/rules/inline-regex-guard.spec.ts`). They read
`docs/rules/inline-regex-allowlist.yaml`:
- Inline regex: a file in `src/` may hold regexes only if listed, with the exact count, a reason and
  (for `parser` and `utility`) a note. Reasons: `parser`, `utility`, `rule-engine`, `eval-tooling`.
  `not-migrated` is banned.
- Vocabulary (`src/rules/inline-vocabulary.ts`): a string collection with 5 or more literals
  must be listed under `vocabularies:`. Reasons: `type-enumeration`, `display-names`,
  `parser-keywords`, `config`, `plumbing`, `eval-tooling`. A detection vocabulary has no reason; it is a pack.

Provenance: a fact carries `producedByRules` (ids). Build the list with `mergeRuleIds`,
`ruleIdField`, `addRuleIds`, `regexRuleField` or `traceRules(fn)` from `src/rules/provenance.ts`
and `src/rules/trace.ts`. Do not sort or invent ids by hand. `attachRuleCatalog`
(`src/core/pipeline/rule-catalog.ts`) looks up every id in the engine, lists each rule once in
`ScanResult.rules`, and removes an id that is not a loaded rule from the facts.

Commands:
- `pnpm run rules:catalog` regenerates `docs/rules/catalog.md`.
- `pnpm run rules:regex-report` prints inline regex and vocabulary counts per file and reason.
- `pnpm test` runs the unit tests, including the rule tests.

A `rules:compare` before/after script is coming in a separate PR.

## Improving the scanner with evaluations

To improve detection, follow the loop in [docs/eval-improvement-loop.md](docs/eval-improvement-loop.md): measure, root-cause every mismatch, fix the scanner or the label, and measure again, one pull request per round. Never open the sealed test set.

## Shipping a scanner update

The scanner is never published to npm on its own. It ships inside `@dataparade/cli`, which is built and released from the private monorepo `DataParade-io/dataparade` (folder `cli/`). Merging to `main` here (via the usual `develop` → `main` pull request) only makes a new scanner commit, and the release workflow tags a version and updates `CHANGELOG.md`. No user gets the change until a new CLI is released.

To ship a scanner change to users, after it is merged to `main` here:

1. In the monorepo, on a branch from `main`, change the pin in `cli/package.json` `devDependencies` to the new scanner commit:
   `"@dataparade/scanner": "github:DataParade-io/scanner#<full main sha>"`.
2. Regenerate the lockfile with **pnpm 9** (`pnpm install`). CI uses pnpm 9; pnpm 10+ rewrites the lockfile and the frozen install in CI then fails.
3. Build: `pnpm --filter @dataparade/cli build`. This runs `cli/scripts/ensure-scanner-built.mjs` (compiles the pinned scanner if pnpm skipped it), `tsc`, then `cli/scripts/vendor-scanner.mjs` (copies the scanner's `dist/src`, `patterns/` and licence into `cli/dist/vendor/scanner/` and rewrites imports). If it reports a scanner dependency mismatch, copy the scanner's new runtime dependency ranges into `cli/package.json` `dependencies`.
4. Test: `pnpm --filter @dataparade/cli test`.
5. Set the next CLI version in `cli/package.json` `version` (patch for fixes, minor for new behaviour).
6. Commit with a conventional commit that names the scanner change, for example `fix(cli): release 0.1.7 with scanner <short sha> (DATAP-123)` or `feat(cli): …`. Open a pull request to `main`; `main` is protected and needs the `e2e/local` check.
7. After it merges, release the CLI: push the tag `cli-v<version>` (`git tag cli-v0.1.7 && git push origin cli-v0.1.7`), or run **Actions → Release CLI** on `main` with the same version. `.github/workflows/cli-release.yml` checks the version matches `cli/package.json`, builds and tests, syncs the source to `DataParade-io/dataparade-cli`, and publishes `@dataparade/cli` to npm by trusted publishing (no npm token).

A commit message alone does not publish anything: the CLI release needs the version bump (step 5) and the tag or manual run (step 7). Releases are a person's decision; do not push a `cli-v*` tag unless asked. The full procedure is `docs/cli/RELEASING.md` in the monorepo.
