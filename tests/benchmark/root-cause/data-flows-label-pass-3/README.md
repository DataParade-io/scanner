# Data flows label pass 3

Labels only: no `src/`, rule-pack or scorer change. Jira DATAP-1040. Every label below comes from reading the code at its cited lines, never from scanner output. Records read: 134 accepted main-set flows (all of them), 49 development-set flows that the round E scanner matches, a seeded sample of 60 of the 280 development-set flows that neither develop's nor the round E scanner matches, and the flagged healthchecks `hc/api/views.py:968` record. `adjudicated_in_run` names the latest committed runs: `20261215T095735Z-scorecard-benchmark-a5e97161.json` (main) and `20261215T095815Z-scorecard-data-flows-dev-a5e97161.json` (development).

Method per record: read the cited lines and the function around them, then decide one of: correct; wrong endpoints; wrong categories; wrong flow type; wrong anchor (a comment, a signature, or a range wider than the call); not a flow under the conventions; duplicate of another record; split into one record per data-access call site (2026-12-15 convention). A record that a person reviewed and the read confirmed (the 42 third-party records of Ryan) is left as it was. Provenance of every changed or confirmed record: `review_method: full_read`, `reviewed_by: claude-sonnet-5.5`, `reviewed_at: '2026-12-15'`, `adjudicated_in_run`, `adjudication_note` (the reason), `prior_reviewed_by` (earlier reviewers).

## Decisions

Main set, 134 accepted records (the primary decision per record; a split record also fixes endpoints, types or categories of its parts):

| Decision | Records |
| --- | ---: |
| Correct | 83 (of which 42 person-reviewed, unchanged; 41 model-reviewed, now `full_read`) |
| Wrong categories | 16 |
| Wrong anchor | 11 |
| Wrong endpoints | 8 |
| Wrong flow type | 7 |
| Split per call site | 4 (+4 new records) |
| Not a flow | 3 (rejected) |
| Duplicate | 2 (rejected) |
| Flows added in fully labelled scopes | 22 (jarviscore 19, omni-ai-automation 3) |

Gold flows: 134 -> 155 (-5 rejected, +4 split, +22 added). The analysis of 2026-12-14 said the intra-component lineage labels had been reviewed by a model and never read by a person. Of the 92 accepted lineage records left after passes 1 and 2, 51 needed a change (55%) and 41 were right (some with a rationale that names the wrong library, for example bcrypt for argon2, but the right flow). All 42 third-party records that Ryan reviewed were right.

Development set, 110 records read:

| Group | Read | Correct | Split | Wrong anchor | Not a flow |
| --- | ---: | ---: | ---: | ---: | ---: |
| Matched by the round E scanner | 49 | 25 | 14 | 10 | 0 |
| Seeded sample of missed flows (seed 20261215) | 60 | 47 | 8 | 4 | 1 |
| Flagged: `healthchecks-api-bounce-profile` | 1 | 0 | 1 | 0 | 0 |
| Total | 110 | 72 | 23 | 14 | 1 |

Develop's scanner (rounds A and B) matches one development flow (`healthchecks-smtpd-check-lookup`), so "matched on develop" is a set of one; the 49 matched flows are those of the round E scanner (PR #283, run `20261215T125638Z-scorecard-data-flows-dev-395fe20e.json`). The sample is drawn with `tests/benchmark/root-cause/seeded-sample.js` (seed 20261215, 60 ids) from the 280 flows that neither scanner matches; the ids are in `dev-sample-ids.txt`, the pool in `dev-sample-pool-ids.txt`, the matched ids in `dev-matched-round-e-ids.txt`.

The development set has no wrong endpoint, category or type in the 110 records (the two-draft labels were right on those fields). Its errors are of one kind: the labels cite a range of several calls (the new convention wants one flow per call) or a line that only builds an object. 23 records were split into 34 new records, 14 anchors were narrowed to the call, and one record was rejected (the `express-session` options object in hackathon-starter `app.js:145-149`, a configuration declaration like the Discourse `session_store` record). The flagged record `healthchecks-api-bounce-profile` looked the profile up by `user__username`: its category is now `pd:Username` (it was `pd:UID`), and the `profile.save()` at line 976 is its own flow.

