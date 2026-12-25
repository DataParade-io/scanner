# Data flows label pass 8

Labels and one written rule. No scanner, rule-pack or scorer change. Main set, jarviscore only.

**Question.** In label pass 3 the Crisp and LinkedIn files of jarviscore were labelled at the line that calls a helper in the same file. In label pass 4 a bookstack record on such a line was moved to the HTTP call. Which one is right?

**Answer.** The request. The README says that a flow is anchored at "the exact line that moves the data" and that it is at the data-access call. `_crisp_get(...)` and `_get(...)` only pass values inside the file; `nexus_call(...)` sends them. The answer comes from the written convention and the code. The scanner's output on these files was not used.

## Changes

15 records move to the `nexus_call` line inside the helper: 9 Crisp and 6 LinkedIn. In every file one call uses the helper, so no two records fall together. Vendors, data types and the number of records do not change. The helpers in the LinkedIn files that nothing calls have no record.

Two of the 15 (`jarviscore-flow-atoms-to-crisp` and `jarviscore-flow-atoms-to-linkedin`) were reviewed by the owner on 2026-10-29, before the convention of 2026-12-15 was written. `prior_reviewed_by` keeps that review.

The Stripe and WhatsApp records were already on `nexus_call`. No scoped file defines `nexus_call`, so the call to it is the request.

## When the caller is the right line

When the code calls a client object of the vendor: an SDK, or the code's own type for that vendor. ntfy calls `s.stripe.GetCustomer(...)` on its `stripeAPI` interface, and its records stay on those calls. This follows the rule for a call into a store class. The README now states both cases.

## Scores

Scanner: develop at `7e504e01`, jarviscore only: recall 4 of 23 and precision 4 of 4, the same before and after. That scanner reports one flow per vendor and cites both the helper call and the request, so either line matches it, and one record per vendor can match.

## Search for the same case

Every accepted flow record of the main set (without saleor, medusa and discourse, the check set) and of the development set was searched for a cited line that calls a function defined in the same file, and the hits were checked for a request to an outside service. No other such record sits on a helper of its own file or class.

Two magento records sit on a call to a method of the same class that leads to an email or a store, not to a vendor request: `magento-send-reset-email-flow` (`AccountManagement.php` 1308) and `magento-auth-failure-increment` (`Authentication.php` 174). They are unchanged here and are candidates for a later pass.
