# Data items label pass 7

Labels, conventions and the pins that follow from them. No scanner, rule-pack or scorer change. Main set, without saleor, medusa and discourse: those are the check set and were not opened.

The main set still held data-item records that waited for a decision, because no convention covered IP addresses, tokens and secrets when they were written. The stored-field rulings of 2026-12-22 cover them. This pass applies those rulings, and then adds the records of the same kinds that the in-scope files hold and nobody labelled. Every decision comes from the code; none comes from a scanner finding, with one exception (below).

## Changes

| Change | Records |
| --- | ---: |
| Undecided, now accepted | 66 |
| Undecided, now rejected | 24 |
| Undecided, stays open with the ruling in its note | 12 |
| Rejected before the ruling, now accepted (gitea and medusa-customer picture, magento confirmation key, pocketbase device fingerprint) | 4 |
| Accepted, now rejected (pocketbase SMTP user name and password: the application's own account) | 2 |
| Added | 101 |

Accepted data items in these packets: 287 to 456. Twelve of the accepted records also changed type, for example ghost member geolocation from `pd:Residency` to `pd:Location`.

One record began as a scanner lead: wordpress `user.php` 4170, the city stored with a user. Its neighbours (country, latitude, longitude, IP) were found by reading.

## Scores

Scanner: develop at `7e504e01`, the same in every row. The 26 main-set packets outside the check set that have data items, strict matches.

| Labels | Recall | Precision (fully labelled files) |
| --- | ---: | ---: |
| Before | 228 of 287 (79.4%) | 112 of 145 (77.2%) |
| After | 249 of 456 (54.6%) | 114 of 146 (78.1%) |
| After, without the one lead | 248 of 455 (54.5%) | 113 of 146 (77.4%) |

Recall falls because the old labels left out the kinds of data the scanner does not look for in this layer. The largest group of new misses is raw access, reset and one-time tokens (47), then pictures and profile texts (15), locations (11), user identifiers (10), social account names (9), names (9) and IP addresses (8).

The After row combines two runs: all 26 packets, and then pocketbase and wordpress again after their last label edits.

## Audit

Seed 20261225, 25 of the 248 matched records of the first run, read against the code: 22 correct, 1 wrong, 2 weak.

- Wrong: pocketbase `pocketbase-smtp-username` (`settings_model.go` 366) is the account the application uses at its mail server. Rejected, with the password beside it.
- Weak: orchard-core `UsernameOrEmail` has one type and holds two; pocketbase `TokenClaimNewEmail` is the name of a claim, not the field. Both unchanged.

## Still open

`possible` has no state in this layer, so these records stay `needs_adjudication` and are not scored:

- Open JSON or free text: medusa-customer `metadata` (user and customer), yjdh-employee commission description.
- The code leaves open what the field holds: hyperswitch requestor card reference, fingerprint data and fingerprint id; medusa-customer `created_by`; vapor session id.
- A website a person gives as their own (gitea).
- medusa-customer invitation token: the clone holds no write site, so raw or hashed is open.
- Several types by row: keycloak `secretData`, orchard-core `UserToken.Value`.

## Not covered

- A person's gender (easy-school, magento, nopcommerce): the taxonomy has no type for it.
- A card's security code (spree `verification_value`): no ruling.
- A hash that still works as a link (supabase-js `token_hash`, `hashed_token`): ruling 10 is about a stored digest.
- `Type gap:` in a rationale marks a picture (`pd:Picture`), a country (`pd:Country`) or a public key (`dpx:PublicKey`), which the taxonomy does not have yet.
