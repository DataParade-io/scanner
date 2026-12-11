# Baseline: develop at 87f8e67e plus the flow-subtype match (2026-12-11)

The scores with the flow concept rule of DATAP-819: a predicted `database_query` flow matches a gold flow with the generic `data_transfer` concept. Compare against `../develop-1f91f0a6/`, which has the same packets and the exact data-category match; the superset category match (#174) did not change its numbers.

- `four-layer-scorecard.md` and `.json`: `run-four-layer-scorecard` logic over the 36 keys of the previous baseline, accepted labels only. The scan is develop `87f8e67e` with this change.
- No `third-parties.md`: the change does not touch the third-party report, so `../develop-1f91f0a6/third-parties.md` still applies.

Packets: the 36 corpus repos of `develop-1f91f0a6`. Not run: nopcommerce (the scan does not finish), medusa and yjdh-employee (no local clone).

| Layer | Recall | Precision |
| --- | --- | --- |
| Occurrences | 80.0% (44/55) | 1.5% (44/2855) |
| Data items | 86.7% (104/120) | 63.6% (68/107) |
| Components | 15.3% (62/404) | 35.2% (62/176) |
| Data flows | 6.2% (11/178) | 1.6% (11/706) |

Newly matched gold flow: `directus-local-get-user-id`.

This is a scorecard, not a frozen `baseline-artifact/1`.
