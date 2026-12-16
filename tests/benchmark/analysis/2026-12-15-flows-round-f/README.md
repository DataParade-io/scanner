# Data flows round F: linked but not located (dev set, base f1465717)

Source: `history/backtrace/20261215T210737Z-flow-backtrace-data-flows-dev-f1465717.json` (167 flows with `funnel.linked` and not `funnel.located`), the predicted flows of the same scan and the code at the gold lines. Main set: `20261215T210325Z-flow-backtrace-benchmark-66cad5c7.json` (same flow code as the base; the base run is `...233247Z...-f1465717.json`).

## Where the 167 flows sat (dev, before)

| Bucket | Flows | What the scanner had |
| --- | ---: | --- |
| A. No flow of any identity in the gold file | 54 | mall 45, human-essentials 5, ntfy 3, healthchecks 1 |
| B. A flow at the line, other endpoints | 17 | caller role differs (service vs auth_service, api vs auth_service), database self-loop |
| C. Right endpoints, other lines | 50 | bookstack 21 (aggregate flow), vendor flows at the manifest line 14, near misses 9, other 6 |
| D. Flows in the file, none with this identity, none at the line | 46 | ntfy 38, human-essentials 4, mall 3, bookstack 1 |

## Mechanisms

| Mechanism | Flows | Examples (gold line) | Fixed by |
| --- | ---: | --- | --- |
| M1. The call shape has a rule and a flow is built, then dropped: the caller resolves to a component of another Maven module, and the cross-section filter drops the flow | 45 (mall; 38 now located) | `OmsPortalOrderServiceImpl.java:397` `orderMapper.selectByPrimaryKey(orderId)`; `MemberCollectionServiceImpl.java:54` `...Repository.save(...)` | `src/`: callers and stores of the file's own section come first |
| M2. No rule for the call shape: PHP Eloquent (Laravel) | 21 (bookstack; all now located; 8 more flows newly linked and located) | `UserRepo.php:43` `User::query()->findOrFail($id)`; `UserRepo.php:317` `$user->roles()->sync($roles)`; `ActivityLogger.php:39` `$activity->save()` | rule `orm-query-eloquent` (Laravel, via composer manifest) |
| M3. No rule: Django reverse-relation managers and `save(update_fields=...)` | 3 of 6 healthchecks | `views.py:481` `project.member_set.filter(...)`; `views.py:610` `check.save(update_fields=...)` | extended `orm-query-django-shortcuts` |
| M4. No rule: ActiveRecord query methods on associations | 5 of 12 human-essentials | `children_controller.rb:65` `current_partner.children.find_by(id: ...)`; `families_controller.rb:51` `.families.find(params[:id])` | rule `orm-query-active-record-association` |
| M5. Wrapper calls into the repository's own data layer (`s.userManager.Tokens(u.ID)`, `redisService.get`) | 51 ntfy + 6 mall | `server_account.go:156` | not fixed: needs call resolution into the repo's own functions; a rule for the wrapper type would be one repository |
| M6. Vendor flow anchored at the manifest or import line, not at the SDK call | 15 (ntfy Stripe 9, Twilio 2, mall Alipay 3, saas-starter Stripe 2) | `server_payments.go:173` `s.stripe.NewCheckoutSession(...)`, flow at `go.mod:35` | not fixed |
| M7. The caller role differs from the gold (service vs auth_service) | 20 (mall 15, human-essentials 3, ntfy 1, hackathon 1) | `UmsAdminServiceImpl.java:94` | not fixed: label or owner question |
| M8. Gold range holds several calls | 31 gold flows span more than one line; about five hold several statements | `UserRepo.php:80-88`, `UserRepo.php:90-92`, `DispatchWebhookJob.php:76-82` | flagged for the label pass; labels unchanged |
| M9. Model methods and project helpers (`check.ping`, `user.add_role`, `User.invite!`, ActionMailer `mail(`) | 14 | `views.py:255` `check.ping(...)` | not fixed |

Anchored at the function or class instead of the call: none of the 167. Lineage-versus-intra-component coarse location: the 768-location bookstack aggregate (database import detection) is what made 21 bookstack flows "linked"; the per-call flows now sit at the call.

## Main set (23 linked, not located of 90)

magento `webapi.xml` routes 8, in-process hash and token steps on auth_service 7 (discourse 3, magento, nopcommerce, strapi 2), omni-ai third-party identity 4, directus 1, pocketbase 2, magento same-identity 1. None of M1 to M4 appears: main has no Laravel app, no multi-module Maven repository and the Django and Rails shapes are covered already. The round does not change the main funnel (identical before and after, strict match 27 of 155).

## Next round

1. Resolve a call into the repository's own function bodies (M5, 57 flows): a method whose body holds a data-access call makes its callers data-access calls.
2. Anchor vendor flows at the SDK call (M6, 15 flows) when the file holds calls on the vendor client.
3. Caller role for account services (M7, 20): owner question about service vs auth_service.
4. Label pass for gold ranges (M8) and in-process hash steps on main (7).
