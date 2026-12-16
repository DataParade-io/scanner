# Data flows round G: repository-pattern calls and flow data (dev set, base 64322b92)

Base: `history/backtrace/20261216T011605Z-flow-backtrace-data-flows-dev-64322b92.json` (develop after round F, #288). After: `...-data-flows-dev-c7b5fc3c.json`. Main set: `20261216T014544Z-flow-backtrace-benchmark-64322b92.json` and `20261216T024403Z-flow-backtrace-benchmark-c7b5fc3c.json`.

## Where the 103 "linked, not located" and the 55 "located, not matched" dev flows sat

| Group | Flows | Cause |
| --- | ---: | --- |
| Call into the repository's own store class (`s.userManager.Tokens(u.ID)`) | 40 ntfy | the inner call is a flow in the class, the call site was not |
| Call into the repository's own cache class (`redisService.get(key)`) | 6 mall | same, and the inner call (`redisTemplate.opsForValue()`) had no rule |
| Vendor flow anchored at an import line, not at the SDK call | 16 (ntfy Stripe 9, Twilio 2, mall Alipay 3, saas-starter Stripe 2) | not fixed, see below |
| Caller role differs from the gold (service vs auth_service) | 12 mall | label question, not fixed |
| Model methods and helper functions (`check.ping`, `setting()->putUser`, `User.invite!`, ActionMailer `mail(`), one mapper-only DAO interface | 29 | the receiver has no declared type, or the class has no body; not fixed |
| Located, wrong data | 39 | see "Data" |
| Right data, but the scorer finds no flow of that identity at the gold line (the funnel counts a flow within 5 lines as located) | 15 (healthchecks 12 model methods, bookstack 3 `setting()` helper) | same as the model-method group above |

## Mechanisms done

| Mechanism | Dev full match | Where |
| --- | ---: | --- |
| M1. A call to a data-access method of a store class is a data-access call at the call line | +27 (ntfy 0 to 27) | `src/data-flow/repository-wrapper-calls.ts`, rule pack `patterns/flow-wrappers.rules.yaml` |
| M2. The call carries the categories of the method's own data-access flows (and of the methods of the same class that it calls) | in M1 (27 of them needed it) | same, `inheritedDataCategories` on the flow |
| M3. A Spring Data Redis call is a cache call, ends at the cache component, `data_transfer`; a wrapper carries the store kind | +3 (mall) | rule `flow-structure/cache-call-spring-redis`, `store` on the call site |
| M4. A token that a data-access call names is an access token | +4 (ntfy) | rule `flow-structure/store-call-token` |
| M5. Flow categories read the words of camelCase getters and methods (`getUsername`) | +1 (mall) | `collectDataCategories` |

How M1 reads the code (no name of one repository):

1. A class is a store wrapper when a rule-found data-access call (`orm_query_call`, `cache_call`) sits inside one of its methods, and the type name (or the name of an interface or base it implements) names a data-access role (Store, Repository, Dao, Manager, Cache, Storage, Redis and similar; rule `flow-wrappers/store-role-name`). A method that calls a data-access method of its own class through its receiver or `this` is a data-access method too.
2. A call is a wrapper call when its receiver is a name that the code declares with the wrapper's type (field, parameter or constructed value; read in the same file, then the same directory) or the type name itself, and the method is a data-access method of the wrapper. A call inside the wrapper is part of its implementation and is not a second flow.
3. The flow is caller to store at the call line. The wrapper's own inner call stays a flow at its own line, so an inner call and the call into it are two flows.

Why the role name is part of M1. Without it, every class that has a data-access call is a wrapper: in a layered Java or Rails repository every controller, service, model and migration qualifies. The first run of M1 without the role filter added 8 in-scope false positives on dev (mall `AlipayServiceImpl` calls `portalOrderService.getOrderByOrderSn(...)`, bookstack `UserAvatars` calls `$this->imageService->saveNew(...)`, human-essentials `UserInviteService.invite`), all in files whose labels say those calls are not flows. The gold labels treat a call into a store class (ntfy `userManager`, mall `redisService`) as a flow and a call into a business service as not a flow. The role name is the only signal in the code that separates the two; a structural test (the class calls no other wrapper class) was considered and does not separate them, because a mapper-only service has the same shape as a store.

Labels checked before building M1: ntfy labels the call site only (no gold flow in `user/manager*.go`), mall labels `redisService.*` at the call site and not `RedisServiceImpl`, and no packet labels a store-class call twice. Consistent, so the question to the owner is not needed. The service-to-service case is not labelled in any exhaustive file (see the label list).

## Data (located, wrong data: 39 before, 45 after)

The 39 miss these categories: `pd:UID` 11, `pd:Name` 9, `dpx:PasswordVerifier` 5, `dpx:FirstName` 4, `pd:Location`, `pd:PostalCode`, `pd:Region`, `pd:TelephoneNumber`, `pd:Username` 3 each, the rest 2 or 1. Findings:

- No flow-type mismatch and no one-to-one assignment loss exists in dev: `link_wrong_type` is 0, and the 15 "right data, no match" flows all have no predicted flow at the line (M-groups above).
- 7 of the 11 `pd:UID` misses are an object method on a model (`$user->save()`, `$user->roles()->sync()`, `tr.save()`): the id is in the receiver, not in the line. This is the model-field problem (the call carries the model's columns); it needs the model declaration, which is not a lexical rule. Not done.
- `pd:Name`, `pd:FirstName`, `pd:BirthDate`, `pd:PostalCode` and similar (human-essentials, hackathon-starter): strong-parameter lists and profile objects, same cause.
- ntfy `u.ID`, `u.Name`: fixed by M2 (the method's own call names `userID`).
- ntfy tokens and mall `getUsername()`: M4 and M5.

After the round, 4 ntfy flows are located and still miss a category: `pd:IPAddress` on lines 156, 281 and 313 (the call passes `v.IP()` or the method stores the origin address, and the category rules do not read an `IP()` accessor) and `pd:Username` on line 246 (`MarkUserRemoved(u)`: the name is on the receiver `u`). Next round.

## Vendor flows at the SDK call (16): not done

The flow is anchored at the import line (`server_payments.go:9`, `AlipayServiceImpl.java:5`, `route.ts:7`). Moving it to the call needs the call lines of the vendor SDK. In ntfy (11 of the 16) and saas-starter (2) the call goes through the repository's own wrapper (`s.stripe.NewCheckoutSession`, typed by a local interface): the receiver type is an interface of the repository that the implementing struct does not name (Go satisfies it by method set), so M1's receiver typing cannot reach the implementing type. Mall (3) calls the SDK client directly (`alipayClient.execute(request)`, typed by the imported `AlipayClient`); that is the one case a receiver typed from the vendor's import would fix. It is 3 flows on one packet, so it is not done here.

## Gate

Dev: full match 126 to 161 of 362; recall 34.8% to 44.5%; precision in fully labelled scopes 43.6% (17 of 39) to 45.5% (20 of 44); backtrace precision stage 85.1% (126 of 148) to 87.0% (161 of 185). Category recall (mean share of gold categories carried) 40.9% to 51.9%. Category precision (mean share of a predicted flow's categories that the gold flow has) 81.5% to 79.1%: M3 to M5 add categories; M5 (camelCase) is the main cause, and it is the one change in this round that moves category precision down. It adds one full match and one fewer in-scope false positive on dev.

Main: strict match 27 of 155, identical. Right data 44 to 45. Linked, located and in-scope false positives (22) identical. Main scorecard (components, data items, occurrences, data flows): every metric identical. None of M1 to M4 fires on a main-set flow that is scored: no main packet has a store class reached through a typed receiver in a labelled file.

## Suspected label problems (labels unchanged)

- ntfy `server_payments.go:428-434` spans a closure (`userFn := func()`) with the call `UserByStripeCustomer` on line 429; the other store-class calls are one line.
- ntfy `server_account.go:592` (`s.messageCache.ExpireMessages`) has no categories and its store is `message.Cache`, which is not in the checkout; the flow cannot be derived from the repository.
- ntfy `server_account.go:156` and `:313` carry `pd:IPAddress` for `Tokens(u.ID)` and `CreateToken(...)`: the IP is in the method body (last origin), not on the call line. Consistent with "the call carries what the method moves"; the owner may want it stated in the conventions.
- mall `UmsMemberCacheServiceImpl.java:58` and `:65` carry `pd:SecretText` (an SMS auth code); the README lists `pd:SecretText` as `needs_adjudication`, so no scanner can match these two until it is decided.
- Service-to-service calls (`portalOrderService.getOrderByOrderSn`, `$this->imageService->saveNew`) are not labelled in any exhaustive file, while a store-class call is. If the owner wants those as flows, the role-name filter in M1 comes off and about 8 dev in-scope predictions change status.
- mall `OmsPortalOrderServiceImpl`, `UmsMemberServiceImpl`, `UmsAdminServiceImpl` (12 flows): the labels say `auth_service`, the scanner says `service`; the same question as round F (M7).
- A bare `token` in a store call is labelled `dpx:AccessToken` in ntfy (including `VerifyEmail(req.Token)` and `ResetPassword(req.Token, ...)`), while the benchmark README lists tokens other than passwords as unresolved. M4 follows the labels; if the owner decides otherwise, M4 comes off and ntfy loses 4 full matches.

## Next round

1. Receiver typing from a vendor SDK import (mall Alipay 3) and through a local interface to its implementing struct (ntfy Stripe and Twilio 11).
2. Model-instance methods and helper functions that return a service (`setting()->putUser`): about 28 linked-not-located and 15 right-data flows in healthchecks, bookstack and human-essentials.
3. `v.IP()` and similar argument calls as `pd:IPAddress`.
4. Owner questions above (service-to-service calls, tokens, `SecretText`, `auth_service` for account services).
