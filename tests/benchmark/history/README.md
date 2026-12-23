# Evaluation run log

Every scoring evaluation run writes one small JSON record of its headline metrics, so metrics can be charted over time. One file per run, so parallel branches never conflict.

## Format

Path: `runs/<UTC yyyymmddThhmmssZ>-<eval>-<set>-<short sha>.json`, for example `runs/20261212T123530Z-third-party-benchmark-a032fe0d.json`.

```json
{
  "schema": "eval-run/1",
  "eval": "third-party",
  "set": "benchmark",
  "recorded_at": "2026-12-12T12:35:30.000Z",
  "scanner_commit": "<full sha>",
  "dirty": false,
  "source": "run",
  "metrics": { "gold": 234, "recall": 0.38 },
  "labels_hash": "<sha256>",
  "rules_hash": "<sha256>",
  "packets": 37,
  "duration_s": 812.4,
  "failed_packets": { "count": 0 },
  "note": "optional short string"
}
```

| Field | Meaning |
| --- | --- |
| `eval` | `third-party`, `scorecard`, `boundaries`, `stride`, `linddun` or `stored-fields` |
| `set` | `benchmark` (the normal corpus), `heldout` (`--root tests/benchmark/heldout/third-party`), `components-dev` (scorecard with `--root tests/benchmark/heldout/components`), `data-flows-dev` (scorecard with `--root tests/benchmark/heldout/data-flows`), `boundaries-dev` (boundary report with `--root tests/benchmark/heldout/boundaries`), `stride-dev` (STRIDE report with `--root tests/benchmark/heldout/stride`) or `linddun-dev` (LINDDUN report with `--root tests/benchmark/heldout/linddun`). A scorecard or label-report run on another `--root heldout/<name>` is recorded as `<name>-dev`, which must be listed in `EVAL_SETS`. `private` is the stored-field report on a `--root` outside this repository; its run records are written under that root, not here |
| `recorded_at` | When the run happened, ISO UTC |
| `scanner_commit` | Full sha of the commit measured |
| `dirty` | `run` records: the work tree differed from that commit, not counting `tests/benchmark/history/`. `reconstructed` records: always `false`, the numbers are tied to the named commit |
| `source` | `run` (written by the eval script) or `reconstructed` (backfilled from a report or log that already existed) |
| `metrics` | Flat numbers only. Recall, precision and accuracy are fractions from 0 to 1, the rest are counts. A metric that cannot be computed is left out |
| `labels_hash` | sha256 over the sorted relative paths and contents of the label files the run read (third-party: `third_parties.yaml`; boundaries, stride and linddun: `boundaries.yaml`, `stride.yaml` or `linddun.yaml`; scorecard: the layer annotation files, `third_parties.yaml` and `layer-scopes.yaml` of each packet). Two records with the same hash scored the same labels |
| `rules_hash` | sha256 over every `patterns/**/*.yaml`. The same hash means the same rule files |
| `packets` | Number of packets scored |
| `duration_s` | Wall time of the run in seconds |
| `failed_packets` | `{ "count": n, "keys": [...] }`. A failing packet aborts the run today, so a written run record has `count: 0` |
| `note` | Optional. Reconstructed records say where the numbers came from |

The five fields `labels_hash`, `rules_hash`, `packets`, `duration_s` and `failed_packets` are always present. They are `null` in reconstructed records, because those values cannot be recovered and are not estimated.

Reconstructed records that came from a printed table carry rates rounded to 0.1%. Records from a JSON report carry the exact fractions.

## When a record is written

- `pnpm run benchmark:third-parties`, `benchmark:third-parties:heldout`, `benchmark:scorecard`, `benchmark:boundaries`, `benchmark:stride`, `benchmark:linddun` and `benchmark:stored-fields` write one at the end of a normal run, through `record-run.ts`.
- `--no-history` skips it.
- Nothing is written for `--check-only`, `--elements`, or a run limited to named packets (a subset is not comparable with a full run).
- `--accepted-only` runs, and scorecard runs with other review states, are written with a `note` that says so. Filter them out before you chart.

## Metrics per eval

third-party (vendor level, from `third-party-report/1` totals):

