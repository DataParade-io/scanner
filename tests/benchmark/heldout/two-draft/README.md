# Two-draft labels for the data-flows, boundaries and STRIDE development sets

The labels in `heldout/data-flows/`, `heldout/boundaries/` and `heldout/stride/` were made with the two-draft method of [DATAP-918](https://dataparade.atlassian.net/browse/DATAP-918): two AI drafts, merged where they agree; a person reviews the rows where they do not.

## How the drafts were made

- Eight repositories from [docs/dev-set-candidates.md](../../../../docs/dev-set-candidates.md), each pinned to one commit. Seven carry all three layers; NodeGoat carries STRIDE only.
- For each repository, two labellers worked independently: draft A by `claude-opus-5.5`, draft B by `claude-sonnet-5.5`, each a separate agent that never saw the other draft.
- Both read the same files in full (`scopes/<packet>.md`) at the pinned commit, following the same brief (`brief.md`), and wrote their rows from the code alone. Nobody ran the scanner on these repositories, or read scanner output, before the labels were committed. The sealed test set was not opened.
- Every scope file was read in full by both drafts (each draft listed its files; none reported a file it could not finish).

## How the drafts were merged

The merge compares fields and never picks a side. A row becomes a label only when both drafts have it and agree:

- **Data flows:** same file, line ranges that overlap (or touch within two lines), same source and target (`type:subtype`), same flow type, and the same vendor when both name one. The label's lines are the overlap of the two ranges. Its data categories are those both drafts gave; when the drafts listed different categories, the flow is still a label and the difference is listed as `categories_differ`.
- **Boundaries:** same subject key and the same boundary kind (elements), or the same crossing (flows).
- **STRIDE:** same subject key, category, element kind and status.

Rows that break the brief's vocabularies or cite lines that do not exist are `invalid_row`. Every other row (both drafts have it but disagree: `differs`; only one draft has it: `only_in_a`, `only_in_b`) is in the set's `disagreements.yaml` with both drafts' rows verbatim and an empty `decision` for a person.

For data flows, precision needs fully labelled files (owner decision, 2026-12-14). A scope file stays in the packet's exhaustive `data_flows` scope only when no row in it is disputed (`differs`, `only_in_*`, `invalid_row`); the other scope files are left out until the disagreements in them are decided.

## Provenance

- Data flows: `review_state: accepted`, `review_method: two_draft_agreement`, `reviewed_by: claude-opus-5.5` (the merge check), `reviewed_at: '2026-12-14'`, `proposed_by` naming both drafts, and `draft_ids` with the two draft row ids.
- Boundaries and STRIDE: their label formats allow no extra fields, so `proposed_by` names both drafts and the merge, `review_state: accepted`, and each file's `scope_note` describes the method.
- No person has reviewed any label yet. DATAP-918 also asks a person to read every row of two or three packets.
