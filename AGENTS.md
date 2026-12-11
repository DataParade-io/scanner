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