- `gold`: labelled vendors. `predicted`: vendors the scanner reports in scope.
- `recall`: gold vendors reported at a labelled manifest, import or call site. `certain_recall`: the same without labels marked uncertain. `vendor_recall`: the vendor reported anywhere. `precision`: predicted vendors that are gold.
- `no_sdk_mapping`, `raw_http_missed`, `provenance_wrong`: count of misses by cause.
- Declared-only findings (a manifest names the vendor and no call was found; the component has `declaredOnly: true`) are not predictions. `predicted` and `precision` leave them out. A declared-only finding of a vendor whose label says it sends data stays a miss. Records from before 2026-12-13 counted them as calls; `recall_as_called` and `precision_as_called` give the old definition for the same run.
- `declared_only_gold`: labels of vendors that are declared only (`sends_data: false`). `declared_only_matched`: of those, vendors the scanner reports as declared only. `declared_only_recall`: matched over gold. `declared_only_not_in_gold`: declared-only findings with no label. `declared_only_precision`: matched over matched plus not in gold. `declared_only_sends_data_gold`: declared-only findings of vendors labelled as sending data (misses, not predictions). All of these also exist with the `real_` prefix. Older records have none of these keys.
- `cdn_predicted`: predicted vendors that the scanner marks as public CDNs (`cdn: true`; counted in `predicted` and `precision` like any vendor). `cdn_false_positives`: of those, the ones with no label. Also with the `real_` prefix. Records from before 2026-12-13 (round 4) have neither.
- The keys above cover every packet, scanner fixtures (packets whose key starts with `scanner-fixtures`) included, as the series always did.
- `real_*` keys cover real repositories only, the report's "All" row: `real_gold`, `real_predicted`, `real_recall`, `real_certain_recall`, `real_precision`, each with `_lower` and `_upper` Wilson 95% bounds (except gold and predicted), and `real_macro_recall`, the mean of the per-repo recalls over repos that have gold vendors. Records from before this change have no `real_*` keys.

scorecard (four layers, accepted labels; from the scorecard vector):

- Per layer `occurrences`, `data_items`, `components`, `data_flows`: `<layer>_recall` and `<layer>_precision`, with `<layer>_gold` (the recall denominator, gold cases) and `<layer>_predicted` (the precision denominator, scanner findings). Layers that are not computable in a run are left out.
- `<layer>_precision_cap`: the closed-world precision cap, the precision the run would have if every accepted gold record in the precision scope were matched (min(gold in scope, predicted) / predicted). Precision cannot exceed it; a cap far below 1 means the scope holds many more predictions than labels.
- `<layer>_predicted_read_scope`, `<layer>_precision_read_scope`, `<layer>_precision_cap_read_scope`: the same counted over the read scope, the fully labelled files plus the layer's `partial_scope_files` (files read and not fully labelled). Since the owner decision of 2026-12-14 headline precision counts only fully labelled files; the read scope is the definition used before it, so runs on both sides of a scope change compare. Present when the read scope holds a prediction. Records before 2026-12-14 (occurrences measurement PR) have none of these keys.
- Records before 2026-10-01 come from `scorecard-vector/2`, where the occurrences layer was named `mentions` (renamed in bd9f7ac3). It is stored as `occurrences_*`.
- The packet set differs between runs (2 to 40 packets). The `note` of a reconstructed record gives the count; a run record does not. Compare series only for similar packet counts.

boundaries (labelled trust-boundary cases):

- `element_labels`, `element_hits`, `element_accuracy`: the innermost boundary kind of labelled elements.
- `flow_labels`, `flow_hits`, `flow_accuracy`: the crossing decision of labelled flows. `flow_recall` and `flow_precision` treat crossing as the positive class. `flow_false_positives`, `flow_false_negatives`: counts.

stride (labelled STRIDE statuses):

- `labels`: labelled threats. `hits`: labels the scanner matched. `decided`: labels where the scanner chose a status. `recall`, `precision`: over those (`precision` is over labelled decisions only). `unlabeled_decisions`: scanner decisions with no label, whose correctness is unknown.
- `decisions`: all scanner decisions (`decided` plus `unlabeled_decisions`). `labelled_decision_share`: `decided` over `decisions`. `precision_lower` and `precision_upper`: the precision of all decisions when every unlabelled decision is wrong or right. Records from before the STRIDE measurement fix (2026-12-14) have none of these keys, and they keyed flows by the data-flows identity and read the whole clone, so their numbers are not comparable with later records.

linddun (LINDDUN applicability labels, `tests/benchmark/README.md` "LINDDUN labels"):