Development gold: 329 -> 362 accepted flows (+34 split records, -1 rejected).

## Scores with and without the label fixes

Scanner: develop at `b6df50b2` (rounds A and B). "Without" is the run on the unchanged labels (`20261215T135541Z-scorecard-benchmark-b6df50b2.json`, `20261215T135620Z-scorecard-data-flows-dev-b6df50b2.json`; these two records are marked dirty because the benchmark README was edited while they ran, no label file was). "With" is the run on the committed pass 3 labels (`20261215T141655Z-scorecard-benchmark-60f76a27.json`, `20261215T141735Z-scorecard-data-flows-dev-60f76a27.json`).

| Set | Without | With |
| --- | --- | --- |
| Development: recall | 1/329 (0.3%) | 1/362 (0.3%) |
| Development: precision | 0/10 (0%) | 0/10 (0%) |
| Main: recall | 26/134 (19.4%) | 27/155 (17.4%) |
| Main: precision | 17/42 (40.5%) | 20/42 (47.6%) |

The round E scanner (PR #283), same labels, measured on a copy of that branch (records not committed here):

| Set | Without | With |
| --- | --- | --- |
| Development: recall | 49/329 (14.9%) | 59/362 (16.3%) |
| Development: precision | 3/15 (20.0%) | 3/15 (20.0%) |
| Main: recall | 25/134 (18.7%) | 26/155 (16.8%) |
| Main: precision | 17/42 (40.5%) | 20/42 (47.6%) |

Reading the main numbers: three matched labels left the matched set (`discourse-session-cookie-config`, rejected because it is a configuration declaration; `magento-login-post-to-authenticate`, which now asserts `pd:Username` that the scanner does not infer; `jarviscore-flow-atoms-to-crisp`, whose scanner flow now has several Crisp gold records at its location, so the mismatch cause is \`ambiguous_assignment\`: the scorer pairs one scanner flow with one gold flow) and four joined (new jarviscore records). The recall fall comes from 22 added flows of which 4 match, and from two corrections the scanner has not caught up with; the precision rise comes from the added flows that the scanner already reported (label_missing flows that now count as true positives). Nothing here is a scanner gain.

## Label errors with the most impact

Ranked by gold records affected and by how often the same error repeats.

1. **Endpoints that name an actor or a database where the code is a service** (13 records changed endpoints; 8 of them as the primary decision). \`actor:customer->actor:customer\` on \`CustomerRegistrationService\`, \`CookieAuthenticationService\` and the \`CustomerService\` lookups (5 nopcommerce records); the same on vapor \`SessionAuthenticator\`; \`database->database\` with \`api_call\` on the Drupal cookie provider; \`third_party->third_party\` on the vgs-django Checkr client (the source is the app); \`service->service\` and \`auth_service->auth_service\` on database queries and writes (strapi \`forgotPassword\`, WordPress \`wp_set_password\`, pocketbase \`FindRecordById\`). A scanner that reads the component correctly cannot match them.
2. **Categories that the cited line does not carry** (16 records). `pd:Password` on lookups, lockout counters and token deletes; `pd:PhysicalAddress` on e-mail and authentication records (WordPress `get_user_by`, `wp_authenticate`, Redmine email-address tokens); `dpx:SessionToken` on a Strapi login that creates no session. And the opposite: login-name lookups without `pd:Username` (WordPress, nopcommerce, Redmine, Magento, healthchecks), which the 2026-12-15 convention names.
3. **Flow type that the code does not show** (7 records): `database_query` on an event emit (directus), a mail call (ghost) and a login call (WordPress `wp_signon`); `api_call` on in-process calls (nopcommerce sign-in and sign-out, ghost `jwt()`, strapi `crypto.randomBytes` and email service) and on a SQL query (Drupal).
4. **Anchors on a comment, a signature or a block** (11 main records, 14 development records): the evidence line was a doc comment (directus `extract-token`, WordPress `wp_hash_password` comment), a method signature (orchard, redmine, nopcommerce) or an object build before the write.
5. **Records that are not flows** (3 rejected, 2 duplicates): Discourse `session_store(...)` (configuration), the hyperswitch `set_decrypted_data` setter (no Locker write at the cited lines, so the rationale was unsupported), the pocketbase provider validation rule, and two double records of one call site (ghost `createCheckoutSession`, nopcommerce lookup).
6. **Missing flows in fully labelled scopes** (22): the jarviscore scope names 25 atom files and labelled 4 vendor calls; the other 19 atoms each make one Crisp, LinkedIn, Stripe or WhatsApp call. omni-ai-automation: the Instagram `media_publish` call, the X mentions poll and the WhatsApp media lookup.
7. **One flow per call site** (4 main, 23 development records split). The development labels cited ranges such as `log`, `save` and `channel.update` in one record; the scanner of round E emits one flow per call, so the unsplit labels could not match it.

## Questions for a person

- The fixture labels of Ryan that cite a client constructor (`scanner-fixtures-cerebras-flow`, `-openrouter-flow`, `-cross-file-*`, `-kwargs-*`) do not follow "anchored at the call's line": two vendors share one `chat.completions.create` call, so the constructor is the only line that tells them apart. I left them. Should the fixtures carry the call line too, with the vendor named in the record?
- Route records (Magento `webapi.xml`, Discourse `routes.rb`) are kept as pass 2 decided. A route line moves no data by itself; the decision of 2026-12-14 says one flow per controller. If hub and route flows are structure only, these 11 records go.
- `pd:Username` was added to the Magento `LoginPost` flow because the code names the field `username`; Magento's login field is the e-mail address by default. Keep the name-based rule?

## Changed main records

| Record | Line | Decision | Reason |
| --- | --- | --- | --- |
| `directus-login-emitter-filter` | `authentication.ts:114` | wrong type | emitter.emitFilter('auth.login', payload, ...) is an in-process event filter, not a database query |
| `directus-extract-token-bearer` | `extract-token.ts:9` | wrong anchor | line 9 is a doc comment; the token reads from query, header and cookie are in the function body |
| `discourse-session-cookie-config` | `100-session_store.rb:5` | not a flow | session_store(...) configures where session state is stored (a storage declaration); no data moves at the cited lines |
| `discourse-webhooks-mailgun-route-flow` | `routes.rb:31` | wrong anchor | rationale names the mailgun route, which is line 32; line 31 is the aws route |
| `drupal-session-uid-to-database` | `Cookie.php:95` | wrong type | the cited lines run SQL against users_field_data via $this->connection->query; that is database_query not api_call. The session value read is the uid, a user id, not a session token. The caller is the cookie auth provider, so the source is auth_service and the target the database |
| `ghost-token-to-member-lookup` | `member-repository.js:381` | wrong type | getByToken calls this.get which runs _Member.findOne on the member store; that is database_query not api_call |
| `ghost-update-email-to-magic-link` | `member-controller.js:69` | wrong type | the call sends the new email through _sendEmailWithMagicLink; it is not a database query |
| `ghost-checkout-email-to-stripe` | `payments-service.js:143` | wrong anchor | the data leaves at the createCheckoutSession call on line 147; also adds the Stripe customer id (pd:UID) passed as customer and drops dpx:SessionToken (a Stripe checkout session is not an authentication session) |
| `ghost-stripe-customer-create` | `payments-service.js:247` | wrong categories | createCustomer receives email and name; name was missing |
| `ghost-jwt-member-request-property` | `index.js:13` | wrong type | jwt({...}) builds in-process express middleware that attaches the decoded payload to req.member; it is not an api_call |
| `ghost-payments-price-to-checkout` | `payments-service.js:147` | duplicate | same createCheckoutSession call at line 147 as ghost-checkout-email-to-stripe; one call site is one flow |
| `hyperswitch-decrypted-to-encrypted` | `types.rs:202` | not a flow | set_decrypted_data is a setter wrapping bytes in Encryptable in memory; no Locker write at these lines (rationale not supported); function signature as evidence |
| `magento-login-post-to-authenticate` | `LoginPost.php:191` | wrong categories | the call passes login['username'] and login['password']; username is pd:Username by the 2026-12-15 convention |
| `magento-webapi-v1-customers-email-activate-flow` | `webapi.xml:125` | wrong anchor | the cited route is POST /V1/customers (createAccount), not /:email/activate; rationale text corrected |
| `magento-auth-failure-increment` | `Authentication.php:174` | wrong categories | line 174 calls processAuthenticationFailure($customerId); it passes the customer id, not the password |
| `nopcommerce-login-to-customer-service` | `CustomerRegistrationService.cs:140` | duplicate | lines 140-142 are the same username or email lookup that nopcommerce-email-to-customer-lookup labels; one call site is one flow |
| `nopcommerce-signin-to-cookie-claims` | `CookieAuthenticationService.cs:52` | wrong endpoints | CookieAuthenticationService is the auth service, not a customer actor. The HttpContext.SignInAsync call is at line 73; claim building before it is in-process. The claims also carry customer.Username (pd:Username). HttpContext.SignInAsync is a framework call, not an api_call |
| `nopcommerce-cookie-claim-to-customer-lookup` | `CookieAuthenticationService.cs:114` | split | two call sites: GetCustomerByUsernameAsync at 117 and GetCustomerByEmailAsync at 125 (one flow per call). The caller is the cookie auth service, the callee the customer service layer |
| `nopcommerce-validate-to-current-password` | `CustomerRegistrationService.cs:157` | wrong endpoints | CustomerRegistrationService (service) calls CustomerService (service) at 157; the endpoints were a customer actor |
| `nopcommerce-password-hash-to-repository` | `CustomerService.cs:1495` | wrong anchor | the write is the repository insert at line 1497; line 1495 is the method signature. Endpoints follow the accepted components (CustomerService.cs is labelled as the database component) |
| `nopcommerce-email-to-customer-lookup` | `CustomerRegistrationService.cs:140` | split | one conditional expression with two call sites: GetCustomerByUsernameAsync at 141 and GetCustomerByEmailAsync at 142; the lookup does not move the password. Endpoints were a customer actor, the code is service to service |
| `nopcommerce-failed-login-to-lockout` | `CustomerRegistrationService.cs:160` | wrong anchor | the write is _customerService.UpdateCustomerAsync at line 170; lines 160-168 only change the object in memory, and no password moves. Endpoints were a customer actor; the code is service to service |
| `nopcommerce-signout-to-cookie` | `CookieAuthenticationService.cs:89` | wrong type | HttpContext.SignOutAsync is a framework call that clears the cookie, not an api_call |
| `nopcommerce-insert-customer-to-db` | `CustomerService.cs:647` | wrong anchor | the write is the repository insert at line 649; line 647 is the method signature |
| `orchard-reset-password-flow` | `UserService.cs:250` | split | UserService is the auth service (accepted component), not a customer actor. Two call sites: GetUserAsync(usernameOrEmail) at 250 and UserManager.ResetPasswordAsync(user, token, newPassword) at 257 which writes the new password hash |
| `orchard-openid-token-to-store` | `OpenIdTokenStore.cs:41` | wrong anchor | the write is session.SaveAsync(token) at line 47; line 41 is the method signature |
| `pocketbase-jwt-to-record-lookup` | `record_query.go:506` | wrong endpoints | app.FindRecordById(collectionId, id) at 506 is a database query for the record named by the token id claim; target is the database, and the id is pd:UID |
| `pocketbase-provider-validation-flow` | `external_auth_model.go:126` | not a flow | a validation rule that checks the provider string against the registered provider names; no data moves between components |
| `redmine-login-to-check-password` | `user.rb:231` | wrong anchor | the cited range covers find_by_login (238, already labelled in redmine-login-to-find-by-login) and check_password? at 241; this record is the password check at 241 |
| `redmine-ldap-to-user-create` | `user.rb:245` | wrong categories | the write is user.save at 250 after user.login = login; the record carries no password, it carries the login (pd:Username) |
| `redmine-session-token-create` | `user.rb:465` | wrong categories | Token.create!(user_id: id, action: 'session') at 466 writes the session token with the user id |
| `redmine-email-change-destroys-recovery-tokens` | `email_address.rb:144` | wrong categories | Token.where(user_id: user_id, action: recovery).delete_all at 147 moves only the user id; no password, email or address |
| `redmine-login-to-find-by-login` | `user.rb:238` | wrong categories | find_by_login(login) looks up by login (pd:Username); the password is not passed to it |
| `redmine-autologin-key-to-user` | `user.rb:261` | wrong categories | Token.find_active_user('autologin', key, ...) at 262 takes the autologin key (a session token) |
| `redmine-api-key-token-create` | `user.rb:457` | wrong anchor | the write is create_api_token at 459; line 457 is the method signature |
| `redmine-ldap-login-to-dn` | `auth_source_ldap.rb:231` | wrong categories | the search filter at 231-232 carries the login attribute (pd:Username); the only password at 228 is the service account's, not a person's |
| `redmine-token-find-active-user` | `token.rb:96` | wrong categories | find_token(action, key, validity_days) at 97 takes the token key (session token) |
| `strapi-login-to-check-credentials` | `local-strategy.ts:14` | wrong categories | the call at 14-15 passes email and password to checkCredentials; no session token is created or passed here |
| `strapi-forgot-email-query` | `auth.ts:112` | wrong endpoints | auth.ts is the auth service (strapi-auth-service); strapi.db.query('admin::user').findOne at 112 is a database query. Source auth_service, target database, type database_query |
| `strapi-reset-email-send` | `auth.ts:126` | wrong endpoints | auth.ts is the auth service; the call at 126 is an in-process call to the email plugin service, not an api_call |
| `strapi-token-create-random` | `token.ts:40` | wrong type | crypto.randomBytes(20).toString('hex') at 41 is in-process token creation, not an api_call; the token is the admin session refresh token (dpx:SessionToken) |
| `vapor-session-id-to-authenticator` | `SessionAuthenticatable.swift:12` | wrong endpoints | SessionAuthenticator is part of the auth service (vapor-auth-service), not a customer actor; it reads the user id from the session and calls authenticate(sessionID:for:) at 15 |
| `vgs-django-checkr-candidate-post` | `checker_client.py:38` | wrong endpoints | the code runs in the app's own checker client and posts to Checkr (requests.post at 44); source is the service, not a third party |
| `wordpress-signon-to-auth-cookie` | `user.php:109` | split | two call sites: wp_authenticate(user_login, user_pass) at 109 and wp_set_auth_cookie($user->ID, ...) at 115. Neither is a database query |
| `wordpress-password-to-hash` | `user.php:2300` | wrong anchor | line 2300 is a comment; the hash call is wp_hash_password at 2301 |
| `wordpress-set-password-flow` | `pluggable.php:3112` | wrong endpoints | $wpdb->update(users, user_pass ...) at 3113-3120 writes to the database (wordpress-wpdb-database); target is the database |
| `wordpress-authenticate-flow` | `pluggable.php:706` | wrong categories | apply_filters('authenticate', null, $username, $password) carries a username or email and a password; no physical address |
| `wordpress-create-user-flow` | `user.php:3010` | wrong categories | wp_create_user compacts user_login, user_email and user_pass; user_login is pd:Username |
| `wordpress-get-user-by-login-flow` | `user.php:181` | wrong categories | get_user_by('login', $username) at 181 is a username lookup (pd:Username by convention); the label asserted no category |
| `wordpress-get-user-by-email-flow` | `user.php:275` | wrong categories | get_user_by('email', $email) at 275 carries an email, not a physical address |
| `wordpress-check-reset-key-flow` | `user.php:3193` | wrong categories | get_user_by('login', $login) at 3193 looks up by login (pd:Username) before the key is checked |
