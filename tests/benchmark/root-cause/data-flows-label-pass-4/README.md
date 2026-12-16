# Data flows label pass 4

Labels and README conventions only: no `src/`, rule-pack or scorer change. Jira DATAP-1040. Every label below comes from reading the code at its cited lines, never from scanner output; the readers did not open run records, mismatch files or analysis files. Provenance of every read or changed record: `review_method: full_read`, `reviewed_by: claude-sonnet-5.5`, `reviewed_at: '2026-12-15'`, `adjudicated_in_run` (the baseline runs below), `adjudication_note` (the decision number or the code reason; the pass 3 note stays in brackets), `prior_reviewed_by`.

The lead made four decisions and one rule on the owner's delegation; the owner can reverse any of them. They are in the benchmark README ("Data-flow and occurrence conventions") with today's date and apply to the main set and the data-flows development set alike:

1. A stored password hash is `pd:Password`, not `dpx:PasswordVerifier`.
2. A call into a business service is not a flow; the flow is at the data-access call or at the call into a store class.
3. A bare `token` read from or written to a store is `dpx:AccessToken`.
4. Magento's login field named `username` is `pd:EmailAddress`.
5. Caller role: `auth_service` when the main job of the calling class is authentication or authorisation, else `service`.

Also done: 6. ranges that hold several data-access calls are split per call; 7. the 219 development flows that nobody had read in full are read in full. After this pass every accepted record in both sets has `review_method: full_read`, except the 42 third-party records that Ryan reviewed.

## Counts per decision

Records changed (a rejected record counts as changed; a split counts once and adds new records):

| Decision | Main | Dev | What |
| --- | ---: | ---: | --- |
| 1. `pd:Password` | 0 | 10 | `dpx:PasswordVerifier` in bookstack 3, mall 3, saas-starter 3, healthchecks 1. The main set had none. |
| 2. Call into a business service | 7 rejected | 17 rejected, 1 narrowed | main: nopcommerce `CustomerRegistrationService` and `CookieAuthenticationService` calls into `_customerService` (6), strapi `forgotPassword` call into the email plugin service (1). dev: bookstack 6 (`setting()->putUser`, `imageService->saveNew`, inherited `UserTokenService` calls), healthchecks 11 (calls into `Channel` and `Profile` model methods that only build and send mail, one `TokenBucket` call), human-essentials 1 narrowed to the read (the cited range also held a call into `PartnerProfileUpdateService`) |
| 3. Bare `token` is `dpx:AccessToken` | 5 | 2 | main: discourse `UserAuthToken.lookup`, orchard `OpenIdTokenStore`, redmine session, API and `find_active_user` (all three had `dpx:SessionToken`); dev: ntfy `CreateToken` at login, healthchecks `profile.token` reset |
| 4. Magento `username` | 1 | 0 | `LoginPost.php:191` |
| 5. Caller role | 2 | 0 (+1) | main: directus `AuthenticationService` and magento `AccountManagement` are `auth_service`, not `service` (both in-component records). dev: hackathon `app.js` was `auth_service`; it is the start-up file, and the record is rejected as a declaration. The 12 mall flows stay `auth_service` (see below). Four nopcommerce `CustomerRegistrationService` records would change to `auth_service` and are rejected under 2 instead. |
| 6. One flow per call | 0 | 29 narrowed or widened to the statement, 14 split (+15 new records), 1 duplicate | 96 dev flows spanned more than one line at the start: 13 split, 23 narrowed to the call, 3 widened to the whole statement, 5 rejected under other decisions, 52 left as they were because each is one statement (a call with a long argument list or a query-builder chain) or an inbound request read |
| 7. Full read | 0 | 219 read: 151 correct, 34 changed, 14 split, 19 rejected, 1 duplicate | the 143 records pass 3 had read: 132 correct, 10 changed, 1 rejected under the new conventions |

Decision 7 reasons besides the numbered decisions: wrong anchor 5 (a getter instead of the request read, a helper call instead of the HTTP call), categories 4 (`pd:UID`, `pd:IPAddress` or `pd:PhysicalAddress` named in the call and missing), username lookup 1 (`pd:Username`, the 2026-12-15 convention), declaration 3 (hackathon `MongoStore.create` in the `session()` options, saas-starter webhook secret and session secret read from the environment: a configuration declaration moves no data, as with the Discourse `session_store` record of pass 3), duplicate 1 (bookstack avatar URL fetch is the same HTTP call as the gravatar fetch).

Gold after the pass: main 155 to 148 accepted flows (7 rejected); development 362 to 356 (21 rejected, 15 added by splitting).

## Caller role: one rule (decision 5)

The caller of a flow is the class that holds the call (the module for a file with no class; the function for a file of free functions that mixes jobs, as WordPress `user.php`). It is `auth_service` when the main job of that class is authentication or authorisation: sign-in and sign-out, sessions, tokens that prove identity or grant access, checking, storing or resetting credentials, or permissions and roles. Signs: most public methods do this, or it implements the framework's authentication interface (`UserDetailsService`, an authentication provider or strategy, a session or token store). A class with another main job (orders, profiles, user rows, invitations sent through a library, exports, mail, caches, application start-up) is `service`, even if some methods handle a credential. A controller or route is `api`. The role is decided once per class.