- `labels`: counted labels. `positives`: `applies` labels. `hits`: `applies` labels the scanner applies. `negatives`: `not_applicable` labels. `false_positives`: `not_applicable` labels the scanner applies.
- `recall` = hits / positives. `precision` = hits / (hits + false_positives). `negative_pass_rate` = (negatives - false_positives) / negatives.
- Per category, with the lowercase code as prefix (`l_`, `i_`, `nr_`, `d_`, `dd_`, `u_`, `nc_`): `<c>_positives`, `<c>_hits`, `<c>_false_positives`, `<c>_recall`, `<c>_precision`. A category with no labels, or a rate with a zero denominator, is left out.
- `unlabeled_decisions`: scanner categories on element and category pairs with no label (counted, not scored).

## Mismatch files

`mismatches/<same name as the run record>.json` (third-party only) lists every mismatch of one run, written by `pnpm run benchmark:third-parties:mismatches` and `benchmark:third-parties:heldout:mismatches`. Schema `third-party-mismatches/1`: `run_record` (file name in `runs/`, or null with `--no-history`), `set`, `scanner_commit`, `dirty`, and `mismatches[]`. Each mismatch has `id`, `packet`, `kind` (`miss` or `false_positive`), `vendor`, `cause` (`no_sdk_mapping`, `raw_http_missed`, `provenance_wrong`, `false_positive`), `route`, `uncertain`, `label_evidence`, `scanner_evidence`, and the classification: `root_cause`, `note`, `action` (empty until someone has read the code), with optional `fix`, `label_change`, `carried_from` (the earlier mismatch file whose classification the entry carries over, same cause and evidence) and `reread` (a carried entry that was read again and corrected). After the root-cause pass the file also has an `audit` block (seed, pool, sample size, errors found, per-record results) and, since pass 4, a `decisions` block (judgment calls that are not one mismatch: conventions applied, renames, records kept or deleted, items flagged for the owner). The process is in `../README.md`, "Root-cause loop".

