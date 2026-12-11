# Baseline: develop at aa430774 (2026-12-08)

The scores before the unified rule system (DATAP-1004). Use them to compare after the rule-pack PRs merge.

- `four-layer-scorecard.md` and `.json`: `node dist/tests/benchmark/run-four-layer-scorecard.js <37 keys>`. Accepted labels only.
- `third-parties.md`: `node dist/tests/benchmark/scripts/run-third-party-report.js`. Accepted, proposed and needs_adjudication labels.

Packets: the 37 corpus repos that were materialized locally. Not run: medusa, posthog-user, yjdh-employee (no local clone).

| Layer | Recall | Precision |
| --- | --- | --- |
| Occurrences | 82.0% (50/61) | 1.6% (48/2968) |
| Data items | 87.8% (115/131) | 64.1% (75/117) |
| Components | 14.9% (62/417) | 35.0% (62/177) |
| Data flows | 10.7% (20/187) | 2.3% (20/858) |
| Third parties (vendor at the labelled site) | 26.9% (of 234) | 90.4% (of 73) |
