# Scan output changes

This page lists changes to the scan result that consumers can see. The newest change is
first. Read it before you upgrade the scanner in a tool that stores or compares scan
results.

## Round 4: public CDNs are third parties (`cdn`)

Additive; nothing is removed or renamed. Decided 2026-12-13: a script, stylesheet or font that a page loads from a public
CDN makes the visitor's browser send its IP address and the page URL (Referer) to the CDN operator. Until now the scanner
left these hosts out as shared infrastructure. Now it reports them. Package registries (`registry.npmjs.org`, Maven, PyPI)
stay out, and so do links in comments and documentation.

- `cdn?: true` is a new optional field on components, in the scan result schema (`detectedComponentSchema`) and as
  `data.cdn` on the node of the diagram graph. It is set on a `third_party` component when every call site of the vendor
  loads a script, a stylesheet or a font from a public CDN. It is absent, never `false`, on every other component, so a
  consumer that does not know it sees no change. A vendor that is also called another way (an API call to the same
  operator) is a normal component without the field.
- The vendor is named by the CDN operator: `jsdelivr` (`cdn.jsdelivr.net`), `unpkg`, `cloudflare` (`cdnjs.cloudflare.com`,
  which Cloudflare operates), `esm_sh`, `jquery_cdn` (`code.jquery.com`), `bootstrapcdn`, `google_hosted_libraries`
  (`ajax.googleapis.com`) and `google_fonts` (`fonts.googleapis.com`, `fonts.gstatic.com`). The list of CDN hosts is the
  rule `external-hosts/public-cdn-host`.
- The data flow into such a component carries `dataCategories: ["pd:IPAddress"]`, and the component lists the same
  in `properties.data_categories_received`. The page URL has no concept in the personal data taxonomy, so only the IP address is
  listed. The categories are the setting `public_cdn_data_categories` of the `external-hosts` rule pack. They are added whatever
  the code at the call site shows, because the browser sends them with every load.
- A template of an email still names no vendor: the mail client of the recipient fetches the font, not the application.
- Scans of repositories that load a script, a stylesheet or a font from one of these hosts report one more third party.

## Round 4: public CDNs are third parties (`cdn`)

Additive; nothing is removed or renamed. Decided 2026-12-13: a script, stylesheet or font that a page loads from a public
CDN makes the visitor's browser send its IP address and the page URL (Referer) to the CDN operator. Until now the scanner
left these hosts out as shared infrastructure. Now it reports them. Package registries (`registry.npmjs.org`, Maven, PyPI)
stay out, and so do links in comments and documentation.

- `cdn?: true` is a new optional field on components, in the scan result schema (`detectedComponentSchema`) and as
  `data.cdn` on the node of the diagram graph. It is set on a `third_party` component when every call site of the vendor
  loads a script, a stylesheet or a font from a public CDN. It is absent, never `false`, on every other component, so a
  consumer that does not know it sees no change. A vendor that is also called another way (an API call to the same
  operator) is a normal component without the field.
- The vendor is named by the CDN operator: `jsdelivr` (`cdn.jsdelivr.net`), `unpkg`, `cloudflare` (`cdnjs.cloudflare.com`,
  which Cloudflare operates), `esm_sh`, `jquery_cdn` (`code.jquery.com`), `bootstrapcdn`, `google_hosted_libraries`
  (`ajax.googleapis.com`) and `google_fonts` (`fonts.googleapis.com`, `fonts.gstatic.com`). The list of CDN hosts is the
  rule `external-hosts/public-cdn-host`.
- The data flow into such a component carries `dataCategories: ["pd:IPAddress"]`, and the component lists the same
  in `properties.data_categories_received`. The page URL has no concept in the personal data taxonomy, so only the IP address is
  listed. The categories are the setting `public_cdn_data_categories` of the `external-hosts` rule pack. They are added whatever
  the code at the call site shows, because the browser sends them with every load.
- A template of an email still names no vendor: the mail client of the recipient fetches the font, not the application.
- Scans of repositories that load a script, a stylesheet or a font from one of these hosts report one more third party.

## Round 3: PHP manifests, markup templates, configuration hosts

No field is added or removed. Scans of some repositories report more third-party components.

- `composer.json` is read. A Packagist package that the third-party rules know becomes a declared-only component
  (`declaredOnly: true`, see below), or a normal component when code calls it too. Before, the PHP manifest
  reader existed but the scan did not call it.
