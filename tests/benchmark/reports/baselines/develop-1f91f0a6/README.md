# Baseline: develop at 1f91f0a6 (2026-12-11)

The scores after the unified rule system (DATAP-1004) and the DATAP-967 merges (#143, #144, #145). Compare later rule changes against these. The earlier baseline is `../develop-aa430774/`.

- `four-layer-scorecard.md` and `.json`: `node dist/tests/benchmark/run-four-layer-scorecard.js <36 keys> --write-report ...`. Accepted labels only.
- `third-parties.md`: `node dist/tests/benchmark/scripts/run-third-party-report.js <36 keys>`. Accepted, proposed and needs_adjudication labels.

Packets: the 36 corpus repos that the previous baseline used, without nopcommerce. Not run: nopcommerce (the scan does not finish on current develop), medusa and yjdh-employee (no local clone). posthog-user is now cloned but stays out, so the packet set matches the previous baseline.

| Layer | Recall | Precision |
| --- | --- | --- |
| Occurrences | 80.0% (44/55) | 1.5% (44/2855) |
| Data items | 86.7% (104/120) | 63.6% (68/107) |
| Components | 15.3% (62/404) | 35.2% (62/176) |
| Data flows | 5.6% (10/178) | 1.4% (10/706) |
| Third parties (vendor at the labelled site) | 29.9% (of 204) | 91.4% (of 70) |

This is a scorecard plus third-party report, as for the previous baseline. It is not a frozen `baseline-artifact/1`: `benchmark:freeze` needs the full corpus and a passing readiness check.