Applied to every distinct caller (a source endpoint in one file: 184 in both sets, 132 outside the vendor-call packets; the other 52, in jarviscore, omni-ai-automation, marketmenow and the scanner fixtures, are all `service` callers of vendor APIs with no auth job). The classes where the rule could be argued:

| Class | Methods or job | Role |
| --- | --- | --- |
| mall `UmsMemberServiceImpl` | 10 public methods: register, auth code, update password, `loadUserByUsername`, login, refresh token (6); get by name or id, current member, integration (4). Implements Spring Security `UserDetailsService` | `auth_service`, kept (5 flows) |
| mall `UmsAdminServiceImpl` | register, login, refresh token, update password, `loadUserByUsername`, logout, roles and resources (permissions) (9 of 16); item, list, update, delete (the rest). Implements `UserDetailsService` | `auth_service`, kept (7 flows) |
| mall `OmsPortalOrderServiceImpl`, `UmsMemberCacheServiceImpl`, `MemberCollectionServiceImpl`, `AlipayServiceImpl` and the others | orders, cache of members and codes, favourites, payment | `service`, kept |
| directus `AuthenticationService` | login, refresh, logout, verify password | `service` to `auth_service` (1 record) |
| magento `AccountManagement` | authenticate, activate, create account with password, reset and change password, reset mail | `service` to `auth_service` (1 record) |
| nopcommerce `CustomerRegistrationService` | validate login, register, change password, sign in, set email and username | `auth_service` by the rule; its 4 records are rejected under decision 2 |
| nopcommerce `CustomerService`, orchard `UserStore`, pocketbase `PasswordField`, spree models | rows of users, hashing a field | not changed: they are labelled as the store component (`database`) |
| hackathon `app.js` | start-up file that wires middleware | not an auth service; record rejected as a declaration |
| bookstack `app/Access/*`, `UserRepo`, `UserAvatars` | sign-in, registration, e-mail confirmation, invite tokens; user rows; avatars | `auth_service` (Access), `service` (the others), kept |
| human-essentials `UserInviteService` | invites through Devise | `service`, kept |
| WordPress `user.php`, `pluggable.php` | `wp_signon`, `wp_authenticate`, `wp_check_password`, reset key: auth. `wp_insert_user`, `get_users`, `wp_create_user`: user rows | per function, kept |
| the other main and development classes | see the records | kept |

The 12 mall flows the round G analysis questioned stay `auth_service`. The rule is about the class's job, not about the scanner's output, and both classes implement the framework's authentication interface and spend most methods on credentials, tokens and roles.


## Scores with and without the changes

Scanner: develop at `693b984a` (round G), unchanged. Runs: baseline `20261216T034630Z-scorecard-benchmark-693b984a.json` and `20261216T034715Z-scorecard-data-flows-dev-693b984a.json` (labels unchanged; marked dirty because this README was edited while they ran, no label file changed); decisions 1 to 4 only, commit `c61c04aa` (`...041929Z...c61c04aa`, `...042012Z...c61c04aa`); all decisions, commit `8b0b0ad7` (`...042006Z...8b0b0ad7`, `...042049Z...8b0b0ad7`). Funnel from `history/backtrace/` of the same three commits. "After 5 to 7" is measured on top of "after 1 to 4": the decisions of the two groups touch different records, except four mixed records (a password-hash category with an anchor change), where 1 to 4 carry the category only.

Development set (tuned on: no). Recall is strict matches over gold; precision counts predictions in fully labelled files.

| | Baseline | After 1 to 4 | After 5 to 7 (all) |
| --- | --- | --- | --- |
| Gold flows | 362 | 345 | 356 |
| Recall | 161 (44.5%) | 162 (47.0%) | 167 (46.9%) |
| Precision | 20 of 44 (45.5%) | 20 of 44 (45.5%) | 20 of 44 (45.5%) |
| Funnel: source, destination, linked, located, right data, full match | 344, 313, 283, 222, 177, 161 | 327, 306, 276, 219, 175, 162 | 339, 318, 288, 230, 182, 167 |
| Category recall (all gold flows) | 51.9% | 54.0% | 54.3% |
| Predicted flows (in scoped files) through the stages: endpoints in gold, located, right data, full match | 185: 180, 173, 162, 161 | 186: 181, 174, 164, 162 | 191: 186, 179, 169, 167 |
| Category precision | 79.1% | 79.0% | 78.7% |

Main set:

| | Baseline | After 1 to 4 | After 5 to 7 (all) |
| --- | --- | --- | --- |
| Gold flows | 155 | 148 | 148 |
| Recall | 27 (17.4%) | 27 (18.2%) | 27 (18.2%) |
| Precision | 20 of 42 (47.6%) | 20 of 42 (47.6%) | 20 of 42 (47.6%) |
| Funnel: source, destination, linked, located, right data, full match | 112, 110, 90, 67, 45, 27 | 112, 110, 90, 67, 45, 27 | 112, 110, 92, 67, 45, 27 |
| Category recall (all gold flows) | 34.4% | 36.0% | 36.0% |
| Predicted flows through the stages | 49: 42, 42, 29, 27 | same | same |

Every other layer of the scorecard is identical in the three runs (the changes touch flow labels only).

## What the changed records did to the scanner's matches

"Changed" is every record whose evidence, endpoints, type, categories or state changed, including the rejected ones. A matched record means the strict scorer matched it. New records are the 15 produced by splitting.