- Markup templates (`.html`, `.erb`, `.liquid`, `.hbs`, `.ejs`, `.twig`, `.njk`, `.mustache`, `.jinja`, `.j2`) are
  read, and `.blade.php` and `.cshtml` files are read for the same thing. A script or frame tag, a stylesheet or
  preconnect link, a font-face rule and the URL strings of an inline snippet loader (an analytics tag) name the
  vendor whose host the page loads. Public script CDNs and the project's own hosts stay out. The files get the new
  `FileLanguage` value `template`.
- A host in a configuration file is named at the line of the code that reads the key (`config('a.b.endpoint')`,
  `config.get('a:b')`), and a URL constant of a Python or TypeScript file at the file that uses it
  (`settings.NAME`, an imported constant). A code host (github.com, gitlab.com) counts when the name or the path
  says it is an API base, not a link.
- A URL pattern with a path (`googleapis.com/youtube`) now names a service only for URLs under that path. Before,
  the path was dropped, so the longest such pattern named every URL on the host.

## Declared-only third parties: `declaredOnly`

Additive; nothing is removed or renamed. One behaviour changes: a manifest-only dependency no longer gets a flow.

- `declaredOnly?: true` is a new optional field on components. It is set on a `third_party` component whose
  only evidence is a dependency manifest (`package.json`, `requirements.txt`, `go.mod`, a Gemfile, a Maven or
  Gradle build file, a `.csproj`, ...): the project declares the package, and the scan found no code that calls
  it. The field is absent, never `false`, on every other component, so a consumer that does not know it sees
  no change. The manifest file and line are in `sourceLocations` and `detectedFrom` as before.
- A declared-only component has no data flow. Before, a flow `hub -> vendor` with `enrichmentNotes:
  "declared_dependency"` and confidence 0.65 joined the application to every such vendor, as if data moved.
  That flow is gone (the `declared_dependency` note no longer occurs), and the orphan-vendor hub flow skips these
  components too. In the diagram graph (`buildDiagramGraphFromScanResult`) the node of such a component has
  `data.declaredOnly: true` and the description "Declared, not called" (unless the component has a
  description), and no edge: the diagram shows an unconnected component.
- A vendor with both a manifest entry and a call site is a normal component without the field: the manifest
  evidence stays in `sourceLocations`, and its flows are unchanged. When copies of one vendor from several
  workspace sections merge, the merged node is declared only only if every copy was.
- The third-party evaluation scores these findings apart from "sends data": see
  `tests/benchmark/README.md`, "Third-party vendor labels".

## Rule provenance: `producedByRules` and `rules`

DATAP-1009. Additive; nothing is removed or renamed. A fact that a rule of `patterns/*.rules.yaml`
produced now names the rule, and the scan lists each rule once.

- `producedByRules?: string[]` is a new optional field on components, data flows, data action
  assignments (`properties.dataActions[]`), occurrences and data items. It holds rule ids, sorted and
  without duplicates. It is a list because facts that several rules found are merged into one fact:
  the field is the union of their rules. A fact that no rule produced (a parser, a manifest, a
  topology edge) has no field.
- `ScanResult.rules?: Array<{ id, reason, pack, packVersion }>` is new. It lists each rule that any
  `producedByRules` names, once, sorted by id. `packVersion` reads `v1`. Every id in a
  `producedByRules` resolves in `rules`. Occurrences and data items are not part of `ScanResult`, but
  their ids resolve in the same list.
- `ruleId` on data actions and `ruleId` and `statusRuleId` on STRIDE threats stay as they are.
  Threats and boundaries are built by the CLI from exported functions, not by the scan, so they have
  no `producedByRules` yet.
- A detector finding takes the id of the rule whose regex matched it. Every compiled regex of a rule
  remembers its rule id, and the detectors of the language packs (routes, db-clients, auth-libraries,
  serverless-handlers, external-apis, env-config, third-party-http-clients, actor-signals and
  detector-signals) copy it onto the finding. A finding built from an import, a call-name list, the
  syntax tree or a manifest names no rule. A flow takes the rules of the finding it came from, plus the
  rules that matched while its authentication, controls, data categories, interaction channel and
  description were read. Rules that only filter lines (comment lines, test paths, import lines) are
  never named.
- The field names match the ontology (`ScanFact.produced_by_rules`, `Rule`). The CLI copies the fields
  into `facts.json` and the knowledge base.

## STRIDE table version 5: file stores are data stores

