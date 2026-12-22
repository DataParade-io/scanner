# Evaluation-driven improvement: the agent playbook

This is how an agent improves the scanner. It is a loop: measure, find out why each result is wrong, fix the scanner or fix the label, and measure again. Each pass through the loop is one pull request.

Read this file, [AGENTS.md](../AGENTS.md) and [tests/benchmark/README.md](../tests/benchmark/README.md) before you start. AGENTS.md has the repository rules (Kanbus, rules not code, shipping). The benchmark README has the data formats, the label conventions and the commands in detail. This file is the working method that ties them together.

## The loop

1. **Measure.** Run the benchmark for your layer with mismatches on, on both the main set and the development set. The run writes a run record to `tests/benchmark/history/runs/` and a mismatch file to `tests/benchmark/history/mismatches/`.
2. **Root-cause every mismatch.** Give each one a cause:
   - `scanner_miss`: the scanner should find it and doesn't;
   - `scanner_false_positive`: the scanner reports something that isn't there;
   - `label_wrong`, `label_missing`: the label is wrong or absent;
   - `naming_mismatch`, `identity_model`: both are right, but they name or group the thing differently;
   - `scope_mismatch`: the code is outside the packet's scope, or the label covers code the scanner doesn't read;
   - `uncertain`: the code doesn't settle it.

   Read the code for every case you classify. Don't guess from names.
3. **Fix.** Make one of two kinds of change, never both in one pull request:
   - **A scanner round** changes `src/` and `patterns/`, and never labels. Group the misses by mechanism, and fix the mechanisms that fix the most misses on both sets.
   - **A label pass** changes labels only, and only where the code proves the label wrong, missing or duplicated. Cite the file and line.
4. **Measure again**, on the committed tree, so that the run record is not marked dirty. Report the numbers before and after, on both sets.
5. **Open a pull request** to `develop`, with the numbers, the root-cause counts and a ranked "Next round" list. The next round starts from that list.

The loop never ends. A layer is never finished; it only gets better or reaches the limit of its labels.

## The three kinds of evaluation set

| Set | Where | What you may do |
| --- | --- | --- |
| **Main benchmark** | `tests/benchmark/repos/` | Everything: run it, read its labels, root-cause its mismatches, tune rules on it. Its numbers are optimistic. |
| **Development sets** | `tests/benchmark/heldout/<layer>/` | Run them, read them and root-cause them like the main set. Rules must still be general. They exist to catch overfitting: a change that lifts the main set but not the development set is overfit. |
| **Sealed test set** | A separate private repository | **Never open it, clone it, read it or score against it.** Only an isolated agent, started by a person for that purpose, may touch it, and it reports totals only. It is scored at the end of a milestone, when a person decides. |

Development sets exist today for third parties, components, data flows, trust boundaries and STRIDE. Layers without one (data items, occurrences) can be overfit with no warning. Building a development set for a layer is good work in its own right (see "Building a new set").

## The development-set gate

A round or pass on a layer that has a development set merges only if the development set improves, or holds with a stated reason why the change generalises. A gain on the main set alone is overfitting and is rejected, not merged with a note. Report the development-set numbers first and the main-set numbers second, labelled "tuned on".

For each new rule, say how it describes a framework, library or vendor in general. A rule that fires only on the repositories it was written from is removed. The goal is a scanner that finds data flows in code nobody has labelled, not a higher number on a set we can see.

For data flows, work backward: start from each labelled flow and find the first link the scanner missed (source, sink, data, or the flow link). Choose work by how many labelled flows it unblocks, on the development set first.

## Rules that keep the numbers honest

- **Rules, not code.** Every heuristic is a rule in `patterns/*.rules.yaml`, with positive and negative fixtures (AGENTS.md). `src/` gets only general mechanisms that rules drive.
- **No rule for one repository.** A rule must describe how a framework, library or vendor works, never a file or name in one benchmark repository. Repository names may appear in test fixtures and comments only.
- **Never label from scanner output.** New labels come from reading the code. When you build a new set, label every packet before the scanner runs on it, and don't look at its output while labelling.
- **Audit matches too.** Every label pass also checks a seeded random sample of 25 matched labels per set (`review_method: audit_matched_sample`, with the seed recorded). Fixing only mismatches drifts the labels toward the scanner.
- **Report both numbers.** A label pass reports the metrics with and without its mismatch-driven fixes.
- **Record provenance** on every label you change (benchmark README, "Review provenance"):
  - `review_method`;
  - `adjudicated_in_run`;
  - `reviewed_by`: your model name;
  - `reviewed_at`: quoted.

  Never write a person's name as reviewer unless that person read the label.
- **Precision floors.** Don't trade precision for recall. On the third-party layer, precision must stay at or above 96% on both sets. On other layers, precision must not fall without a stated cause.
- **Owner decisions.** Some mismatches are really definitions: what counts as a component, a vendor or a flow. Existing decisions are listed in the benchmark README conventions. A new one needs a person: write the question in the pull request and continue with other work.

## Commands

Use pnpm 9: call `npx -y pnpm@9.15.9 <script>` directly. Don't put the command in a shell variable; zsh then fails to run it.