| Group | Set | Changed | New | Matched before | Matched after | Kept | Gained | Lost |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 to 4 | main | 13 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 to 4 | dev | 30 | 0 | 1 | 2 | 0 | 2 | 1 |
| 5 to 7 | main | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| 5 to 7 | dev | 64 | 15 | 17 | 22 | 10 | 12 | 7 |
| All | main | 15 | 0 | 0 | 0 | 0 | 0 | 0 |
| All | dev | 94 | 15 | 18 | 24 | 10 | 14 | 8 |

Gained, 1 to 4 (2): `healthchecks-accounts-set-password` and `saas-starter-login-update-password`, where `dpx:PasswordVerifier` became `pd:Password` (the scanner reports `pd:Password`).

Lost, 1 to 4 (1): `healthchecks-accounts-check-token-write-l280` (decision 3 added `dpx:AccessToken`, which the scanner does not carry on that call).

Gained, 5 to 7 (12): five existing records (`healthchecks-accounts-make-user` and `-project-remove-member` anchored at the call or the whole statement, `-unsubscribe-user` with `pd:Username`, `healthchecks-api-pings-read`, `human-essentials-families-update-write`) and seven new split records, where the scanner already reports one flow per call (`healthchecks-accounts-remove-project-l712` and `-l714`, `healthchecks-api-pause-write-l584`, ntfy `account-get-emails-l191`, `account-delete-confirm-password-l225`, `account-password-change-l265`, `account-email-delete-l764`).

Lost, 5 to 7 (7): three split parents whose kept call is a different line from the scanner's flow (`healthchecks-api-pause-write`, ntfy `account-delete-confirm-password` and `account-password-change`; the match moved to the sibling record, so these three losses and three of the seven new matches are one match each), and four records where a read of the code added a category the call names and the scanner does not carry (`pd:UID` on `healthchecks-accounts-project-remove-member-l456`, `-unsubscribe-save`, `-webauthn-credential-save`; `pd:IPAddress` on `saas-starter-login-actions-log-activity-insert`).

Reading it: the net is +6 strict matches on dev (161 to 167) and 6 fewer gold flows (362 to 356), so the changes do favour the scanner on recall by 2.4 points. Of the 14 gains, 9 come from the one-flow-per-call convention (7 new records and 2 kept parents), 2 from anchoring a record at the statement, 1 from the username category, and 2 from decision 1. The four category additions are the other direction: they cost the scanner four matches. Main set: none of the 15 changed records was matched before or after; the 7 rejected records leave gold at 148 and move recall from 17.4% to 18.2% by the denominator only. Precision does not move in any run. Nothing here is a scanner gain.

## Open points for a person

- **Calls into a business service whose data-access call is outside the packet scope.** Decision 2 rejected bookstack `UserTokenService` (email confirmation and invite token store, 2 flows), `SettingService` (3 flows) and `ImageService.saveNew` (1 flow). Their real database writes sit in files that the packet does not list, so after this pass nothing labels them. If the owner wants them as flows, the three files go into the packet scope and get records at the `DB::table` calls.
- **Model-method calls.** Decision 2 treats a call to a Django or Rails model method (`Profile.send_instant_login_link`, `Channel.send_sms_limit_notice`) as a call into a business service; `check.ping()`, `project.save()` and similar stay flows because the model runs the query in the call. If the owner counts every model as a store class, the healthchecks records of decision 2 (up to 11) come back.
- **Decision 2 and in-component lineage records.** The main set holds about a dozen `intra_component_lineage` records that are a function calling a function inside one component (`wordpress-get-user-by-login-flow`, `-get-user-by-email-flow`, `-author-template-flow`, `-create-user-flow`, `magento-login-post-to-authenticate`, `magento-create-post-to-create-account`, `spree-create-account-from-order`, `orchard-reset-password-flow-user-lookup`). I did not reject them: they are not a call between two components. If decision 2 is meant to cover them, they go.
- **Component labels and the caller rule.** The accepted component label of nopcommerce `CustomerRegistrationService` is `service`; the rule says `auth_service`. Components are out of scope here and unchanged. `CustomerService.cs` is labelled both `service` and `database` as a component, and its two flow records name `database` as the caller.
- **Redmine `AuthSourceLdap`** (`redmine-ldap-bind-password`, `-ldap-login-to-dn`): both ends are the third-party LDAP component; the caller class is Redmine's own and its job is sign-in. Left as accepted by pass 3.
- **Unlabelled data-access calls the readers met** (not added; a pass for `label_missing` can add them): healthchecks `hc/accounts/views.py` 277, 283, 409, 503, 538, 691, 810, 843 and `hc/api/management/commands/smtpd.py:70`; ntfy `server_account.go:48` (`AddUser` at signup); mall `UmsMemberReceiveAddressServiceImpl.java:59`, `OmsPortalOrderServiceImpl.java:229`, `:263`, `:514`.
- **Route records** (Magento `webapi.xml`, Discourse `routes.rb`) and the fixture records that cite a client constructor: unchanged, as in pass 3.
- **Mall `auth_service`.** The scanner calls these 12 flows `service`. The labels stay; if the scanner should read `UserDetailsService` as an authentication signal, that is a rule for the next round.

## Changed records