DATAP-1001. The STRIDE table (`patterns/stride.rules.yaml`) is now version 5. `ruleId` and
`statusRuleId` read `stride/v5/...`. Statuses keyed on a v3 or v4 rule id do not carry over.
Version 5 holds the version 4 status rules below and this change.

A component with sub type `file_storage` (an S3 bucket, a Google Cloud Storage bucket,
Supabase Storage) is a data store, not a process. Its threats are T, R, I and D. It no
longer gets S and E. This matches the DFD3 shape the component is drawn with.

The sub types `file_storage`, `compute_service`, `queue` and `message_queue`, which the
Terraform and provider topology rules emit, are now declared in
`patterns/component-taxonomy.yaml`. The classifier phase removes a sub type that the taxonomy
does not declare, so a component with one of these sub types now keeps it.

## STRIDE statuses for processes and data stores

DATAP-977. The STRIDE table is version 4: `ruleId` and `statusRuleId` read `stride/v4/...`.
Statuses keyed on a v3 rule id do not carry over.

- A component has a new optional field, `controls`: lines of code evidence (`control`, `effect`,
  `filePath`, `line`) found by `patterns/stride-code-controls.rules.yaml`. It is set only on
  processes and data stores that have evidence. `strideThreatsForComponent` reads it for those
  two kinds, so process and data-store threats can now be `open` or `mitigated`.
- Open from code: SQL or `$where` text built from request input (process T, I, D; data store T, I),
  a raw request value as a document filter (data store T), request input run as code (process T,
  I, E), an object looked up by a request id with no owner key (process E), an administrator
  account with a literal password in seed data (process S).
- Mitigated from code: app-wide rate-limit middleware (process D), sign-in throttles and
  one-time-password checks (authentication process S).
- A data store takes a code match only when the scan has exactly one database.
- A timeout set where a shared client is built (`self.client = ...` in `__init__`,
  `this.client = axios.create({ timeout })` in a constructor) now counts for calls through
  that client in the same class. More data flows have `timeout` evidence, so more flows are
  `mitigated` for D.

## BREAKING: personal-data types are W3C DPV concepts

DATAP-947. Every personal-data type name changed. There is no migration path and no alias:
scans from before this change cannot be compared with scans after it.

Types are now concepts from the W3C Data Privacy Vocabulary (DPV 2.3), written as CURIEs:
DPV-PD terms with `pd:`, and our more specific types, which sit beneath a DPV concept, with
`dpx:`. The taxonomy, its IRIs and the extension rules are in [dpv-taxonomy.md](./dpv-taxonomy.md).

What changed in the output:

- `dataCategories` on data flows holds CURIEs (`["pd:EmailAddress", "pd:Password"]`).
  `email` and `email_address` both became `pd:EmailAddress`, so one flow no longer carries two
  spellings.
- Data item ids, occurrence ids, occurrence and data item `labels`, and group ids start with
  the type: `data_item:pd:EmailAddress`, `occurrence:pd:EmailAddress:src/a.ts:3`,
  `pd:EmailAddress:customer`. A data item's `labels` is its type; the rule-specific labels
  `user_email` and `user_password` are gone.
- `thirdPartyDataFlow.dataShared[].labels` for personal data hold CURIEs. The `category`
  buckets (`identifiers`, `profile_data`, `credentials`) are unchanged.
- Detector rule ids in `patterns/pii-signals.rules.yaml` are the CURIEs. Rules no longer have
  `labels`; they have `name_words`. `patterns/personal-data-concept-map.yaml` is replaced by
  `patterns/personal-data-taxonomy.yaml`.
- Flows sort their categories by CURIE, so `dpx:` types come before `pd:` types.

| Old | New |
| --- | --- |
| `first_name` | `dpx:FirstName` |
| `last_name` | `dpx:LastName` |
| `full_name` | `dpx:FullName` |
| `date_of_birth` | `pd:BirthDate` |
| `phone_number` | `pd:TelephoneNumber` |
| `address` | `pd:PhysicalAddress` |
| `ssn`, `social_security_number` | `dpx:SocialSecurityNumber` |
| `passport`, `passport_number` | `pd:Passport` |
| `national_id` | `dpx:NationalIdentityNumber` |
| `drivers_license`, `drivers_license_number` | `dpx:DriversLicenseNumber` |
| `tax_id`, `tax_identifier` | `dpx:TaxIdentificationNumber` |
| `account_number` | `pd:FinancialAccountNumber` |
| `username` | `pd:Username` |
| `email`, `email_address`, `user_email` | `pd:EmailAddress` |
| `password`, `user_password` | `pd:Password` |
| `access_token` | `dpx:AccessToken` |
| `session` | `dpx:SessionToken` |
| `payment_card` | `pd:PaymentCard` |

