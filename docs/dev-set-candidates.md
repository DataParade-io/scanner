# Development-set candidates: data flows, occurrences, trust boundaries, STRIDE

> **Sealed test set.** This research did not open, clone or read the sealed test set (`scanner-testset-sealed`) and cannot tell which candidates overlap it. The playbook ([eval-improvement-loop.md](eval-improvement-loop.md), "Building a new set") asks for a check against the sealed set before a candidate is used. On 2026-12-14 the owner decided that development sets for data flows, boundaries and STRIDE may be built from this list without waiting for that check. The rules that remain: never open or copy from the sealed set, and leave out any repository known to be in it (none is known to this research). The owner can still run the check; a candidate it flags should be dropped from the development sets.

Research for [DATAP-1045](https://dataparade.atlassian.net/browse/DATAP-1045) (Kanbus `KDATAP-aca06c`). This file proposes repositories; it adds no packet, label, run record or scanner change. The development sets built from it are separate changes. Metadata was read from GitHub on 2026-12-14.

## What is missing

Data flows, occurrences, trust boundaries and STRIDE have no development set, so tuning on the main benchmark can raise their numbers without making the scanner better ([eval-improvement-loop.md](eval-improvement-loop.md)). Main-set numbers on develop (run records `20261214T16*-2789534a`): data flows 5.5% recall and 1.2% precision; occurrences 82.8% recall and 1.7% precision (3,025 reported for 64 labelled); boundary flow recall 9.1%; STRIDE recall 27.8% with 91 scanner decisions that have no label.

The main set's labels for these layers are thin. Accepted flow labels exist in 25 of the 34 real packets and occurrence labels in 20, most with fewer than ten records. Boundary and STRIDE labels exist only for chatwoot, directus, marketmenow and the juice-shop STRIDE packet.

So a development set for these layers needs repositories where:

- personal data is stored in named fields (occurrences), and moves from a request to a store, a file, a queue or a vendor (flows);
- there is more than one process, store or outside party, so that crossings exist (boundaries);
- security controls are present, and some are realistically absent (STRIDE);
- the in-scope code is small enough to label in full, so precision can be measured over a closed scope.

The existing sets already cover these stacks: Rails (chatwoot, discourse, redmine, spree, huginn, casa), Django and Python (saleor, posthog, vgs-django, easy-school, yjdh, readthedocs, pontoon, dispatch), Node and Express (ghost, directus, medusa, strapi, auth0-express, juice-shop), Next.js (calcom, ai-chatbot, taxonomy, umami), Go (gitea, ory/kratos, pocketbase, casdoor, supabase/auth), ASP.NET (nopCommerce, OrchardCore, eShop), PHP and Laravel (wordpress, drupal, magento, koel, pterodactyl), Java and Spring (spring-petclinic, keycloak, jhipster-sample-app). No set has a NestJS application, an Elixir application, a package registry, a CRM, a notification server or a social-services application.

## How the candidates were chosen

- **Licence.** MIT, Apache-2.0 or BSD only. Where GitHub reports no SPDX id, the LICENSE file was read.
- **Not in another set.** Every repository in `tests/benchmark/repos/`, `heldout/third-party/`, `heldout/components/` and `stride-packets/` is excluded, and so are forks and close siblings of them (see "Considered and not proposed").
- **Read, not guessed.** Each candidate's default branch was shallow-cloned outside this repository, at the commit in the table, and the evidence cited below was read in that clone. The scanner was not run on any candidate and no scanner output was consulted. These notes are selection evidence, not labels: labellers must read the code again at the pinned commit.
- **Size.** Non-test source files and lines in the proposed scope. Tests, migrations, generated code, vendored assets and front-end bundles are left out of the count.
- **Activity.** A commit in 2025 or 2026, with one stated exception (NodeGoat).

## Summary

"Last commit" is the newest commit on the default branch. The four layer columns are a judgement from reading the code of how strongly the candidate would exercise each layer: ●● strong, ● some.

| # | Repository | Licence | Stars | Last commit | Language, framework | Proposed scope | Flows | Occurrences | Boundaries | STRIDE |
| ---: | --- | --- | ---: | --- | --- | --- | :---: | :---: | :---: | :---: |
| 1 | [rubygems/rubygems.org](https://github.com/rubygems/rubygems.org) | MIT | 2,446 | 2026-12-14 `d3c6201` | Ruby, Rails | 541 files, 25.7k lines | ● | ● | ●● | ●● |
| 2 | [rubyforgood/human-essentials](https://github.com/rubyforgood/human-essentials) | MIT | 602 | 2026-12-13 `8bea86f` | Ruby, Rails | 297 files, 18.1k lines | ●● | ●● | ● | ● |
| 3 | [healthchecks/healthchecks](https://github.com/healthchecks/healthchecks) | BSD-3-Clause | 10,615 | 2026-12-14 `adabf91` | Python, Django | 234 files, 17.2k lines | ●● | ● | ●● | ●● |
| 4 | [Django-CRM/Django-CRM](https://github.com/Django-CRM/Django-CRM) | MIT | 2,483 | 2026-10-31 `f63fe8c` | Python, Django REST Framework | 140 files, 32.6k lines | ●● | ●● | ●● | ● |
| 5 | [sahat/hackathon-starter](https://github.com/sahat/hackathon-starter) | MIT | 35,261 | 2026-12-14 `c2f904c` | JavaScript, Express | 16 files, 6.9k lines | ●● | ● | ● | ●● |
| 6 | [OWASP/NodeGoat](https://github.com/OWASP/NodeGoat) | Apache-2.0 | 2,096 | 2023-06-21 `c5cb68a` | JavaScript, Express | 23 files, 1.5k lines | ● | ●● | ● | ●● |
| 7 | [hoppscotch/hoppscotch](https://github.com/hoppscotch/hoppscotch) (backend) | MIT | 81,110 | 2026-11-27 `f690151` | TypeScript, NestJS | 190 files, 27.6k lines | ● | ● | ● | ●● |
| 8 | [boxyhq/saas-starter-kit](https://github.com/boxyhq/saas-starter-kit) | Apache-2.0 | 4,973 | 2026-05-08 `abc9b68` | TypeScript, Next.js | 102 files, 7.2k lines | ●● | ● | ●● | ●● |
| 9 | [nextjs/saas-starter](https://github.com/nextjs/saas-starter) | MIT | 16,297 | 2025-12-11 `6e33e58` | TypeScript, Next.js | 32 files, 3.0k lines | ● | ● | ● | ● |
| 10 | [binwiederhier/ntfy](https://github.com/binwiederhier/ntfy) | Apache-2.0 or GPL-2.0 | 36,105 | 2026-12-14 `077dc2a` | Go, net/http | 112 files, 24.3k lines | ●● | ● | ●● | ●● |
| 11 | [apache/answer](https://github.com/apache/answer) | Apache-2.0 | 15,735 | 2026-12-09 `5a5bee4` | Go, Gin | 416 files, 65.9k lines | ● | ●● | ● | ● |
| 12 | [simplcommerce/SimplCommerce](https://github.com/simplcommerce/SimplCommerce) | Apache-2.0 | 4,405 | 2026-06-08 `3472ba0` | C#, ASP.NET Core | 368 files, 17.4k lines | ●● | ●● | ● | ● |
| 13 | [fullstackhero/dotnet-starter-kit](https://github.com/fullstackhero/dotnet-starter-kit) | MIT | 6,879 | 2026-11-28 `723293c` | C#, ASP.NET Core (.NET Aspire) | 728 files, 32.3k lines | ● | ● | ●● | ● |
| 14 | [BookStackApp/BookStack](https://github.com/BookStackApp/BookStack) | MIT | 19,177 | 2026-12-10 `bb541b7` | PHP, Laravel | 219 files, 20.8k lines | ● | ● | ●● | ●● |
| 15 | [laravelio/laravel.io](https://github.com/laravelio/laravel.io) | MIT | 2,496 | 2026-12-11 `1766bc2` | PHP, Laravel | 224 files, 11.0k lines | ●● | ● | ● | ● |
| 16 | [macrozheng/mall](https://github.com/macrozheng/mall) | Apache-2.0 | 85,111 | 2026-09-15 `dcaa93b` | Java, Spring Boot | 276 files, 16.2k lines | ●● | ●● | ●● | ● |

By framework: Rails 2, Django 2, Express 2, NestJS 1, Next.js 2, Go 2, ASP.NET Core 2, Laravel 2, Spring Boot 1. "Considered and not proposed" lists reserves for each framework, in case the sealed-set check removes candidates.

## Candidates

Paths are relative to each repository's root at the commit in the summary.

### 1. rubygems/rubygems.org

- **What it is:** the Ruby package registry (accounts, gem ownership, organizations, API keys, trusted publishing).
- **Proposed scope:** `app/models`, `app/controllers`, `app/jobs`, `app/mailers`, `app/policies`, `app/avo`, `lib`, `config`.
- **Personal data:** users' `email`, `handle`, `full_name`, `twitter_username`, `unconfirmed_email` and `webauthn_id` (`db/schema.rb` 723-749); IP addresses with GeoIP country (`app/models/ip_address.rb`, `app/models/geoip_info.rb`); user and organization events (`app/models/events/`).
- **Flows:** SendGrid delivery events come in with recipient addresses (`app/controllers/sendgrid_events_controller.rb`); new passwords are checked against Have I Been Pwned (`lib/password_breach_checker.rb:5`, the pwned gem); user-configured web hooks go out (`app/models/web_hook.rb`); gems go to S3 (`lib/rubygem_fs.rb`); Fastly purges (`lib/fastly.rb`); Honeybadger and Datadog.
- **Boundaries:** `docker-compose.yml` runs Postgres, memcached and OpenSearch; good_job workers (`config/initializers/good_job.rb`); OIDC trusted publishing from CI providers (`app/models/oidc/`); GitHub sign-in for admins (`lib/github_oauthable.rb`).
- **STRIDE:** rack-attack throttles (`config/initializers/rack_attack.rb`), TOTP and WebAuthn MFA (rotp, webauthn), bcrypt through Clearance, Pundit policies (`app/policies`), CSP and permissions-policy initializers, parameter filtering in logs.
- **Confusing negatives:** gem `authors` (`app/models/version.rb:91`) are public package metadata, not account data; the breach check sends only a hash prefix; a Fastly purge carries no personal data.
- **Why it adds coverage:** no package registry is in any set, and it is the most security-dense Rails code on this list.

### 2. rubyforgood/human-essentials

- **What it is:** inventory and distribution for diaper banks, with a partner portal where agencies register the families and children they serve.
- **Proposed scope:** `app/models`, `app/controllers`, `app/services`, `app/jobs`, `app/mailers`, `app/queries`, `app/pdfs`, `app/events`, `config`.
- **Personal data:** children's first and last name, `date_of_birth`, `gender`, `race`, `health_insurance` and `child_lives_with` (`db/schema.rb` 174-186); guardians' name, phone, ZIP code, county, employment, health insurance and military status (`db/schema.rb` 306-320); models in `app/models/partners/` (`child.rb`, `family.rb`, `authorized_family_member.rb`). Race and health insurance are special-category data, which no other candidate has.
- **Flows:** CSV exports (`app/services/exports/`), PDFs (`app/pdfs`), mailers, Active Storage to Azure or S3 (`config/storage.yml` 10-16), address geocoding (`app/models/concerns/geocodable.rb:6`), Google sign-in, Bugsnag, New Relic, reCAPTCHA (`Gemfile`).
- **Boundaries:** two user populations in one app (bank staff and partner agencies); delayed_job worker; Postgres.
- **STRIDE:** Devise and devise_invitable, reCAPTCHA, paper_trail audit history, role services (`app/services/add_role_service.rb`).
- **Confusing negatives:** items, kits, storage locations and inventory counts; donation and purchase records that hold no person.
- **Why it adds coverage:** the most sensitive personal data on the list, in a social-services domain no set has. The same organization maintains casa (components development set), which is a different application.

### 3. healthchecks/healthchecks

- **What it is:** cron and heartbeat monitoring that alerts people through about 30 channels.
- **Proposed scope:** `hc/` without tests and migrations (accounts, api, front, integrations, lib, logs, payments, `settings.py`, `urls.py`), and `docker/`.
- **Personal data:** account email, time zone and TOTP secret (`hc/accounts/models.py` 109-113); phone numbers in SMS, WhatsApp and call channels (`hc/integrations/sms/transport.py:63` sends `"To": self.channel.phone.value`); the source IP, user agent and body of each ping (`hc/api/models.py` 553-561, 695).
- **Flows:** 30 notification integrations under `hc/integrations/` (Twilio SMS and calls at `hc/integrations/sms/transport.py:17` and `hc/integrations/call/transport.py:18`, Signal, Telegram, Slack, Discord, PagerDuty, Opsgenie, Pushover, Matrix, Zulip, Microsoft Teams, webhooks and more); ping bodies to S3 (`hc/lib/s3.py`); alert and report email (`hc/lib/emails.py`).
- **Boundaries:** a public ping endpoint that untrusted hosts call; an inbound SMTP listener (`hc/api/management/commands/smtpd.py`); the `sendalerts` worker; Postgres (`docker/docker-compose.yml:6`).
- **STRIDE:** WebAuthn and TOTP (`hc/lib/webauthn.py`, fido2), token-bucket rate limits (`hc/api/management/commands/prunetokenbucket.py`), signed URLs (`hc/lib/signing.py`), Django CSRF.
- **Confusing negatives:** most integrations send only a check's name and status, not personal data; the ping IP is usually a server's address, which labellers must decide on.
- **Why it adds coverage:** many outbound vendor flows from one place, two inbound channels (HTTP and SMTP), and a moderate, well-structured scope.

### 4. Django-CRM/Django-CRM

- **What it is:** a CRM API (leads, contacts, accounts, cases, invoices) with a separate front end.
- **Proposed scope:** the backend is 96k lines, so the scope is narrowed to `backend/crm`, `backend/contacts`, `backend/leads`, `backend/accounts`, `backend/webforms`, `backend/webhooks`, `backend/cases/inbound`, `backend/common/models.py`, `backend/common/tasks.py` and `backend/common/views`. The front end and mobile app are out.
- **Personal data:** contacts' first and last name, email, phone, E.164 phone, LinkedIn URL, address, city and postcode (`backend/contacts/models.py` 20-47); leads' name, email and phone (`backend/leads/models.py` 50-53).
- **Flows:** public web forms create leads, with captcha verification (`backend/webforms/captcha.py`); inbound email becomes cases (`backend/cases/inbound/`); outbound webhooks (`backend/webhooks/`); email through django-ses (`backend/pyproject.toml`); Celery tasks.
- **Boundaries:** `docker-compose.yml` runs db, redis, backend, celery-worker, celery-beat and frontend; Postgres row-level security per organization (`RLS_SETUP.md`, `backend/common/rls`).
- **STRIDE:** JWT (simplejwt), rate limits and throttles (`backend/common/ratelimit.py`, `backend/common/throttles.py`), audit log (`backend/common/audit_log.py`), Sentry scrubbing (`backend/common/sentry_scrub.py`), portal tokens.
- **Confusing negatives:** opportunity amounts, invoice line items, organization settings.
- **Why it adds coverage:** a CRM, where personal data is the product; no CRM is in any set. The repository has a `CLAUDE.md`, so much of its recent code may be machine-written.

### 5. sahat/hackathon-starter

- **What it is:** an Express boilerplate with accounts, about ten OAuth providers and demos of many vendor APIs.
- **Proposed scope:** `app.js`, `config/`, `controllers/`, `models/`. Small in files but dense: `controllers/api.js` alone is a large share of the lines.
- **Personal data:** `models/User.js` 7-65: email, password, reset and verification tokens with hashed request IPs, WebAuthn credentials, OAuth ids for ten providers, and a profile with name, gender, location, website and picture.
- **Flows:** OAuth sign-in (`config/passport.js`); the contact form sends email through Nodemailer (`controllers/contact.js`, `config/nodemailer.js`); API demos in `controllers/api.js` (Stripe, Twilio, PayPal, Lob, GitHub, Google Maps, Drive and Sheets, QuickBooks, Tumblr, Twitch, Steam and others); AI demos through LangChain with a MongoDB vector store (`controllers/ai.js`, `controllers/ai-agent.js`); sessions in MongoDB (connect-mongo).
- **Boundaries:** browser, Express, MongoDB and a dozen vendors.
- **STRIDE:** lusca CSRF, express-rate-limit, bcrypt, WebAuthn and TOTP, token revocation (`config/token-revocation.js`).
- **Confusing negatives:** many API demos query public data (Wikipedia, TVMaze, PubChem, Open Library) and send no personal data, which makes good flow negatives.
- **Why it adds coverage:** many vendor flows in a few files. It is a starter, not a product.

### 6. OWASP/NodeGoat

- **What it is:** OWASP's deliberately vulnerable Node.js app, with a tutorial that documents each OWASP Top 10 flaw and its fix.
- **Proposed scope:** `server.js`, `config/`, `app/routes`, `app/data`; `app/views` for the template flaws.
- **Personal data:** the profile stores SSN, date of birth, address, bank account and routing number (`app/data/profile-dao.js:42`), in clear text although the comment at line 17 says to encrypt them.
- **Flows:** profile to MongoDB; the research page fetches a URL built from user input (`app/routes/research.js:16`, needle).
- **Boundaries:** browser, Express, MongoDB, and the outbound fetch.
- **STRIDE:** known answers. The tutorial in `app/views/tutorial` documents each flaw. CSRF and several helmet protections are commented out (`server.js` 7-61); NoSQL injection through `$where` (`app/data/allocations-dao.js` 73-78).
- **Why it adds coverage:** a known-answer STRIDE packet like juice-shop (`stride-packets/`), so STRIDE labels rest on documented answers.
- **Caveats:** a teaching app, not a product, and inactive since 2023-06. Use it for STRIDE and boundaries only if the owner accepts a synthetic app in the set.

### 7. hoppscotch/hoppscotch (backend only)

- **What it is:** the server of an open-source API client: accounts, teams, shared collections, request history.
- **Proposed scope:** `packages/hoppscotch-backend/src` and `packages/hoppscotch-backend/prisma`; root `docker-compose.yml`. The web, desktop and CLI packages are out.
- **Personal data:** `User` with email, display name, photo URL, refresh token, last login and saved REST and GraphQL sessions (`prisma/schema.prisma` 126-135); team invitations by email; the user's request history (`src/user-history/`), which can hold headers and tokens.
- **Flows:** magic-link and invitation email over SMTP (`src/mailer/`); GitHub, Google and Microsoft sign-in (`src/auth/strategies/`); Redis pub/sub for GraphQL subscriptions; PostHog telemetry (`src/posthog/posthog.service.ts:40`).
- **Boundaries:** API server, Postgres, Redis, SMTP, identity providers, and an admin surface (`src/admin/`).
- **STRIDE:** `@nestjs/throttler`, JWT access and refresh tokens (`src/auth/strategies/rt-jwt.strategy.ts`), a redirect-URI validator (`src/auth/redirect-uri.validator.ts`), admin guards.
- **Confusing negatives:** the PostHog event is keyed by an instance id (`INFRA.ANALYTICS_USER_ID`), not by a user, so it is a flow without personal data.
- **Why it adds coverage:** the only NestJS and GraphQL server on the list; no set has one.

### 8. boxyhq/saas-starter-kit

- **What it is:** a B2B SaaS starter on Next.js: teams, invitations, SAML single sign-on, directory sync, audit logs, webhooks, billing.
- **Proposed scope:** `pages/api`, `lib`, `models`, `middleware.ts`, `prisma`. Pages and components are out.
- **Personal data:** `User` with name, email, password, image, failed-login count and lock time (`prisma/schema.prisma` 56-64); sessions; invitation email.
- **Flows:** a Stripe customer is created with the user's email (`lib/stripe.ts` 18-21); SAML SSO and SCIM directory sync through BoxyHQ Jackson (`lib/jackson.ts`); audit events to Retraced (`lib/retraced.ts`); webhooks through Svix (`lib/svix.ts`); Slack (`lib/slack.ts`); email (`lib/email`); reCAPTCHA (`lib/recaptcha.ts`); Sentry and Mixpanel (`package.json`).
- **Boundaries:** browser, Next.js server, Postgres (`docker-compose.yml`), and five SaaS parties.
- **STRIDE:** account lock after failed logins (`lib/accountLock.ts`), RBAC (`lib/rbac.ts`, `lib/permissions.ts`), reCAPTCHA, audit log, SSO.
- **Why it adds coverage:** enterprise identity (SAML, SCIM) and audit-log flows, which no Next.js packet has.

### 9. nextjs/saas-starter

- **What it is:** a minimal Next.js App Router SaaS starter with Postgres and Stripe.
- **Proposed scope:** the whole repository: `app/`, `lib/`, `middleware.ts`. Small enough to label every line.
- **Personal data:** users' name, email, password hash and role (`lib/db/schema.ts` 13-16); the IP address on every activity-log row (`lib/db/schema.ts:54`); invitation email (`lib/db/schema.ts:62`).
- **Flows:** Stripe Checkout and its webhook (`lib/payments/stripe.ts`, `app/api/stripe/webhook/route.ts`); activity logging with the IP; Postgres through Drizzle.
- **STRIDE:** bcrypt, a session JWT signed with jose in a cookie (`lib/auth/session.ts`), route protection in `middleware.ts`, zod validation of server actions. There is no rate limiting on sign-in, which is a realistic absent control.
- **Confusing negatives:** Stripe Checkout gets the customer id, not the email; the card and billing details are entered on Stripe's page.
- **Why it adds coverage:** server actions instead of API routes, and a scope small enough to make an exact precision denominator.

### 10. binwiederhier/ntfy

- **What it is:** a publish-subscribe push-notification server with accounts, tiers and billing.
- **Licence:** dual Apache-2.0 and GPL-2.0 (`LICENSE`, `LICENSE.GPLv2`); the Apache-2.0 option is permissive. See the questions below.
- **Proposed scope:** the Go packages `server`, `user`, `model`, `mail`, `payments`, `s3`, `twilio`, `webpush`, `attachment`, `ban`, `limit`, `visitor`, `message`, `topic`, `db`, `util`, `log`. The React app in `web/` and the docs are out.
- **Personal data:** accounts and tokens with last access time and last origin IP (`user/types.go` 63-72), phone numbers (`user/`), message bodies, email recipients, visitor IPs.
- **Flows:** Twilio phone calls that read the message aloud (`server/server_twilio.go` 32-49); Firebase Cloud Messaging (`server/server_firebase.go`); Web Push (`server/server_webpush.go`); Stripe billing (`server/server_payments.go`); outbound email (`mail/sender.go:137`); attachments to S3 (`s3/`); a Matrix push gateway (`server/server_matrix.go`).
- **Boundaries:** a public HTTP API, an inbound SMTP server (`server/smtp_server.go`), push providers, Stripe webhooks, SQLite or Postgres (`user/manager_sqlite.go`, `user/manager_postgres.go`).
- **STRIDE:** per-visitor rate limits (`server/visitor.go`, `server/server_rate_visitor.go`, `limit/`), bans (`ban/`), topic access control (`user/`), bcrypt.
- **Why it adds coverage:** a notification server with many outbound channels; the Go packets in other sets are a forge, a BaaS and auth servers.

### 11. apache/answer

- **What it is:** a question-and-answer community platform (Apache Software Foundation project).
- **Proposed scope:** `internal/`, `pkg/`, `plugin/` without migrations and tests. At 65.9k lines it is the largest candidate; `internal/controller`, `internal/service`, `internal/repo`, `internal/entity`, `internal/router` and `internal/base/middleware` would be a smaller first scope.
- **Personal data:** `internal/entity/user_entity.go` 53-69: email, display name, avatar, mobile, bio, website, location and IP info, set from the registration IP (`internal/service/content/user_service.go:544`).
- **Flows:** email through gomail (`internal/service/export/email_service.go:135`); the AI assistant sends users' questions to an OpenAI-compatible API (`internal/controller/ai_controller.go:255`); plugin interfaces for OAuth connectors, captcha, CDN, search and storage (`plugin/`).
- **Boundaries:** the plugin boundary (third-party plugins run in process), the database, the AI provider, SMTP.
- **STRIDE:** rate-limit middleware (`internal/base/middleware/rate_limit.go`), roles and permissions (`internal/service/role`, `internal/service/permission`), reports and review moderation.
- **Why it adds coverage:** many personal-data fields in one Go entity, and an AI flow of user content.

### 12. simplcommerce/SimplCommerce

- **What it is:** a modular e-commerce application on ASP.NET Core.
- **Proposed scope:** the `src/Modules/SimplCommerce.Module.*` modules Core, Orders, Checkouts, Payments, PaymentStripe, PaymentBraintree, PaymentPaypalExpress, EmailSenderSendgrid, EmailSenderSmtp, StorageAmazonS3, StorageAzureBlob, ShoppingCart, Contacts, ActivityLog and Notifications, plus `src/SimplCommerce.WebHost` and `src/SimplCommerce.Infrastructure`. C# only; Razor views and `wwwroot` are out.
- **Personal data:** `User.FullName` (`Module.Core/Models/User.cs:23`) with ASP.NET Identity email and phone; addresses with contact name, address line, city and ZIP code (`Module.Core/Models/Address.cs` 17-32); order addresses; the contact form.
- **Flows:** payments to Stripe, Braintree and PayPal Express (their modules); email through SendGrid or SMTP; files to S3 or Azure Blob; Google and Facebook sign-in (`src/SimplCommerce.WebHost/Extensions/ServiceCollectionExtensions.cs` 171-181).
- **Boundaries:** plug-in modules in one process, the database, payment gateways, a SignalR hub.
- **STRIDE:** ASP.NET Identity, anti-forgery tokens, role authorization, activity log.
- **Why it adds coverage:** payment and storage flows behind swappable provider modules. Its domain is the same as nopCommerce in the main set, but the code is unrelated.

### 13. fullstackhero/dotnet-starter-kit

- **What it is:** a multi-tenant .NET 10 modular monolith starter (identity, billing, auditing, files, webhooks) with an Aspire app host.
- **Proposed scope:** `src/Modules/{Identity, Billing, Auditing, Files, Notifications, Webhooks}`, `src/BuildingBlocks/{Mailing, Storage, Web}`, `src/Host/{FSH.Starter.Api, FSH.Starter.AppHost}`.
- **Personal data:** users' first and last name, email and phone (`src/Modules/Identity/Modules.Identity.Contracts/v1/Users/RegisterUser/RegisterUserCommand.cs` 8-14); sessions with parsed user agents (UAParser); audit trails.
- **Flows:** email through SendGrid or SMTP (`src/BuildingBlocks/Mailing/Services/SendGridMailService.cs`, `SmtpMailService.cs`); S3 storage (`src/BuildingBlocks/Storage/S3/S3StorageService.cs`); outbound webhooks (`src/Modules/Webhooks/Modules.Webhooks/Services/WebhookDeliveryService.cs`); OpenTelemetry export (`src/BuildingBlocks/Web/Observability`); Redis.
- **Boundaries:** tenant isolation with Finbuckle multi-tenancy; the topology is declared in code (`src/Host/FSH.Starter.AppHost/AppHost.cs`: Postgres at line 14, a Valkey container, the API and migrator projects).
- **STRIDE:** JWT bearer, permission checks, rate limiting (`src/BuildingBlocks/Web/RateLimiting/Extensions.cs`), the auditing module, quotas.
- **Why it adds coverage:** tenant boundaries and an infrastructure-as-code topology; eShop in the components set is microservices and the main-set .NET packets are MVC CMS and commerce.
- **Caveat:** a starter kit with demo data.

### 14. BookStackApp/BookStack

- **What it is:** a self-hosted wiki with enterprise sign-in options.
- **Proposed scope:** `app/Access`, `app/Users`, `app/Activity`, `app/Uploads`, `app/Api`, `app/Http`, `app/Config`, `app/App`, `routes`.
- **Personal data:** users' name, email and avatar; the IP on each activity-log entry (`app/Activity/Tools/ActivityLogger.php:55`), truncated to a configured precision (`app/Activity/Tools/IpFormatter.php`); comments and mentions.
- **Flows:** LDAP, SAML2, OIDC and social sign-in through Socialite (GitHub, Google, Microsoft Azure, Okta, Discord, GitLab, Twitch; `app/Access/`); outbound webhooks (`app/Activity/DispatchWebhookJob.php`); email notifications; uploads to S3 through Flysystem.
- **Boundaries:** external identity providers, webhook receivers, S3, the database and cache.
- **STRIDE:** login throttling (`app/Access/Controllers/ThrottlesLogins.php`), TOTP and backup-code MFA with a verification limiter (`app/Access/Mfa/MfaVerificationLimiter.php`), email confirmation, roles and permissions, audit log.
- **Confusing negatives:** the IP-precision setting is a privacy control on an occurrence, which tests whether labels and the scanner treat a reduced IP as personal data.
- **Why it adds coverage:** the richest set of identity boundaries on the list, in Laravel.

### 15. laravelio/laravel.io

- **What it is:** the Laravel community portal (forum, articles, profiles).
- **Proposed scope:** `app`, `routes`, `config`.
- **Personal data:** `app/Models/User.php` 52-64: name, email, Twitter and Bluesky handles, website, username, IP, GitHub id and username, bio.
- **Flows:** GitHub sign-in and the GitHub API (`app/Http/Controllers/Auth/GitHubController.php`, `app/Social/GithubUserApi.php`); Bluesky and Telegram notifications (`app/Notifications/PostArticleToBluesky.php`, `app/Notifications/ArticleSubmitted.php`); articles indexed in Algolia through Scout (`app/Models/Article.php:32`); mail through Resend, Mailgun or Mailcoach; Unsplash images (`app/Jobs/SyncArticleImage.php`).
- **Boundaries:** web, queue, Algolia, S3.
- **STRIDE:** API rate limiting (`app/Providers/AppServiceProvider.php:68`, `routes/api.php:6`), spam reports and bans, policies (`app/Policies`), Sanctum tokens.
- **Confusing negatives:** article content sent to Algolia and Bluesky is public user content; whether an author's name in it is a personal-data flow is a judgement call.
- **Why it adds coverage:** a small, readable Laravel product with social and search vendors.

### 16. macrozheng/mall

- **What it is:** a Spring Boot e-commerce system: a shopper portal and an admin back office.
- **Proposed scope:** `mall-portal`, `mall-admin`, `mall-security`, `mall-search`, `mall-common`. `mall-mbg` is MyBatis Generator output (152 model files, 65.8k lines); leave it out and label only the few member and order model classes that the other modules use, by reading them.
- **Personal data:** `UmsMember` nickname, phone, gender, birthday, city and job (`mall-mbg/src/main/java/com/macro/mall/model/UmsMember.java` 19-46); `UmsMemberReceiveAddress` name, phone, postcode, province, city and street address (`UmsMemberReceiveAddress.java` 12-32); order receivers.
- **Flows:** Alipay payment (`mall-portal/.../service/impl/AlipayServiceImpl.java`, `config/AlipayClientConfig.java`); members cached in Redis (`UmsMemberCacheServiceImpl.java`); read history and favourites in MongoDB (`repository/MemberReadHistoryRepository.java`); order timeouts through RabbitMQ; search in Elasticsearch (`mall-search`); uploads to Aliyun OSS or MinIO (`mall-admin/.../controller/MinioController.java`); admin login log with the request IP (`mall-admin/.../UmsAdminServiceImpl.java:133`).
- **Boundaries:** `document/docker/docker-compose-env.yml` runs MySQL, Redis, Nginx, RabbitMQ, Elasticsearch, Logstash, Kibana, MongoDB and MinIO; the admin and portal are separate applications.
- **STRIDE:** Spring Security with JWT (`mall-security`), a registration code checked against Redis (`UmsMemberServiceImpl.java` 78-80), the admin login log.
- **Why it adds coverage:** the most data stores of any candidate, so many boundary crossings. The Spring packets in other sets (petclinic, the JHipster sample) are CRUD samples.
- **Caveats:** comments and documentation are in Chinese; generated code must be excluded.

## A suggested first selection

If every candidate passes the owner's check, this selection covers all four layers with one repository per framework and keeps the labelling effort moderate: healthchecks (Django), human-essentials (Rails), ntfy (Go), boxyhq/saas-starter-kit (Next.js), BookStack (Laravel), SimplCommerce (ASP.NET Core), mall (Spring Boot), and hackathon-starter (Express) or the hoppscotch backend (NestJS). NodeGoat can be added as a STRIDE-only packet if the owner wants known answers.

If the check removes one, substitute within its framework: rubygems.org for human-essentials, Django-CRM for healthchecks, apache/answer for ntfy, nextjs/saas-starter for boxyhq, laravel.io for BookStack, fullstackhero for SimplCommerce, and a reserve below for mall.

## Considered and not proposed

| Repository | Reason |
| --- | --- |
| kimai/kimai | AGPL-3.0. |
| pretalx/pretalx | AGPL-3.0 with additional terms (`LICENSE`). |
| cachethq/cachet | Custom licence (`LICENSE.md`), not MIT, Apache or BSD. |
| gogs/gogs, solidusio/solidus, dotnet-architecture/eShopOnWeb, spring-petclinic/spring-petclinic-microservices | Ancestor, fork or sibling of a packet already in a set (gitea, spree, eShop, spring-petclinic). |
| sqshq/piggymetrics (MIT, Spring Cloud) | Last commit 2021-11-15. Its microservices would suit boundaries otherwise. |
| HTBox/allReady (MIT, ASP.NET) | No push since 2022-12-09. |
| zulip/zulip (Apache-2.0), bagisto/bagisto (MIT) | Too large for a moderate packet (Bagisto: 2,816 source files, 500k lines). |
| lobsters/lobsters (BSD-3-Clause text; Rails; 4,869 stars; 2026-12-13; 354 files, 19.3k lines) | Reserve for Rails. Users, invitations, private messages, TOTP, rack-attack, Pushover, Mastodon and GitHub; one SQLite store, so few boundaries. |
| basecamp/once-campfire (MIT; Rails; 4,869 stars; 2026-12-10; 317 files, 14.1k lines) | Reserve for Rails. Chat with web-push subscriptions, sessions with IP and user agent, IP bans, bot webhooks, Open Graph fetching. |
| City-of-Helsinki/linkedevents (MIT; Django; 36 stars; 2026-12-14; 153 files, 34.8k lines) | Reserve for Django. Event sign-ups with name, address, email and phone, an encrypted field, a payment integration. Same organization as yjdh (main set). |
| OpenHumans/open-humans (MIT; Django; 89 stars; 2026-12-05; 102 files, 14.3k lines) | Reserve for Django. Members share personal data with research projects through OAuth2 (data-flow heavy); small community. |
| brocoders/nestjs-boilerplate (MIT; NestJS; 4,439 stars; 2026-08-08; 175 files, 8.1k lines) | Reserve for NestJS. Email, Google, Facebook and Apple sign-in, S3 uploads, mail. A template. |
| authelia/authelia (Apache-2.0; Go; 29,932 stars; 2026-12-13; 549 Go files in `internal/`) | Reserve for Go and STRIDE (regulation, TOTP, WebAuthn, Duo, LDAP). Kept back because three auth servers are already in the sets (ory/kratos, supabase/auth, casdoor). |
| kgrzybek/modular-monolith-with-ddd (MIT; .NET; 14,178 stars; 2024-04-20; 914 files, 26.9k lines) | Reserve for ASP.NET. Modules exchange integration events that carry member data (flows inside one process). Last commit 2024. |
| elunez/eladmin (Apache-2.0; Spring Boot; 21,878 stars; 2026-12-12; 342 Java files) | Reserve for Spring. Personal data is limited to admin users and a request log with IP and resolved location. |
| hexpm/hexpm (Apache-2.0; Elixir, Phoenix; 1,175 stars; 2026-12-14; 531 `.ex` files in `lib/`) | No Elixir application is in any set, but Elixir is outside the requested frameworks and it is a package registry like rubygems.org. |

## Questions for the owner

1. **Sealed-set check.** No longer a blocker (owner decision above). If the owner runs it anyway, which candidates should be dropped?
2. **Synthetic apps.** May the development set include a deliberately vulnerable app (NodeGoat) for STRIDE, as `stride-packets/juice-shop` does for the main set?
3. **Licences.** Is ntfy acceptable under the Apache-2.0 half of its dual licence? Is the lobsters licence (three-clause BSD text, no SPDX id on GitHub) acceptable if a reserve is needed?
4. **Same organization.** human-essentials is from rubyforgood, like casa in the components development set; linkedevents is from City-of-Helsinki, like yjdh in the main set. Are different applications from the same organization acceptable?
5. **One set or several.** Should one set carry all four layers, as the components set carries one, or should STRIDE and boundaries get their own smaller set?

## Next steps

1. Pick 6–8 candidates across frameworks (see "A suggested first selection") and pin the commits.
2. Optional: the owner checks the picks against the sealed set and drops any that overlap.
3. Write a labelling brief per layer, then label each packet from the code before the scanner runs on it. Each scope lists only the files read in full.
4. Add `--root` to the boundary and STRIDE report runners and `benchmark:*:<set>` scripts, as the components development set has.
5. Record one baseline run after every label is committed.