| Layer | Main set | Development set |
| --- | --- | --- |
| Third-party vendors | `benchmark:third-parties:mismatches` | `benchmark:third-parties:heldout:mismatches` |
| Components, data items, occurrences, data flows | `benchmark:scorecard:mismatches` | `benchmark:scorecard:components-dev:mismatches` (components only) |
| Trust boundaries | `benchmark:boundaries:mismatches` | `benchmark:boundaries-dev:mismatches` |
| STRIDE threats | `benchmark:stride` | `benchmark:stride-dev` (`benchmark:stride-dev:mismatches`) |
| LINDDUN applicability | `benchmark:linddun:mismatches` | `benchmark:linddun-dev:mismatches` |
| Stored fields (census of schema files) | `benchmark:stored-fields:mismatches` | none yet; `--root <dir>` scores another benchmark root, in or outside this repository |

The first run needs the clones: `benchmark:materialize`, `benchmark:materialize:heldout` and `benchmark:materialize:components-dev`. If another worktree already has them, copy them with `cp -cR`. Don't clone them again.

Run tests with `npx -y pnpm@9.15.9 exec jest --maxWorkers=3` when the machine is busy. Never use a broad `pkill` or `killall`: other agents' benchmark runs share the machine. Kill only the process IDs you started.

## Working with other agents

- Each agent works in its own git worktree and branch from `origin/develop`. Never use a bare `git stash`; the stash stack is shared across worktrees.
- One layer per agent at a time. Scanner rounds and label passes on the same layer may run in parallel, because one changes code and the other changes labels. Don't run two scanner rounds on the same layer.
- A pull request that touches the gold labels updates `tests/fixtures/baseline/pins/corpus-gold.digest`. It must match `digestCorpusGold`. If two label pull requests conflict there, recompute it; don't merge it by hand.
- After another pull request merges, rebase, rerun your measurements, and update your pull request's numbers before asking for a merge.
- Commits use conventional messages. Never use `--no-verify`. If the LeftBlock pre-commit check flags a fixture, change the fixture (for example, use a placeholder instead of an address); don't skip the check.

## Pull requests

Title: `Scanner round N: <layer>` or `<Layer> label pass N`. The body has:
- what changed, by mechanism (rounds) or by root cause (passes);
- before and after on the main set and the development set: recall, precision, and certain or macro recall where the report has them;
- false positives added or removed;
- suspected label problems (rounds) or suspected scanner gaps (passes), for the next pass or round;
- questions for a person;
- a ranked "Next round" list.

**The CI comment is the source of truth for merge numbers.** The `Benchmark PR numbers` workflow (`.github/workflows/benchmark-pr.yml`) reruns every benchmark script at the pull request's head commit and at its merge-base with the base branch, and keeps one comment on the pull request up to date with base, head and the difference per layer. The numbers come from the run records the scripts write; a script that fails shows as FAILED with the end of its log. Merge on those numbers, not on the numbers written in the body. The workflow finds `benchmark:*` scripts by the reporter they run, so a new development set's script is measured once it is in `package.json`. It never runs the sealed test set. Pull requests from forks are skipped.

Don't merge your own pull request. A reviewer checks the diff for rules written for one repository, inline regexes in `src/` and label changes made without reading the code, then merges it.

## Building a new set

A development set for a layer that has none:
- 6–8 public, permissively licensed repositories that are in no other set, across the main frameworks;
- a person or an isolated agent checks them against the sealed set first (you can't see it), reporting only which candidates are safe to use;
- labels come from reading the code, before the scanner ever runs on them. Each label's scope lists only the files read in full;
- a `--root` option on the layer's scorer, plus `benchmark:*` scripts like the components development set's;
- one baseline run, after every label is committed.

The components development set (`tests/benchmark/heldout/components/README.md`) is the model.

## Where to start

Read the newest pull request for a layer: it ends with a "Next round" list. State on 2026-12-16, development set first, main set (tuned on) second:

| Layer | Development set | Main set |
| --- | --- | --- |
| Data flows, full match | 46.9% (167/356) | 18.2% (27/148) |
| STRIDE threats | 4.6% | 89.6% |
| Boundary crossings | 18.6% | 77.3% |
| LINDDUN threats | 28.2% | 32.7% |
| Components | 57.9% | 71.9% |
| Data items | 73.3% | 77.1% |
| Third-party vendors | 99.1% | 95.2% |

Data flows are the main goal. Finish the open draft for data flows round H first. Do not start another flow round on the development set's repositories until a person has decided on a blind check with fresh repositories.

## Practical notes

- Merge a pull request before you start the next round on the same layer. Do not stack pull requests.
- Do not wait with `pgrep -f <name>`: the loop matches its own command and never ends. Wait for the result file, with a time limit.
- CI does not start when a pull request is retargeted. Push a commit, or close and reopen it.
- Recompute `corpus-gold.digest` and regenerate `docs/rules/catalog.md` when they conflict. Do not merge them by hand.
- A unit test that times out under load must pass when it runs alone with `--testTimeout=120000`.