A tool that stores or matches these names must switch to the CURIEs, and must not split a
data item or group id at its first colon: the type itself contains one.

## Flow labels, interaction channels and structural flows

Pull requests 122, 124 and 123. Kanbus: KDATAP-ea0f50.

### Edge names

`engineering.name` on a graph edge was `Source → Target (api call)` for most flows. The
label in the parentheses now says what the flow is:

| Flow | Old label | New label (examples) |
| --- | --- | --- |
| Vendor SDK call | api call | `Vendor SDK`, `Vendor SDK · HTTPS` |
| HTTP client call | api call | `HTTPS request`, `HTTP request` |
| GraphQL call | api call | `GraphQL · HTTPS` |
| MCP call | api call | `MCP · stdio`, `MCP` |
| Database | database query | `SQL`, `Redis`, `MongoDB` |
| Structural edge | api call | `uses`, `exposes`, `depends on`, `provisions` |
| Auth middleware | api call | `authenticates via` |
| Person to asset | api call | `Web GUI`, `CLI`, `Direct API`, `Mobile app`, `Desktop app`, `interacts` |

A call with no protocol, client or transport evidence still reads `api call`. No detector
sets `protocol: "rest"` today, so `REST` labels appear only if a flow already carries that
protocol. A tool that matches on `(api call)` or parses the name must read the new fields
instead.

### New flow fields

Each field is optional on `DetectedDataFlow` and in the scan result schema.

- `relationship`: `invokes`, `queries`, `publishes`, `consumes`, `interacts`,
  `authenticates_via`, `exposes`, `uses_in_process`, `depends_on` or `provisions`.
- `protocol`: for example `rest`, `graphql`, `grpc`, `mcp`, `sql`, `redis`, `kafka`,
  `otlp`, `vendor_sdk` or `unknown`.
- `transport`: for example `https`, `http`, `websocket`, `stdio` or `in_process`.
- `client`: the HTTP library or the SDK package that makes the call, such as `fetch` or
  `@sendgrid/mail`. It is never the scanned project's own package name.
- `channel`: on person-to-asset flows, the way a person reaches the asset: `web_gui`,
  `mobile_app`, `desktop_app`, `cli`, `mcp` or `api_direct`.
- `channelEvidence`: the signals behind `channel`, each with `signal`, `filePath` and
  `line`.

`type` and flow ids do not change.

`engineering.protocol` is now set only from evidence. An endpoint or HTTP method alone no
longer sets it to `rest` (DATAP-937), and internal fetches are `unknown` unless the path
says GraphQL.

### AI agent actor

An MCP server is modelled as person → AI agent → MCP server. The AI agent is a new actor
component named `AI agent`, with `subType: "automated_service"` and
`properties.actorKind: "ai_agent"`. The agent → server flow has `channel: "mcp"` and
`protocol: "mcp"`.

### Default User actor dropped for library packages

The synthetic edge from the injected `User` actor into a library package with no
human-facing signal is removed. If that leaves the actor with no edges, the actor is
removed too. Evidence-backed actor edges stay.

CLI channels come only from runtime dependencies and real entry points: a `bin` entry,
`console_scripts` or `[project.scripts]` targets, `__main__.py` modules, and Go
`package main` or `cmd/` files. devDependencies and scripts such as a seed script do not
count.

### No threats on structural flows

`strideThreatsForFlow` returns `[]` for flows whose `relationship` is `uses_in_process`,
`exposes`, `depends_on` or `provisions`. These flows also no longer affect an external
entity's status.

### STRIDE rule ids

The STRIDE table is version 3. `ruleId` and `statusRuleId` read `stride/v3/...` instead
of `stride/v2/...`. Statuses keyed on a v2 rule id do not carry over.

### Evidence window

Authentication and control evidence now stops at the end of the enclosing function:
Python by indentation; JavaScript, TypeScript, Go, and Java or C# methods by braces. A
nested function or callback that closes before the call does not count as the enclosing
function. In other languages the window stops at the next detected function definition.
A flow no longer takes a timeout, TLS or credential from the next function, so some
statuses go from `mitigated` back to `unknown`.