Every record whose label changed in this pass, with the reason. "Lines" are the new evidence lines; "new" is a record produced by splitting; "rejected" is `review_state: rejected` (a record that is not a flow, or a duplicate). The 151 development records that were read and left as they were carry `review_method: full_read` and the note "read in full against the code at the cited lines; correct".

| Record | Lines | Decision | Reason | Note |
| --- | --- | --- | --- | --- |
| `bookstack-login-attempt-credentials-check` | `Access/LoginService.php:167` | change | D1 | LoginService.php:167 auth()->attempt carries email and password; the password verifier becomes pd:Password. |
| `bookstack-email-confirm-token-store` | `Access/EmailConfirmationService.php:28-29` | rejected | D2 | EmailConfirmationService.php:28-29 call inherited deleteByUser and createTokenForUser; the DB::table delete and insert are in UserTokenService.php, which has no record and is out of packet scope. |
| `bookstack-invite-token-store` | `Access/UserInviteService.php:20-21` | rejected | D2 | UserInviteService.php:20-21 call inherited deleteByUser and createTokenForUser; the DB::table delete and insert are in UserTokenService.php, which has no record and is out of packet scope. |
| `bookstack-login-controller-request` | `Controllers/LoginController.php:72` | change | wrong anchor | LoginController.php:39-43 is getLogin, which only flashes form input to the session. The route handler login() reads the request at line 72; password is read by credentials() at line 121. |
| `bookstack-oidc-userinfo` | `Oidc/OidcService.php:261-265` | change | D6 | OidcService.php:260 only builds the request; the HTTP call is getResponse at line 262 inside the statement 261-265. |
| `bookstack-webhook-status-save` | `Activity/DispatchWebhookJob.php:82` | change | D6 | DispatchWebhookJob.php:76-80 only set model fields; the write is $this->webhook->save() at line 82. |
| `bookstack-userrepo-create-user` | `Users/UserRepo.php:88` | change | D1, D6 | UserRepo.php:80-87 build the model; the write is $user->save() at line 88. Password hash is pd:Password. |
| `bookstack-userrepo-create-language-setting` | `Users/UserRepo.php:90-92` | rejected | D2 | UserRepo.php:91 calls setting()->putUser, a call into SettingService (not a store class); its write is in Settings/SettingService.php, out of packet scope. |
| `bookstack-userrepo-update-user` | `Users/UserRepo.php:162` | change | D1 | UserRepo.php:162 $user->save() writes password hash, email and name; the hash is pd:Password. |
| `bookstack-userrepo-update-settings` | `Users/UserRepo.php:153-160` | rejected | D2 | UserRepo.php:154 and 159 call setting()->putUser, calls into SettingService (not a store class); the writes are in Settings/SettingService.php, out of packet scope. |
| `bookstack-userrepo-delete-user-settings` | `Users/UserRepo.php:200` | rejected | D2 | UserRepo.php:200 calls setting()->deleteUserSettings, a call into SettingService (not a store class); the delete is in Settings/SettingService.php, out of packet scope. |
| `bookstack-userrepo-nullify-relations` | `Users/UserRepo.php:242-244` | change | D6 | UserRepo.php:240-241 are foreach loops; the one data-access statement is DB::table(...)->update at lines 242-244. |
| `bookstack-avatars-assign-fetched` | `Uploads/UserAvatars.php:36` | change | D6 | UserAvatars.php:35 associate() only sets the avatar id on the model; the write is $user->save() at line 36. |
| `bookstack-avatars-assign-existing` | `Uploads/UserAvatars.php:51` | change | D6 | UserAvatars.php:50 associate() only sets the avatar id on the model; the write is $user->save() at line 51. |
| `bookstack-avatars-assign-from-url` | `Uploads/UserAvatars.php:74` | change | D6 | UserAvatars.php:73 associate() only sets the avatar id on the model; the write is $user->save() at line 74. |
| `bookstack-avatars-gravatar-fetch` | `Uploads/UserAvatars.php:147` | change | wrong anchor, D6 | UserAvatars.php:114-115 build the URL and call own helper getAvatarImageData; the HTTP call is $client->sendRequest at line 147 (the only HTTP call site). The URL carries the email. |
| `bookstack-avatars-url-fetch` | `Uploads/UserAvatars.php:64` | duplicate | wrong anchor, D6 | UserAvatars.php:64 calls own helper getAvatarImageData; the HTTP call it makes is line 147, the same call site as the gravatar record. |
| `bookstack-avatars-image-store` | `Uploads/UserAvatars.php:127` | rejected | D2 | UserAvatars.php:127 calls $this->imageService->saveNew, a business service call; the storage write is in Uploads/ImageService.php, out of packet scope. |
| `bookstack-avatars-image-record` | `Uploads/UserAvatars.php:130` | change | D6 | UserAvatars.php:128-129 only set model fields; the write is $image->save() at line 130. |
| `hackathon-starter-session-store-mongo` | `app.js:150` | rejected | declaration, D5 | app.js:150 passes MongoStore.create({mongoUrl}) as an option of session() at app bootstrap; it configures the store like the rejected cookie options and calls no data-access method. |
| `hackathon-starter-oauth1-login-save-tokens` | `config/passport.js:119` | change | D6 | config/passport.js:118 only assigns existingUser.tokens; the data-access call is existingUser.save() at line 119, so narrow to 119. |
| `hackathon-starter-oauth2-save-tokens` | `config/passport.js:236` | change | D6 | config/passport.js:235 is markModified (no store call); the data-access call is user.save() at line 236, so narrow to 236. |
| `hackathon-starter-tumblr-profile` | `config/passport.js:691` | change | D6 | config/passport.js:690 only declares userInfoURL; the HTTP call is the fetch at line 691 with the OAuth header built from token and tokenSecret, so narrow to 691. |
| `hackathon-starter-steam-profile` | `config/passport.js:751` | change | D6 | config/passport.js:746-750 are setup (profileURL, flag, let, try); the HTTP call is fetch(profileURL) at line 751 carrying steamId, so narrow to 751. |
| `healthchecks-accounts-make-user` | `accounts/views.py:80` | change | D6 | views.py:80 user.save() is the store call; lines 77-79 only build the object. Row written holds username and email. |
| `healthchecks-accounts-login-magic-link-email` | `accounts/views.py:181` | rejected | D2 | views.py:181 calls a Profile/Project model method; the mail send is in hc/lib/emails.py (own record) and the store calls in models.py are out of scope. Model method, not a store class. |
| `healthchecks-accounts-signup-email` | `accounts/views.py:239` | rejected | D2 | views.py:239 calls a Profile/Project model method; the mail send is in hc/lib/emails.py (own record) and the store calls in models.py are out of scope. Model method, not a store class. |
| `healthchecks-accounts-check-token-write-l280` | `accounts/views.py:280` | change | D3 | views.py:279-280 clears profile.token and saves it; bare store token adds dpx:AccessToken. |
| `healthchecks-accounts-add-project` | `accounts/views.py:356` | change | D6 | views.py:356 project.save() is the store call; 353-355 only set fields. Owner is request.user. |
| `healthchecks-accounts-project-create-key` | `accounts/views.py:395` | change | D6 | views.py:395 project.save() stores the key; set_api_key/set_ping_key at 390-394 only set fields in memory. |
| `healthchecks-accounts-project-invite-email` | `accounts/views.py:432` | rejected | D2 | views.py:432 calls a Profile/Project model method; the mail send is in hc/lib/emails.py (own record) and the store calls in models.py are out of scope. project.invite also creates Member in models.py. |
| `healthchecks-accounts-project-remove-member` | `accounts/views.py:445-449` | change | D6 | views.py:445-449 is one query: filter on email and project, run by q.first() at 449. |
| `healthchecks-accounts-project-remove-member-l456` | `accounts/views.py:456` | change | D6 | views.py:456 deletes Member rows by project and user=farewell_user, same as the UID labelled leave-project delete. |
| `healthchecks-accounts-project-transfer-email` | `accounts/views.py:494` | rejected | D2 | views.py:494 calls a Profile/Project model method; the mail send is in hc/lib/emails.py (own record) and the store calls in models.py are out of scope. send_transfer_request is a model method. |
| `healthchecks-accounts-project-accept-transfer` | `accounts/views.py:522` | split | D6 | views.py:522 tr.save() writes the Member row with the new user; project.save() at 526 is a second store call. |
| `healthchecks-accounts-project-accept-transfer-l526` | `accounts/views.py:526` | new | D6 | split from `healthchecks-accounts-project-accept-transfer`: views.py:525-526 sets project.owner = request.user and calls project.save(). |
| `healthchecks-accounts-set-password` | `accounts/views.py:586` | split | D6, D1 | views.py:586 user.save() stores the password hash set at 585; label dpx:PasswordVerifier becomes pd:Password. Line 589 profile.save() is a second store call. |
| `healthchecks-accounts-set-password-l589` | `accounts/views.py:589` | new | D6 | split from `healthchecks-accounts-set-password`: views.py:588-589 sets request.profile.token = '' and calls save(). |
| `healthchecks-accounts-change-email-email` | `accounts/views.py:617` | rejected | D2 | views.py:617 calls a Profile/Project model method; the mail send is in hc/lib/emails.py (own record) and the store calls in models.py are out of scope. send_change_email_link is a model method. |
| `healthchecks-accounts-unsubscribe-user` | `accounts/views.py:655` | change | username lookup | views.py:655 User.objects.get(username=username) is a username lookup, so pd:Username. |
| `healthchecks-accounts-unsubscribe-save` | `accounts/views.py:673` | change | D6 | views.py:673 Profile.objects.for_user(user) reads the profile keyed by user; manager call names user. |
| `healthchecks-accounts-remove-project` | `accounts/views.py:711` | split | D6 | views.py:711 get_object_or_404 reads the project by code and owner=request.user. Line 712 check_set.all() and 714 project.delete() are other store calls; 713 is a model method. |
| `healthchecks-accounts-remove-project-l712` | `accounts/views.py:712` | new | D6 | split from `healthchecks-accounts-remove-project`: views.py:712 project.check_set.all() reads the project's checks. |
| `healthchecks-accounts-remove-project-l714` | `accounts/views.py:714` | new | D6 | split from `healthchecks-accounts-remove-project`: views.py:714 project.delete() removes the project row. |
| `healthchecks-accounts-webauthn-credential-save` | `accounts/views.py:744` | change | category | views.py:741-744 saves Credential(user=request.user) with name and public key data; owner is a user key. |
| `healthchecks-accounts-totp-login-write` | `accounts/views.py:907` | rejected | D2 | views.py:907 calls TokenBucket.authorize_totp_attempt, a model method; the counter write is in hc/api/models.py, out of scope. Line 915 is also a model method. |
| `healthchecks-sms-limit-notice-email` | `sms/transport.py:56` | rejected | D2 | hc/integrations/sms/transport.py:56 calls Channel.send_sms_limit_notice (models.py:1128), which only builds a context and calls emails.sms_limit; the SMTP send is labelled at hc/lib/emails.py:25. |
| `healthchecks-call-limit-notice-email` | `call/transport.py:52` | rejected | D2 | hc/integrations/call/transport.py:52 calls Channel.send_call_limit_notice (models.py:1117), which only builds a context and calls emails.call_limit; the SMTP send is labelled at hc/lib/emails.py:25. |
| `healthchecks-whatsapp-limit-notice-email` | `whatsapp/transport.py:71` | rejected | D2 | hc/integrations/whatsapp/transport.py:71 calls Channel.send_sms_limit_notice, a wrapper over emails.sms_limit; the SMTP send is labelled at hc/lib/emails.py:25. |
| `healthchecks-email-transport-alert-send` | `email/transport.py:111` | rejected | D2 | email/transport.py:111 calls emails.alert, a mail helper that builds the message and calls send; the SMTP send is EmailThread.run at hc/lib/emails.py:25, labelled in its own record. |
| `healthchecks-webhook-last-ping` | `webhook/transport.py:41-43` | rejected | D2 | webhook/transport.py:41-43 calls get_ping_body(self.last_ping(flip)); last_ping is a Transport helper whose ORM query is in hc/api/transports.py:113, outside this packet's cited files, so the call is not the data-access call. |
| `healthchecks-api-pause-write` | `api/views.py:579` | split | D6 | views.py:579 check.create_flip saves a Flip row; views.py:584 check.save writes the status fields. Two data-access calls in one range. |
| `healthchecks-api-pause-write-l584` | `api/views.py:584` | new | D6 | split from `healthchecks-api-pause-write`: views.py:584 check.save(update_fields=...) writes status, last_start, alert_after of the Check row. |
| `healthchecks-api-pings-read` | `api/views.py:626` | split | D6 | views.py:626 reads the Profile row (ping_log_limit, no personal data); views.py:632-635 reads Ping rows (remote_addr, ua) in a separate query. |
| `healthchecks-api-pings-read-l632` | `api/views.py:632-635` | new | D6 | split from `healthchecks-api-pings-read`: views.py:632-635 builds one Ping query on the check (order, defer body_raw, limit) and runs it with list(); Ping rows hold remote_addr and ua. |
| `human-essentials-families-create-write` | `partners/families_controller.rb:42` | change | D6 | families_controller.rb:40 only builds the record, :42 @family.save is the write; narrow to the save. |
| `human-essentials-families-update-write` | `partners/families_controller.rb:51` | split | D6 | families_controller.rb:51 find reads a family by params[:id], :53 update writes the family attributes; one flow per call. |
| `human-essentials-families-update-write-l53` | `partners/families_controller.rb:53` | new | D6 | split from `human-essentials-families-update-write`: families_controller.rb:53 @family.update(family_params) writes the guardian fields. |
| `human-essentials-authorized-members-create-write` | `partners/authorized_family_members_controller.rb:20` | change | D6 | authorized_family_members_controller.rb:18 only builds the record, :20 save is the write; narrow to the save. |
| `human-essentials-authorized-members-update-write` | `partners/authorized_family_members_controller.rb:28` | split | D6 | authorized_family_members_controller.rb:28 find_by reads the member, :30 update writes the permitted fields; one flow per call. |
| `human-essentials-authorized-members-update-write-l30` | `partners/authorized_family_members_controller.rb:30` | new | D6 | split from `human-essentials-authorized-members-update-write`: authorized_family_members_controller.rb:30 update(authorized_family_member_params) writes first_name, last_name, date_of_birth. |
| `human-essentials-authorized-members-destroy` | `partners/authorized_family_members_controller.rb:38` | split | D6 | authorized_family_members_controller.rb:38 find_by reads the member, :40 destroy deletes it; one flow per call. |
| `human-essentials-authorized-members-destroy-l40` | `partners/authorized_family_members_controller.rb:40` | new | D6 | split from `human-essentials-authorized-members-destroy`: authorized_family_members_controller.rb:40 destroy deletes the member row. |
| `human-essentials-export-partners-counties-read` | `exports/export_partners_csv_service.rb:186-191` | change | D6 | export_partners_csv_service.rb:186-191 is one statement (@county_list_by_regions = partners.joins.group.pluck.to_h); span the whole statement. |
| `human-essentials-user-invite-new-user-db` | `services/user_invite_service.rb:41-47` | change | D6 | user_invite_service.rb:41 User.invite! with its block is one statement ending at line 47; span 41-47. |
| `human-essentials-user-invite-new-user-email` | `services/user_invite_service.rb:41-47` | change | D6 | user_invite_service.rb:41 User.invite! with its block is one statement ending at line 47; span 41-47. |
| `human-essentials-profiles-update-counties-read` | `partners/profiles_controller.rb:20` | change | D2, D6 | profiles_controller.rb:20 County.in_category_name_order is the read; :21 is a call into PartnerProfileUpdateService (business service, D2), not labelled here. Narrow to line 20. |
| `mall-member-register-insert` | `impl/UmsMemberServiceImpl.java:105` | split | D6, wrong anchor | UmsMemberServiceImpl:101 is the default-level lookup (no personal data); the member insert is memberMapper.insert(umsMember) at 105, carrying username, phone and hashed password. Keep id on 105, add the level lookup as new record. |
| `mall-member-register-insert-l101` | `impl/UmsMemberServiceImpl.java:101` | new | D6 | split from `mall-member-register-insert`: UmsMemberServiceImpl:101 memberLevelMapper.selectByExample(levelExample) reads the default level row; no personal data. |
| `mall-member-update-password-write` | `impl/UmsMemberServiceImpl.java:135` | change | D1, D6 | UmsMemberServiceImpl:134 only sets the encoded password on the object; the write is memberMapper.updateByPrimaryKeySelective at 135. The stored hash is pd:Password, not PasswordVerifier. |
| `mall-order-insert` | `impl/OmsPortalOrderServiceImpl.java:224` | change | category | OmsPortalOrderServiceImpl:224 orderMapper.insert(order); order carries receiver detail address (207) with the other receiver fields, so pd:PhysicalAddress is missing. |
| `mall-order-cancel-update` | `impl/OmsPortalOrderServiceImpl.java:309` | change | category | OmsPortalOrderServiceImpl:309 updateByPrimaryKeySelective(cancelOrder) writes the full order row with member id, like the labelled updates at 349 and 416 (pd:UID). |
| `mall-admin-register-insert` | `impl/UmsAdminServiceImpl.java:94` | change | D1 | UmsAdminServiceImpl:94 adminMapper.insert(umsAdmin) after the password is encoded at 93; the stored hash is pd:Password. |
| `mall-admin-update-password-write` | `impl/UmsAdminServiceImpl.java:259` | change | D1 | UmsAdminServiceImpl:259 adminMapper.updateByPrimaryKey(umsAdmin) stores the encoded new password; stored hash is pd:Password. |
| `ntfy-payments-webhook-user-by-customer` | `server/server_payments.go:429` | change | D6 | server_payments.go:429 UserByStripeCustomer(ev.Customer) is the lookup; 428 to 434 hold a closure wrapper and a util.Retry call, so anchor narrowed to the call. |
| `ntfy-webpush-subscribe-inbound` | `server/server_webpush.go:95` | change | D6 | server_webpush.go:95 reads the request body; line 96 is a validation condition, not a call. Anchor narrowed to 95. |
| `ntfy-webpush-expire-and-read-expiring` | `server/server_webpush.go:209` | split | D6 | server_webpush.go:209 RemoveExpiredSubscriptions and :213 SubscriptionsExpiring are two store calls; keep 209, new record for 213. |
| `ntfy-webpush-expire-and-read-expiring-l213` | `server/server_webpush.go:213` | new | D6 | split from `ntfy-webpush-expire-and-read-expiring`: server_webpush.go:213 s.webPush.SubscriptionsExpiring reads the stored subscriptions that expire soon. |
| `ntfy-account-inbound` | `server/server_account.go:37` | change | wrong anchor, D6 | server_account.go:37 readJSONWithLimit reads the signup body (Email, Username, Password). Lines 41 to 48 hold a check, a log and store calls, not the body read. |
| `ntfy-account-get-emails` | `server/server_account.go:187` | split | D6 | server_account.go:187 Emails(u.ID) and :191 PendingEmails(u.ID) are two store calls; keep 187, new record for 191. |
| `ntfy-account-get-emails-l191` | `server/server_account.go:191` | new | D6 | split from `ntfy-account-get-emails`: server_account.go:191 s.userManager.PendingEmails(u.ID) reads unverified email addresses for the user. |
| `ntfy-account-delete-confirm-password` | `server/server_account.go:222` | split | D6 | server_account.go:222 Authenticate(u.Name, req.Password) and :225 CanChangeUser(u.Name) are two store calls (CanChangeUser reads the user row); keep 222, new record for 225. |
| `ntfy-account-delete-confirm-password-l225` | `server/server_account.go:225` | new | D6 | split from `ntfy-account-delete-confirm-password`: server_account.go:225 userManager.CanChangeUser(u.Name) loads the user by name in manager.go:341. |
| `ntfy-account-password-change` | `server/server_account.go:261` | split | D6 | server_account.go:261 Authenticate(u.Name, req.Password) and :265 ChangePassword(u.Name, req.NewPassword) are two store calls; keep 261, new record for 265. |
| `ntfy-account-password-change-l265` | `server/server_account.go:265` | new | D6 | split from `ntfy-account-password-change`: server_account.go:265 s.userManager.ChangePassword(u.Name, req.NewPassword, false) stores the new password hash. |
| `ntfy-account-login-create-token` | `server/server_account.go:281` | change | D3 | server_account.go:281 CreateToken stores a new session token and returns it as token; the bare store token needs dpx:AccessToken. |
| `ntfy-account-email-delete` | `server/server_account.go:760` | split | D6 | server_account.go:760 RemoveEmail and :764 DeleteEmailVerification are two store calls; keep 760, new record for 764. |
| `ntfy-account-email-delete-l764` | `server/server_account.go:764` | new | D6 | split from `ntfy-account-email-delete`: server_account.go:764 s.userManager.DeleteEmailVerification(u.ID, req.Email) removes the pending verification row. |
| `saas-starter-login-actions-log-activity-insert` | `(login)/actions.ts:44` | change | categories | actions.ts:44 inserts newActivity built at 38-43 with userId, teamId and ipAddress, so the written row also carries an IP address. |
| `saas-starter-login-update-password` | `(login)/actions.ts:278-281` | change | D1 | actions.ts:280 writes passwordHash to users, a stored password hash, so dpx:PasswordVerifier becomes pd:Password. |
| `saas-starter-checkout-user-select` | `checkout/route.ts:57-61` | change | D1 | checkout/route.ts:57 select() reads the whole users row including passwordHash, so dpx:PasswordVerifier becomes pd:Password. |
| `saas-starter-webhook-secret-config` | `webhook/route.ts:5` | rejected | declaration | webhook/route.ts:5 reads STRIPE_WEBHOOK_SECRET into a constant; this is a config declaration and moves no data between components (the secret is only used at line 14). |
| `saas-starter-user-route-response` | `user/route.ts:4-5` | change | D1 | user/route.ts:4-5 getUser() returns the full users row (queries.ts:26-36, select() with passwordHash) and Response.json(user) sends it, so dpx:PasswordVerifier becomes pd:Password. |
| `saas-starter-session-auth-secret-config` | `auth/session.ts:6` | rejected | declaration | session.ts:6 encodes process.env.AUTH_SECRET into a module constant; config declaration like the webhook secret, no data moves between components. |
| `magento-login-post-to-authenticate` | `Account/LoginPost.php:191-192` | change | D4 | LoginPost.php:191 passes login['username'] to authenticate; Magento's login field named username holds the email address by default, so pd:EmailAddress, not pd:Username |
| `nopcommerce-cookie-claim-to-customer-lookup` | `Authentication/CookieAuthenticationService.cs:125` | rejected | D2 | CookieAuthenticationService.cs:125 calls _customerService.GetCustomerByEmailAsync, a call into the CustomerService business service; the repository access is inside CustomerService, not at this line |
| `nopcommerce-cookie-claim-to-customer-lookup-by-username` | `Authentication/CookieAuthenticationService.cs:117` | rejected | D2 | CookieAuthenticationService.cs:117 calls _customerService.GetCustomerByUsernameAsync, a call into the CustomerService business service; the repository access is inside CustomerService |
| `nopcommerce-validate-to-current-password` | `Customers/CustomerRegistrationService.cs:157` | rejected | D2 | CustomerRegistrationService.cs:157 calls _customerService.GetCurrentPasswordAsync, a call into the CustomerService business service; no data-access call at this line |
| `nopcommerce-email-to-customer-lookup` | `Customers/CustomerRegistrationService.cs:141` | rejected | D2 | CustomerRegistrationService.cs:141 calls _customerService.GetCustomerByUsernameAsync, a call into the CustomerService business service; no data-access call at this line |
| `nopcommerce-email-to-customer-lookup-by-email` | `Customers/CustomerRegistrationService.cs:142` | rejected | D2 | CustomerRegistrationService.cs:142 calls _customerService.GetCustomerByEmailAsync, a call into the CustomerService business service; no data-access call at this line |
| `nopcommerce-failed-login-to-lockout` | `Customers/CustomerRegistrationService.cs:170` | rejected | D2 | CustomerRegistrationService.cs:170 calls _customerService.UpdateCustomerAsync, a call into the CustomerService business service; the repository write is inside CustomerService |
| `strapi-reset-email-send` | `services/auth.ts:126-139` | rejected | D2 | auth.ts:126-139 calls strapi.plugin('email').service('email').sendTemplatedEmail, a call into the email plugin service; the send to a mail provider is in the plugin, outside the cited file |
| `directus-login-emitter-filter` | `services/authentication.ts:114-127` | change | D5 | authentication.ts:114 sits in AuthenticationService, whose methods are login, refresh, logout and verifyPassword (sign-in and sessions), so the caller is auth_service; both ends of this in-component record name the same class |
| `magento-send-reset-email-flow` | `Model/AccountManagement.php:1308` | change | D5 | AccountManagement.php:1308 sits in AccountManagement, whose methods are authenticate, activate, createAccount, resetPassword, changePassword and password-reset mail (credentials), so the caller is auth_service; both ends of this in-component record name the same class |
| `discourse-auth-token-lookup-flow` | `models/user_auth_token.rb:148-150` | change | D3 | user_auth_token.rb:148-150 hashes the bare token and looks it up in the auth token table with where(auth_token = :token), so the token read from the store is dpx:AccessToken |
| `orchard-openid-token-to-store` | `Stores/OpenIdTokenStore.cs:47` | change | D3 | OpenIdTokenStore.cs:47 saves the bare token entity to the YesSql store, so dpx:AccessToken |
| `redmine-api-key-token-create` | `models/user.rb:459` | change | D3 | user.rb:459 creates the API token row (create_api_token with action api); an API token is dpx:AccessToken, not a session token |
| `redmine-token-find-active-user` | `models/token.rb:97` | change | D3 | token.rb:97 reads a bare token from the tokens table for any action (session, api, recovery, autologin), so dpx:AccessToken |
| `redmine-session-token-create` | `models/user.rb:466` | change | D3 | user.rb:466 writes a bare token row with Token.create! (action session), so dpx:AccessToken with the user id |