`mismatches/<same name as the run record>.json` for the scorecard components layer is written by `pnpm run benchmark:scorecard:mismatches`. Schema `component-mismatches/1`: `run_record`, `eval: "scorecard"`, `set`, `scanner_commit`, `dirty`, `review_states`, `totals` (`gold`, `matched`, `predicted`, `predicted_matched`, `unread_gold`; the same numbers as the scorecard's components layer), `matched[]` (every matched gold record with its scanner pair: the audit pool) and `mismatches[]`. Each mismatch has `id`, `packet`, `kind` (`miss` or `false_positive`), a mechanical `cause`, `identity_key` (`<type>:<subtype>`), `label` (misses: the gold record with its provenance and rationale), `scanner` (false positives: key, labels, evidence), `near` (the other side at the same location or key), and the classification `root_cause`, `note`, `action` (empty until someone has read the code), with optional `fix`, `label_change`, `basis` (`read` or `rule`) and `carried_from` (the baseline run whose classification was kept because the same mismatch recurred with the same cause). After a pass the file also has a `read` block (how the mismatches were read: seed and sample size) and an `audit` block. The process is in `../README.md`, "Root-cause loop (components layer)".

`mismatches/<same name as the run record>.data-items.json` is the data-items layer of the same scorecard run, written next to the component file. Schema `data-item-mismatches/1`: the same header fields, `totals` (the scorecard's data-items numbers), `matched[]` (each matched gold record with the scanner line it was paired with) and `mismatches[]` with `id`, `packet`, `kind`, a mechanical `cause` (misses: `no_finding_at_location`, `concept_differs`, `same_concept_elsewhere_in_file`, `ambiguous_assignment`; false positives: `no_gold_at_location`, `gold_concept_differs`, `negative_gold_at_location`, `ambiguous_assignment`), `identity_key`, `label` or `scanner`, `near`, and the classification fields of the component file plus `wrong_category` (`label` or `scanner`). The process is in `../README.md`, "Root-cause loop (data items)".

`mismatches/occurrences/<same name as the run record>.json` for the scorecard occurrences layer is written by the same command, next to the component file. Schema `occurrence-mismatches/1`: `run_record`, `eval: "scorecard"`, `layer: "occurrences"`, `set`, `scanner_commit`, `dirty`, `review_states`, `totals` (`gold`, `matched`, `predicted`, `predicted_matched`; the same numbers as the scorecard's occurrences layer), `matched[]` (every matched gold record with its scanner pair and source line: the audit pool) and `mismatches[]`. Each mismatch has `id`, `packet`, `kind` (`miss` or `false_positive`), `concept` (the taxonomy CURIE), `location`, `line_text` (the line at the pinned commit), `match` (false positives: `signal` when a rule pattern fired, `alias:<token>` when a name alias did), a mechanical `cause`, `label` (misses: the gold record), `near` (the other side on the same line: scanner occurrences for a miss, occurrence records of any review state for a false positive), and the classification fields of the component file. Causes: misses `no_finding_at_location`, `concept_differs`, `ambiguous_assignment`; false positives `no_label_at_location`, `unaccepted_label_at_location` (a proposed or `needs_adjudication` record of the same concept is on the line), `negative_label_at_location`, `gold_differs`, `gold_already_matched`. The `cause` is a reason to look, not the root cause.

`mismatches/<same name as the run record>.json` for the boundary labels is written by `pnpm run benchmark:boundaries:mismatches`. Schema `boundary-mismatches/1`: `run_record`, `eval: "boundaries"`, `set`, `scanner_commit`, `dirty`, `review_states`, `totals` (the report's totals), `matched[]` (every label the scanner matched: the audit pool) and `mismatches[]`. Each mismatch has `id` (the label id), `packet`, `type` (`element_boundary` or `flow_crossing`), `subject_key`, `expected`, `predicted`, the mechanical `cause` (`element_missing`, `no_boundary`, `wrong_kind`, `wrong_crossing`), `label_evidence`, and the scanner side near it: `near_flows` for a flow label (scanner flows with the labelled target, then flows with the labelled source and a target of the same type; each with the scorer `key`, the `source_key` and `target_key` of each end in the element-label convention, `crosses`, the boundary kind of each end and evidence) or `near_elements` for an element label. The classification `root_cause`, `note` and `action` is empty until someone has read the code; `data_flows_fix` (true when the scanner emitting the labelled flow would turn the miss into a hit) is added then. The process is in `../README.md`, "Root-cause loop (boundaries)".

`mismatches/data-flows/<same name as the run record>.json` holds the data-flows layer of a scorecard run, written by `benchmark:scorecard:mismatches` and by `--flow-mismatches` (`pnpm run benchmark:scorecard:data-flows-dev:mismatches` for the development set). Schema `flow-mismatches/2`, with the same header and classification fields as the components file. `totals` adds `precision_cap_matches`: the sum over packets of min(gold flows, in-scope predictions), so `precision_cap_matches / predicted` is a per-packet precision cap, printed by the runner as "Data-flows precision cap" (it can be lower than `data_flows_precision_cap`, which takes the minimum over the whole set). A miss carries the gold flow (`view`: identity key, flow type, both endpoints, categories; `disposition_candidate`; `self_loop` when both ends are one gold entity) and a false positive the scanner flow (`view` with the scanner component name at each end, `relationship`, `rules`). `near` lists the other side at the same location or with the same key, with the strict-match stages that fail for that pair (`failed_stages`). The mechanical `cause` names the first failing stage of the closest pair: `no_finding_at_location`, `identity_differs`, `endpoint_differs`, `flow_type_differs`, `data_categories_differ`, `ambiguous_assignment` for misses, and `no_gold_at_location`, `unscored_gold_at_location` (only a gold record that is not accepted overlaps), `gold_differs`, `gold_already_matched`, `ambiguous_assignment` for false positives. The two `flow-mismatches/1` files directly in `mismatches/` (`*-scorecard-data-flows-dev-*`, 2026-12-14) come from an earlier writer with a smaller shape; they are kept as history and not validated.

The boundaries development set writes the same `boundary-mismatches/1` file with `pnpm run benchmark:boundaries-dev:mismatches` (the runner's `--root tests/benchmark/heldout/boundaries --mismatches`), with `set: boundaries-dev`.

`mismatches/<same name as the run record>.json` for the STRIDE label report is written by `pnpm run benchmark:stride-dev:mismatches` (`--mismatches`, which also works on the main set). Schema `stride-mismatches/1` (`tests/benchmark/stride-mismatches.ts`): `run_record`, `eval: "stride"`, `set`, `scanner_commit`, `dirty`, `review_states`, `totals` (`labels`, `hits`, `misses`, `unlabeled_decisions`, optional `decided`), `matched[]` (every matched label: the audit pool), `mismatches[]` with `id`, `packet`, `kind`, `cause`, `label_id`, `subject_key`, `category`, `expected`, `predicted`, `label_evidence`, `scanner_evidence` and the empty classification `root_cause`, `note`, `action` (a pass adds optional `fix` and `label_change`, and the file's `audit` and `decisions` blocks): one `kind: miss` entry per label the scanner did not hit (cause `element_missing`, `category_not_applied`, `left_unknown` or `wrong_status`), and one `kind: unlabeled_decision` entry (cause `no_label`) per scanner decision on an element and category that has no label. Unlabelled decisions are not counted wrong; they are candidates for a missing label.

`stride-drafts/<pass>/` holds the two independent drafts of a STRIDE label pass (`draft-a.yaml`, `draft-b.yaml`: one verdict per row with evidence and reason) and `agreement.json`, the row-by-row comparison that decides which rows become labels and which go to a person.

`mismatches/<same name as the run record>.json` for the LINDDUN label report is written by `pnpm run benchmark:linddun:mismatches` and `benchmark:linddun-dev:mismatches`. Schema `linddun-mismatches/1` (`tests/benchmark/linddun-mismatches.ts`): `run_record`, `eval: "linddun"`, `set`, `scanner_commit`, `dirty`, `review_states`, `totals` (`labels`, `hits`, `correct_abstains`, `misses`, `false_positives`, `unlabeled_decisions`), `matched[]` (labels the scanner got right, hits and correct abstentions: the audit pool) and `mismatches[]` with `id`, `packet`, `kind` (`miss`, `false_positive`, `unlabeled_decision`), `cause` (`element_missing`, `category_not_applied`, `wrong_applied` or `no_label`), `label_id`, `subject_key`, `category`, `expected`, `predicted` (`applies`, `not_applied` or null when the scanner has no element with the key) and the empty classification `root_cause`, `note`, `action`.

## Rebuild a series

`pnpm run benchmark:history` prints one CSV table per eval and set, sorted by `recorded_at`. Records with `dirty: true` are left out, because the work tree differed from the named commit; they are still written. Add `--include-dirty` to print them too. The columns are `recorded_at,commit,dirty,source,<metrics...>`. Add `third-party` or `heldout` to filter:

```bash
pnpm run benchmark:history -- third-party heldout
pnpm run benchmark:history -- --include-dirty
```

To read the files yourself, `loadRunRecords()` in `print-history.ts` returns validated records. To record a past run, write a file with `source: "reconstructed"`, `buildRunRecord()` and `writeRunRecord()` from `record-run.ts`, and use only numbers that a committed report or log shows.

stored-fields (stored-field census, `tests/benchmark/README.md`, "Stored-field census"):

- `census_files`, `census_complete`, `census_partial`: census files scored, by completeness.
- `personal_fields`, `personal_found`, `recall`: personal fields counted, found (a hit that names the field gives every labelled type or a related type), and their share. `including_elsewhere_recall`: the share if hits elsewhere on the field's lines counted too (they do not). `personal_partly_found`, `personal_wrong_type`, `personal_found_elsewhere`: counts of the cases that are not found. `complete_only_recall`: recall over complete censuses only.
- `personal_fields_without_exposed`, `without_exposed_recall`: the same without labels marked `exposed`.
- `<group>_fields`, `<group>_recall`, `<group>_without_exposed_recall`, `<group>_partly_found` for the groups `settled_by_name`, `settled_by_reference`, `settled_by_validator_or_type`, `settled_by_write_site`, `settled_by_comment`, `settled_by_nothing`, `name_says_type_true`, `name_says_type_false`, `shape_plain`, `shape_free_text_or_json`, `shape_stored_outside_database`, `mixed`, `multi_type` and `in_comment`. A group with no field has no recall.
- `not_personal_fields`, `not_personal_flagged`, `not_personal_flagged_elsewhere`, `not_personal_precision`, `not_personal_without_exposed_precision`: fields marked not personal, how many a scanner hit names, how many have only hits elsewhere on their lines, and the share not named.
- `possible_fields`, `possible_classified`, `possible_elsewhere_only`: fields marked possible and how many the scanner classified. Never part of recall.
- `name_says_type_fields_compared`, `name_says_type_labeller_only`, `name_says_type_rule_only`, `name_says_type_rule_accuracy`: the labeller's `name_says_type` against the scanner's own rule on the field's name, over scored personal fields.
- `not_scored_fields`, `not_scored_files`: fields and census files of files the scanner cannot hit (`.sql`, outside the manifest scope, not ingested). In no rate.
- `type_list_listed`, `type_list_held`, `type_list_precision`, `type_list_excluding_undetermined_precision`, `type_list_census_files_precision`: the types the scanner lists, how many a personal field holds, and the shares.
