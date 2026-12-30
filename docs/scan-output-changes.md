# Scan output changes

This page lists changes to the scan result that consumers can see. The newest change is
first. Read it before you upgrade the scanner in a tool that stores or compares scan
results.

## Components and data flows: the service layer of an application

- A part (section) of a repository with an API and service classes, for which the scanner finds no service and no application, gets one
  component of the kind `service` with the name `Services`. It cites the service classes that it stands for.
- The database, cache and queue calls in those files start at this component. Before, they started at the API.
- When there is an application but no service, those calls start at the application. Before, a file in a folder such as `server/` started
  at the API.
- A file with the name of a service (`orders/service.py`, `BillingService.java`) is a service also in a folder such as `server/` or `api/`.

## Components and data flows: job queues, and calls on a vendor client

- A job queue is a new component of the kind `message_queue` for Active Job, Sidekiq and Shoryuken in Ruby, Celery, Dramatiq, RQ, arq and
  Huey in Python, and Symfony Messenger and Laravel queues in PHP.
- Each call that puts a job, a task, a mail or a message on the queue (`deliver_later`, `perform_later`, `delay`, `enqueue_job`,
  `$bus->dispatch`) is a flow of the type `message_queue` into it.
- More calls on the client of a vendor are cited at the call: a client that is built on the line below its declaration or in a condition,
  a mail transport, a client typed with a type of the project (`SvixClient`), and a profile that an analytics client sets.
- A file that only imports a queue library no longer gives a flow into the queue. It can be the worker.

## Data flows: calls into data-access classes, Doctrine, JDBC, Rails and caches

- A call with a data verb (find, get, save, delete) on a receiver that is named as a repository, DAO or DAL is a database flow at the line of
  the call. The name says so, whatever library is behind the class.
- New database calls: Doctrine managers, query builders and connections in PHP, JDBC statements in Java and Kotlin, ActiveRecord finders and
  calls without a receiver in a Rails model, and SQLAlchemy statements that a repository runs through its base class.
- New cache calls: `Rails.cache`, the Laravel `Cache` facade, a receiver named as a cache or a key-value store, and Redis clients.
- A query that is written over several lines is one flow, at the line that starts it. Before, each line of the chain could be a flow.
- `config/database.yml.sample` and similar template names also declare the database of a Rails project.
- A file named only `service.py` or `repository.py` is the service layer. In a session or login folder it is the auth service.

## Components: an application with an admin also has its user

An application whose code names only a staff user, for example in an admin check, now also gets the default user (a customer, or an API
consumer for a backend). Before, the staff user took that place, and the project had no data flow from a customer.

## Data flows: personal data that a person sends in a request

- A handler that reads personal data from the body, the form or the query of a request is a data flow from the customer to the API, of the
  type `api_call`. `targetScopeReason` is `request-input`. One handler is one flow; `sourceLocations` lists each statement that reads.
- Read in JavaScript and TypeScript, Python, Ruby, PHP, Java, Kotlin, Go and C# (`patterns/request-input.rules.yaml`). The fields come from
  the statement, from the schema or type that it reads into, and from what the handler passes on.
- Input without personal data gives no flow. A project without a customer or without an API component gives no such flow.
- A Kafka, BullMQ, AMQP or GraphQL subscription client in JavaScript is also reported at the line that builds it.

## Data flows: injected clients, Laravel model queries and published messages

- A Prisma call on a class field (`this.prisma.user.update(...)`) is a database flow, also when the file does not import Prisma.
- A Laravel query that starts at a method of the project's own model is a database flow: a local scope (`Article::published()`) or a static
  finder (`Thread::feed()`). `patterns/eloquent-models.rules.yaml` reads the declarations.
- A message broker or publish/subscribe engine that the code uses through a client library (GraphQL subscriptions, BullMQ, Kafka, AMQP,
  Spring AMQP and Kafka) is a new component of the kind `message_queue`. Each publish call is a flow of the type `message_queue` into it.
- In a Laravel, Symfony, Rails, Django, Spring or Nest project, an API that holds only a few routes that no controller claims is no longer
  taken for the whole application. The project gets an application component, and the flows of jobs, commands and services start there.
- A Nest controller that is declared with an object (`@Controller({ path: 'auth', version: '1' })`) is its own API.
- `pd:UID` is also read from the names of a person's unique id (`userUid`, `owner_uuid`), and `pd:Name` from a display name in a call on a
  person's record.

## Data flows: a call into a database carries the data of its record

A flow into a database now also names the personal data that the call moves because of the record that it reads or writes. The rules are in
`patterns/stored-record.rules.yaml`. They read the call and the object that it saves, not the lines around it.

- `pd:UID` for the record of a person (`user.save()`, `User.find(id)`) and for a record that points to a person (`Project(owner=user)`).
- `pd:Name`, `pd:Location`, `pd:IPAddress`, `pd:Salary`, `pd:Professional`, `pd:Purchase`, and name and postal code fields with a prefix
  (`guardian_first_name`).
- A saved record carries what its constructor got (`children.new(child_params)`, then `child.save`).
- `record.update(params)` in Ruby is a database call, so Rails projects have more flows.

## Data flows: one flow for each call to an outside service

- Each call to a third party is its own data flow, at the line of the call, as data-access calls already are. Before, all calls from one
  component to one vendor were one flow with a list of locations. `targetScopeReason` of these flows is `third-party-call`. A diagram that
  draws one edge for each pair of components should group them.
- Calls on the client of a vendor's SDK are found: a variable or field built from the import, a client that another file exports, and a type
  of the project that wraps the SDK. A flow that cites only the import or the manifest stays only when no call from that component is found.
- A request that Python code sends through its own helper is one flow, at the request inside the helper. It carries the data of the lines
  that call the helper, which are listed in `callerLocations`. When the helper is in another file and does not name the service, the flow is
  at the line that calls it. A local helper that nothing calls gets no flow next to a request that runs.
- The source of such a flow is the component whose code makes the call, by the same rules as for a data-access call.
- A finding that names a vendor goes to the component of that name. An address that several vendors share (`www.googleapis.com`) decides only
  when no name does.
- A flow into a third party also carries the credentials that the code adds elsewhere in the file: in the headers or cookies of the client,
  or in a helper that the call uses. Client secrets (`dpx:ClientSecret`) and sent cookies (`dpx:SessionToken`) are read as well.
- A flow into a payment provider can carry `pd:Purchase` and `pd:Transaction` for the subscription, items, amount or payment that the code sends.

## Stored fields: `possible` and `not_personal` are set

`storedFields` now uses all four states. Until now a field the code could not settle was `unknown`, like a field with no sign at all.

- `possible`: the field may hold personal data and the code does not say (free text, open JSON, a referrer, the value of a settings table, a
  text `created_by`). `reasons` says why; `possibleTypes` names the types when the rule can, and is empty when any type is possible.
- `not_personal`: a rule ruled the field out (a flag about email notices, the name of a product).
- `storedFieldCoverage.possible` and `.notPersonal` count them, `unknown` falls by the same number, and the command-line summary prints the
  possible ones. **A possible field is never counted as found:** occurrences, data items, components and data flows do not change.

## Stored fields: the key of a person, and names with a word before the type in SQL files

More stored fields are `personal`, and their occurrences and data items follow. No type is new and no field stops being personal.

- `pd:UID` is now reported for four kinds of field, by rules of `patterns/stored-field-decisions.rules.yaml`:
  - the key of a table whose rows are people (`users.id`, `patients.id`), unless the table points at a user by another key (`key-of-a-person`);
  - a field that points at such a table, whatever its name (`performed_by = ForeignKey(User)`, `handler integer references users(id)`)
    (`reference-to-a-person`);
  - an id named for a role or for who acted (`creator_id`, `volunteer_id`, `invited_by_id`) (`key-of-a-role`);
  - `created_by`, `approved_by` and the like when the declaration is a number or a uuid (`actor-by-id-type`). A text `created_by` may be a
    user name or a system, so it is left open and not reported.
- A field that only a SQL file declares is now judged by the names the signal rules list and not only by their patterns:
  `contact_email`, `emergency_phone` and `owner_first_name` were found in every other schema style and missed there.

## Stored fields: a result for every field, and coverage

Two new keys next to `occurrences` and `dataItems` in the scan result (`OrchestratorScanResult`): `storedFields` and `storedFieldCoverage`.
Every other key is byte-identical to the scan before; the change is measured on the benchmark repositories
(`tests/benchmark/README.md`, "Stored-field results"). Full description: [stored-fields.md](./stored-fields.md).

- `storedFields` lists every column, property or key that a schema declares, of every type. Before, the catalog kept only text columns and
  used them to group name matches. Each field has `store`, `name`, `file`, `line`, `locations`, `source`, `declaredType`, `length`,
  `nullable`, `references`, `validators`, `docComment` and a `state`. A property the declaration does not settle is absent.
- `state` is `personal` or `unknown` today, the words of the evaluation of the scanner. `personal` means the detection matched a
  personal-data type on the field's declaration, and the field's own name is an occurrence of that type by the same name rule; `types`
  lists the types, `reasons` the rule ids and a short text, `decidedBy` is `scanner`, and `producedByRules` names the rules. `unknown`
  means the scanner has no result: it is not a statement that the field is not personal. `possible` (with `possibleTypes`) and
  `not_personal` are in the type for later steps and are never set now. A possible field is never counted as found.
- A field `id` is `stored_field:<store>.<name>@<file>`: the store is the model or table, never a variable, and the file always tells two
  models of one name apart. `source` is the schema style (`django-model`, `prisma-model`, `sql-ddl`), an open string. Doc comment text is
  not copied; `docComment` is a flag.
- `storedFieldCoverage` gives `stores`, `fields`, `personal`, `unknown`, `possible`, `notPersonal`, `storesWithNoPersonalField`, `read`
  (the styles and files that gave fields), `dataStoreComponents`, `note` and `notUnderstood`. It never gives a share of coverage: the
  total is not known, and `note` says that other ways of declaring data may not be listed. `notUnderstood` lists what was found and not
  read, and is never counted as covered: `table_without_fields` (a table is declared and no column of it could be read), `dynamic_schema`
  (a schema built in code or with a spread), `unread_schema_source` (a schema style the catalog does not read: Rails annotate comments,
  PHPDoc `@property` lines, Django migrations, Entity Framework contexts, Sequelize and TypeORM migration table objects, Diesel `table!`,
  Kotlin Exposed `Table` objects) and `store_without_schema` (a data store component of the scan, listed when the scan has no stored
  field at all).
- The catalog reads Rails annotate comments, PHPDoc `@property` lines and Eloquent attribute lists, Entity Framework entity classes and Django migration operations (`source` is `rails-annotate` or `phpdoc-property` for the comment styles).
- No detection changed: occurrences, data items, components, data flows and every other key are as before. The scan reads the same files a
  second time to build the list, so a scan takes somewhat longer (`tests/benchmark/README.md` has the measured times).
- Checked against the independent stored-field censuses of the development set: the stored-field report prints the share of labelled fields that the list has and the labelled fields it lacks (`benchmark:stored-fields`; `tests/benchmark/README.md`).
- Not covered: `.sql` schema files are listed but never classified, because the detection does not read them; validators that live in a Rails
  model or a Laravel request are not read; tables and fields of the types in `unread_schema_source` are listed there instead.

## Data items round 5: address parts

- A field that holds one part of a postal address now reports that part's concept, not `pd:PhysicalAddress` (owner decision 2
  of 2026-12-14, `tests/benchmark/README.md`, data-item conventions):
  - `pd:Street` (new rule `pii-signals/street`): `street`, `street_address_1`, `StreetAddress2`, `street_line_1`, `address_line_1`,
    `address1`;
  - `pd:PostalCode` (`pii-signals/postal-code`): `postal_code`, `zip_code`, `zipcode`, `postcode`, `ZipPostalCode`;
  - `pd:City` (`pii-signals/city`): `city`, `billing_city`;
  - `pd:Region` (`pii-signals/region`): `county`, `province`, `state_province`, `country_area`, `city_area`.
- `pd:PhysicalAddress` stays for a whole address: `billing_address`, `shipping_address`, `mailing_address`, `home_address`,
  `postal_address`, and a bare `address` field. Bare `state`, `region` and `zip` are not reported (application state, cloud
  regions, archives).
- `city_area` reports both `pd:Region` and `pd:City`: the `city` alias matches a part of the name.
- Terraform (HCL) comments (`#`, `//`, block comments) are now read as comments by the personal-data inventory, so a match in
  one no longer counts toward a data item unless the comment declares a field.
- A run of name prefixes joined by `/` or `|` (`street_/mailing_/postal_`) is blanked before matching (new rule
  `pii-text-blanking/name-prefix-list`): it describes a family of names, not a field.

## Data items round 4: user ids are user identifiers

## Data items round 4: distinct ids are user identifiers

- `distinct_id` and `distinctId` (any case or separator) are `pd:UID`: the id an analytics tool gives the person it tracks is a person's
  key (data-item conventions, decided by the lead on the owner's delegation, 2026-12-14; the owner can reverse it). They join the
  existing rule `pii-signals/user-id`, which already reports `user_id`, `member_id`, `customer_id` and `author_id`; no second `pd:UID`
  rule is added. Occurrences, data items and the `dataShared` labels of data flows carry `pd:UID` for these names.

## LINDDUN applicability per element (library API; the scan result does not change)

DATAP-575. A new export, `linddunPass({ components, dataFlows, boundaries? })`, works like the STRIDE functions: a
consumer (the CLI) calls it on Facts or scan output. `ScanResult` gains no field. The table is `patterns/linddun.rules.yaml`
(version 1, rule ids `linddun/v1/...`). The records follow the ontology 0.9.0 `LinddunThreat` (DataParade-io/ontology PR #10), pinned to release v0.9.0, tag commit `d7bbe33f8f4f6812eea35f66ddf89830ea39487a` (`ONTOLOGY_PIN` in `src/threats/linddun.ts`). The boundary kinds gain `region` for the ontology's region boundary (no rule places a component in one yet).

- It returns `{ elements, diagramThreats }`. An element (`elementId`, `elementKey`, `elementKind` `component` or
  `dataFlow`, `frameworkElementKind`, the DFD3 shape) is listed when it has personal data and a threat.
  `linddunCategories` lists only the categories code evidenced on it (`L`, `I`, `D`, `Dd`), in LINDDUN order.
- A threat has `framework: "linddun"`, `category` (ontology `LinddunCategory`: `L I Nr D Dd U Nc`), `status` (always
  `unknown`), `triageStatus` (always `proposed`), `source: "derived"` (a rule over properties already on the diagram),
  `ruleId`, `producedByRules`, and `propertyEvidence` (`propertyPath`, `propertyValue`: `dataFlow[<key>].dataCategories`,
  `component[<key>].type`, `boundary[<id>].kind`; at most six). `<key>` is the input's optional `stableKey` (the DATAP-1053
  stable key), or the element id when the input has none; `elementKey` is the key used.
- Evidenced categories: `L` (one join key reaches two or more data stores or third parties; names, email addresses,
  phone numbers, user and account ids, IP addresses and device ids are join keys), `I` (a direct identifier such as a name
  or email address on a flow, or an IP address or device id together with other personal data), `Dd` (personal data to a
  third party, or across any trust boundary, internal or cross-border, when `boundaries` is given; data at rest is not
  tagged) and `D` (partial: a device signal such as an IP address to a third party). `loadLinddunRules().partial` lists `D`.
- `U`, `Nc` and `Nr` are threats with `status: "unknown"` and an `interviewQuestion`, never in `linddunCategories`: `U` on
  actors and third parties at the ends of a flow with personal data, `Nr` on processes and data stores there, and `Nc` once
  for the whole diagram (`diagramThreats`, no element). Ontology 0.9.0 has no slot for the question yet.

## Data items round 3: reversed name compounds

- `name_first` and `name_last` (the reversed forms of `first_name` and `last_name`) are `dpx:FirstName` and `dpx:LastName`.

## Components round 8: YAML config templates are read

- A YAML file shipped as a template to copy, with a `.example`, `.sample` or `.dist` suffix (`config/database.yml.example`,
  `config/cdn.yml.sample`), now gets the language `yaml` and is ingested. Before, it had no language and no detector read it. The
  Rails `config/database.yml.example` now gives the project's database (the `database_yml` entry already named `.example` copies),
  and the YAML config detectors read these files like any other YAML file. Other files with these suffixes are unchanged.
- In these templates (language `yaml-template` for the text-blanking rules) three kinds of text are not personal data, so they give no
  occurrences: a line that holds only a `#` comment (commented-out samples, prose), a setting with an empty quoted value
  (`password: ""`), and, in every YAML file, a setting whose value starts with `your` (`password: your api password`). The rules
  are `pii-text-blanking/yaml-template-comment-line`, `yaml-template-empty-value` and `yaml-placeholder-value`. A setting that
  holds a value (`username: root`) is an occurrence, as datasource credentials are; plain YAML files keep their comments and
  empty values as before.

## Data items round 2: Rails secure passwords, renamed usernames, email address models

- A Rails `has_secure_password` line is a `pd:Password` occurrence and part of the data item: it declares the model's password
  attribute (stored as `password_digest`).
- `new_username` (the name a rename sets, `new_username` in a JSON tag or a form) is a `pd:Username` alias, next to the existing
  `new_email`, `new_phone` and `new_password`.
- In a file named for an email address (`email_address.rb`, `EmailAddress.php`), a bare `address` field is `pd:EmailAddress`, not
  `pd:PhysicalAddress`. New `source-paths` rule `email-address-model-path` (signal `email_address_model_path`).

## Data items round 1: fields declared in comments, network addresses

- A data item now also rolls up a comment match when the comment line declares the field it names: a `#  column  :type` line of the
  schema block the Rails annotate gem writes into a model, and a PHPDoc `@property` or `@type` tag (`@property string $user_email`).
  Only the declared name is matched; other words of the comment stay context. The occurrence keeps `location: "comment"`, and the
  data item lists it in `occurrenceIds`; its `producedByRules` gains the `declaration-comments` rule. Occurrence findings are unchanged.
- `pd:PhysicalAddress` no longer matches an `address` word that another word makes a network, mail or wallet address (`ip_address`,
  `wallet_address`, `bind_address`, `email_address`). The words are the `not_physical_address_word` list in `pii-name-heuristics`.
- Rule packs: new pack `declaration-comments` (signal `declared_field_comment`);
  `pii-name-heuristics/not-physical-address-word` added.

## Components round 9: knex.default(...) creates the Knex database

- `knex.default(config)`, the same call as `knex(config)` through the ES module interop of a CommonJS default export, is now a
  creation location of the Knex database component (rule `db-clients/typescript-knex-creation`).

## Components round 7: where a framework configures its stores (Django settings, ClickHouse)

- **Django settings**: a `DATABASES = {...}` assignment in a settings module is a location of the project's SQL database (it joins
  the database component of the Django models), and a `CACHES = {...}` assignment is an `asset:cache` (`databaseType: cache`),
  also inside an `if`/`else` of the settings module. New `db-clients` entries `django_settings_databases` and
  `django_settings_caches`.
- **ClickHouse (JavaScript and TypeScript)**: `createClient(...)` of `@clickhouse/client` is a ClickHouse database
  (`databaseType: clickhouse`), entry `clickhouse_js`.
- **Prisma schemas**: the `datasource` block of a `.prisma` file is a location of the project's database, with the engine from its
  `provider` (`postgresql` is `postgres`, `sqlserver` is `mssql`, ...), entry `prisma_datasource`. `.prisma` files were ingested but
  no detector read them. New `db_client` rule roles `datasource_block` and `datasource_provider`.
- A Python `db_client` creation rule now gates on the same per-line reading that gives its locations, so a rule anchored at the
  start of a line works.

## Components round 6: Laravel controllers by namespace, Drupal REST resources

- **Laravel**: a route line names its controller by short name (`StartupController::class`); the `use` import of the route file now
  gives the class, so two controllers with one short name in two namespaces are two APIs. The group key is the fully qualified class
  and the name carries the namespace under `Controllers` (`Client Servers Startup API`, `Admin Servers Startup API`). A controller
  that the route file does not import keeps its short-name group (`Order API`).
- **Drupal REST resources**: a class that extends `ResourceBase`, with its `#[RestResource(...)]` attribute, is one `asset:api`
  (`User Registration Resource API`) located at the attribute and the class line. New route entry `drupal_rest`, gated on the
  `Drupal\rest` imports. A controller action class without a captured name is now named by its file name rather than its path.

## Components round 4: datastores (Redis caches, Spring caches, C# global usings, .NET Aspire connections)

- **Redis is a cache** in every language: a component whose `databaseType` is `redis` (TypeScript `redis`, Python `redis`,
  Go `go-redis`, Java Jedis, Lettuce and Spring Data Redis, PHP Predis, C# StackExchange.Redis, C++) is now `asset:cache`, as the
  Ruby Redis clients already were. It used to be `asset:database`. A new `databaseType: cache` also maps to `asset:cache`.
- **Spring caches**: a class annotated `@EnableCaching` is an `asset:cache` (`Spring Cache`, `databaseType: cache`), located at
  the class with its annotation lines, and so is each JCache `createCache("name", ...)` call. JVM `db_client` entries may now
  have `creation` regex rules (`db-clients/jvm-jcache-create-cache-creation`).
- **C# global usings**: a `global using` still puts its namespace in scope for every file of the project, but its line is no
  longer a location inside each of those files. Components that listed `File.cs:11` for every file of a project (the line of
  `global using StackExchange.Redis;` in `GlobalUsings.cs`) now list `GlobalUsings.cs:11` and the real uses. A file whose only
  evidence was a global using gets no database or auth finding. Imports carry the new optional `declaredIn`.
- **.NET Aspire connections**: `builder.AddNpgsqlDbContext<T>("identitydb")`, `AddNpgsqlDataSource`, `AddSqlServerDbContext`,
  `AddMySqlDataSource`, `AddMongoDBClient`, `AddRedisClient` and the keyed forms register a named connection. The call line is a
  location of that store; the finding has `connectionName`, `instanceKey` and `instanceName`. When one project registers two or
  more connections of one engine, each is its own component (named by the connection); with one, the engine stays one store.
  New `db_client` setting `instance_by_call_argument` and signal `csharp_call_connection_name`.

## Components round 3: Go wrapper routers, DRF view classes, auth strategy classes

More `asset:api` and `asset:auth_service` components, and more locations on API components. No field is renamed. Ids keep the
same hash of section, type, sub type, first file and name.

- **Go routes through a wrapper type**: a Go file whose package (the `.go` files of its directory with the same package clause,
  tests left out) imports a router framework in another file has its routes read. A project that wraps chi in its own
  `type router struct{ chi chi.Router }` (in `router.go`) and registers routes on it in `api.go` now gets one API per resource, where
  it got none. Finding contexts carry the new optional `packageImports`; only the Go route detector reads them.
- **Go group lines**: the `r.Route("/users", ...)` block or `users := v1.Group("/users")` variable that names a resource is a location
  of that resource's API (finding `handlerType: "route_group"`). A nested block under the same resource (`/{id}`) adds no location.
  A route statement broken after a dot (`r.With(limit).` then `With(captcha).Post("/recover", h)`) starts on its first line. A block
  mounted at a constant of another package (`r.Route(scim.BasePath, ...)`) is that package's resource (`Scim API`), where each
  route inside used to be an API of its own.
- **Namespace segment**: `/admin/users` is the `Admin Users API`, as a Rails `namespace :admin` makes `Admin::UsersController`;
  `/admin` and `/admin/{id}` stay `Admin API`. This applies wherever a path names the resource (Go, ASP.NET minimal APIs,
  Flask and FastAPI prefixes).
- **Django REST framework view classes**: a Django route whose `as_view()` class extends a DRF view base (`APIView`, `generics.*`,
  viewsets; followed through the classes of the views module) is grouped by its first path segment, as one viewset would be, and
  the view class line is a location of the API (finding `handlerType: "drf_view_class"`, in the views file). A path that names no
  resource is the API of its view class. Routes to plain Django views (functions, `TemplateView`) stay one API per urls file. The
  `path(` call is read over several lines to find the view.
- **Auth strategy classes**: a class that extends or implements a framework's authentication extension point (Spring Security
  `UserDetailsService`, `AuthenticationProvider`; ASP.NET Core `AuthenticationHandler`; Duende IdentityServer `IProfileService`;
  Drupal `AuthenticationProviderInterface`, `UserAuthenticationInterface`; Symfony authenticators; Django auth backends;
  django-allauth adapters; DRF `BaseAuthentication`) is its own `asset:auth_service`, named by the class
  (`Domain User Details Service`), located at its declaration with the annotation lines above it, with
  `strategy: "framework_extension"` and `extensionPoint`. Java, Kotlin, C#, PHP and Python. Auth evidence inside such a class (a
  bearer header read, a password check) joins its auth service instead of making a second one at the same place.
- Rule packs: `routes` has `routes/go-chi-route-block-package-constant` (`route_kind: group_block_package`); `detector-signals` has
  `route_namespace_segment`, `py_django_as_view_class`, `py_class_declaration_name`, `py_class_declaration_bases`,
  `py_drf_api_view_base`, `php_class_declaration_name`, `php_class_declaration_bases` and `auth_extension_point_base`.
## Occurrences round 4: a name that holds either of two values names both

More username findings, and more occurrence and data-item findings in general, where a name joins two personal-data words with `or`:
`UsernameOrEmail`, `username_or_email`, `email_or_phone_number`. Before, such a name gave only the concept its alias named
(`usernameoremail` was an email alias), so the username was lost. Now each side of the `or` is read as a name of its own and gives its
concept too. The joiner word is rule `pii-name-heuristics/alternative-joiner-word`.

## Occurrences round 3: getters and compound names that end in a personal-data word

More occurrence and data-item findings where a name ends in a personal-data word: getters such as Java `getFirstName()`,
`getLastName()`, `getTelephone()` and `getUsername()`, Python `get_full_name()`, and compound names such as
`billing_first_name` or `customer_phone_number`. The line regexes missed them because `_` is a word character and a camel-case
getter has no word boundary before the concept. Rule pack `pii-signals` has new `aliases` (a name ending in `_<alias>` matches):
`first_name`, `last_name`, `full_name`, `birth_date`, `date_of_birth` and `phone_number`, and the getters
`get_telephone` and `get_username` (also without `_`). Names that only
start with the word (`first_name_label`) are unchanged, and phone names that end in another word (`phone_number_format`) are still
left out.

## Occurrences round 2: messages and sign-in actions are not personal data

Fewer occurrence and data-item findings, and fewer personal-data categories on flows, where the word only sits in text for a person or
names an action. Rule pack `pii-text-blanking` has three new rules, applied before a line is read for personal data:

- `pii-text-blanking/translated-message`: a string with a space passed to a translation call (`__()`, `_e()`, `esc_html__()`, `t()`,
  `gettext()`, `trans()`), such as WordPress `__( '<strong>Error:</strong> Unknown email address.' )` or Drupal `t('Initial email')`.
- `pii-text-blanking/sentence-message`: a string of three or more words that starts with a capitalised word (`'Could not send email
  verification mail'`, `"Email cannot be null"`), also without a final `.`, `!` or `?`. A string that interpolates a value (`{...}`,
  `${...}`, `#{...}`, `$name`) still counts.
- `pii-text-blanking/login-action`: `login` as the name of a function in its definition or a call (`async login(`, `function login(`,
  `def login`, `func login<A>`) is no username. `user.login`, `:login` and `def login=` still are.

## Occurrences round 1: a user id is `pd:UID`, not `pd:Username`

A `user_id`, `userId`, `user-id` or `userid` name now gives the personal-data type `pd:UID` (user identifier) instead of `pd:Username`
(owner decision of 2026-12-14). It shows in occurrence and data-item findings, in the data categories of flows and in
`thirdPartyDataFlow.dataShared`. `username`, `user_name`, `login` and `login_id` stay `pd:Username`. A line with both a username and a
user id name now gives both types. Rule pack `pii-signals` has the new rule `pii-signals/user-id`.

## Components round 2: one API per router for more frameworks, one auth service per model

The merged `API` component of a framework is replaced by one `asset:api` component per controller, router or resource, as round 1 did for
Rails, Magento, WordPress, Laravel and Spring. No field is added to the component, and ids keep the same hash of section, type, sub type,
first file and name. A consumer sees more `asset:api` components, one `api_call` flow from the application hub to each, and (Python) API
components that were never emitted before.

- **Express**: a route on a router (`router`, `usersRouter`) is one API per router file (`routes/users.js` is `Users API`). A route on
  `app` in the file that calls `express()` stays in the hub, so a small server keeps its `API` hub. The hub now exposes each router with an
  `api_call` flow; the lineage flows sit on the router that holds the line.
- **NestJS**: one API per `@Controller` class, named by the class (`Cats API`); the route decorators below it are its locations.
- **Next.js** (app and pages router): one API per first segment under `app/api` or `pages/api` (`Users API` for `users/route.ts` and
  `users/[id]/route.ts`). A route group in brackets and a version segment are skipped.
- **Django**: one API per urls file (the app), keyed by the directory so the urls file and the views of one app are one group. An
  `include()` only mounts and is no API. A `path()` whose route string is on the next line, or empty, is a route. A DRF
  `router.register(...)` is one API per viewset.
- **Flask and FastAPI**: one API per `Blueprint` or `APIRouter` (named by the prefix, then the tag or blueprint name, then the file). The
  decorator forms `@bp.get` and `@router.get` are read. Routes of a Python file were never made into components; a route that carries a
  group now is. A route on `app` is still not.
- **Go** (chi, gin, echo, fiber, gorilla/mux, net/http): one API per resource, the first path segment under the group prefixes (`r.Route`,
  `v1.Group`, `PathPrefix().Subrouter()`). A chi route after `r.With(mw)` is read, and a chi route path must start with `/` (so
  `query.Get("id")` is no route any more).
- **ASP.NET**: one API per controller class, also anchored at the class line (like Spring), and one per `MapGroup` of minimal APIs.
- New finding properties `instanceKey` and `instanceName` on a finding make a separate component of one kind per instance (the
  credentials of one model). Used for Rails `devise` and `has_secure_password`: one `asset:auth_service` per model, named `<Model> Auth`
  (`Customer Auth`), where one `devise` or `bcrypt` component stood for all.
- Database evidence moves toward the code that uses the store: a Django `Model` or `AbstractUser` class line is a location of the
  database, and an annotated JVM class (`@Entity`, `@Table`) starts at its first annotation line.
- Rule packs: `routes` has `route_kind` rules (`app_creation`, `controller_class_name`, `segment_group`, `router_declaration`,
  `router_decorator`, `group_block`, `group_declaration`, `include_mount`, `path_open`), `detector-signals` has the word lists
  `route_role_word`, `route_empty_file_stem`, `route_container_directory`, `route_application_receiver`, `route_prefix_segment` and
  `route_generic_verb`, `auth-libraries` has `per_class_instance` and `class_scope` rules, `db-clients` has a Django model class rule.

## Round 10: self-hostable services, the VideoPress key, OAuth mail pairs

Additive, and fewer findings. No field is added or renamed.

- A client of a self-hostable service is no longer reported as a third party: Elasticsearch, OpenSearch, Meilisearch, Typesense, Solr and the Elastic APM agents
  (pack `self-hostable-services`, owner decision 2026-12-14). The finding goes whether it is an import, a manifest entry (declared only) or a driver setting. It stays when any
  finding of the scan names a host of the hosted edition (Elastic Cloud, Bonsai, Meilisearch Cloud, Typesense Cloud). A literal URL on such a host is itself
  reported, in any file (`elasticsearch`, `meilisearch`, `typesense`; rules `third-party-services/*-hosted-url-host`). An operator-set `cloud_id` is not a hosted endpoint.
  New catalog entry: `typesense`.
- The oEmbed endpoint `public-api.wordpress.com` of an embed provider table is named `videopress`, not `wordpress`
  (rule `external-hosts/own-service-host-product-endpoint`).
- A file that logs in to a mail server with an OAuth token (`SaslMechanismOAuth2`, `XOAUTH2`, an `OAuth2` login type) and imports Google's auth library is reported
  as `gmail`, and one that imports MSAL as `microsoft_365`, at the import (pack `mail-oauth-pairs`). New catalog entry: `microsoft_365`.

## Round 9: provider endpoints on the project's domain, script tags in installer defaults, optional endpoints

Additive, and one finding fewer. No field is added or renamed.

- A provider table of an embed handler that lists a site of the project's own domain under a top-level domain other than com, org or net
  (`https://wordpress.tv/oembed/`) is reported as a service of the maintainers, named with the top-level domain (`wordpress_tv`), with
  `ownService: true` (rule `external-hosts/own-service-host-provider-tld`).
- A script tag with a literal `src` inside a setting default of an installer or a seed (`PageShareCode = "<script src=\"https://platform-api.sharethis.com/...\">"`)
  is a load of that host by the visitor's browser, so it is reported (rule `external-hosts/embedded-script-default`, `hostSource: "template_resource"`).
  Before, an installer file reported nothing.
- A source file named after a vendor is no longer reported when it runs its request only under an operator-set endpoint
  (`if captcha.endpoint != ""`, rule `external-hosts/optional-endpoint-guard`). The provider works without the vendor by default. Fewer
  findings: the `altcha` finding of a captcha provider that also checks in process.

## Round 8: symbol-level imports, namespace-qualified C# types, vendor-named files, and fewer links read as calls

Additive for the most part; nothing is renamed, and no field is added. A consumer sees more findings of the kinds it already knows,
and a few findings fewer (links that were read as calls).

- New rule role `import_symbol` in the `third-party-services` pack. It is tested against the name that an import binds, written with its
  module (`atlassian.Confluence` of `from atlassian import Confluence`). A service has one `import` rule and may have one
  `import_symbol` rule. New services `confluence` (`saas_service`); `jira` is also named by `from atlassian import Jira`. The import
  `dub-package` (the alias that a workspace gives to the `dub` package) names `dub`.
- A C# type written with its whole namespace and no `using` (`Google.Cloud.Translation.V2.TranslationClient.CreateFromApiKey(...)`) counts as
  an import of that namespace (new rule `external-hosts/qualified-reference`). The file that does this now gets the `google_translate`
  finding at that line, as a `using` would give.
- A source file named after a catalog vendor (`email/azure_acs.go`) that makes requests, and in which no other detector found a host or a
  vendor, is reported for that vendor with `hostSource: "file_name"` and confidence 0.6. The finding has no `url` and no `host`, like the
  findings of `setting_name`. Files in `controllers/` and `concerns/` directories are not read this way.
- A URL whose path has a segment `/images/` or `/img/` after an API version segment (`/client/v4/accounts/{0}/images/v1`) is a call, not
  the address of a picture. It used to be left out as a picture.
- Where two packages bind the same constant name to different hosts (`BaseApiUrl` of two plugins), the definition of the package of the
  file that uses it is taken when the two paths share at least `same_package_directories` (3) leading directories. This used to give no
  finding, or the host of the other package.
- A request call that takes a literal URL on the project's own domain, or a client whose base address (`BaseAddress`, `base_url`) is one,
  is reported with `ownService: true`, named after the project (`www.nopcommerce.com` of the store gives `nopcommerce`). Before, only hosts
  with a marker word (telemetry, hub, licence, update check) were. A default of a setting is not a call of this kind. New rule
  `external-hosts/own-service-host-literal` (`literal_call: true` on the `own_service_host` role).
- A view that builds the address of a script in a variable named `src` (`var src = $"https://maps.googleapis.com/maps/api/js..."`) is
  reported for that host as `template_resource`.
- A line that sets the proxy of the process from a name (`os.environ["HTTPS_PROXY"] = vgs_outbound_route`) is reported for the catalog vendor
  that a word of the name stands for (`hostSource: "setting_name"`). New service `vgs` (`saas_service`) with the hosts `verygoodproxy.com`
  and `verygoodsecurity.com`.
- Fewer findings: the `url` property of a site metadata object in TypeScript or JavaScript (an og image, a theme colour or a creator
  stands near it) is a link, not a call; the `altcha-lib` libraries (they work in the process of the application) no longer name `altcha`.

## Components round 1: one API component per controller or resource

Changes the shape of the result: a consumer that counts or names `asset` components of the sub type `api` sees many more of them,
each smaller. No field is added or removed. Ids stay deterministic (see below).

- The merged `asset:api` component ("API", "HTTP API") is split. Where the scanner can tell which controller, resource or service class a
  route belongs to, all routes of that group are one component. Its `sourceLocations` are the route lines (or the class line and the
  route registrations). Its name is the controller or class: `Issues API`, `Admin Site Settings API`, `Group Repository API`,
  `WP_REST_Users_Controller`.
- Rails (`config/routes.rb`): the route walker reads one statement at a time and keeps the `namespace`, `scope module:`, `controller`,
  `resources`, `member` and `collection` blocks around it. A route belongs to the controller named by `to: "c#a"`, `"path" => "c#a"`,
  `controller:`, `resources :name` or the block around it. A route in a namespace that names no controller belongs to the namespace.
  The forms that were skipped are read now: `root`, symbol routes (`post :export`), `get(...)` calls, empty paths (`get "" => ...`),
  routes that span lines, and `use_doorkeeper` (one component, `Doorkeeper API`). A redirect, a `proc`, a Rack app, a `mount` and a route that exists only under
  `Rails.env.test?` or `development?` make no component. A route that names no controller does not become a per-line component any more.
- Magento: `etc/webapi.xml` is read (it is not an ingested language, so it is read from the scan root like a manifest). One component per
  `<service class>`, at the `<route>` lines. A controller action class (`implements Http<Verb>ActionInterface`) is one component named
  after its path under `Controller/` (`Account Login API`); two classes with the same name in two directories are two components.
- WordPress: a class that extends `WP_REST_*Controller` is one component, at the class line and its `register_rest_route` calls.
- Laravel: a route line that names a controller class (`[OrderController::class, 'index']`, `'OrderController@index'`) belongs to that
  controller. Closure routes stay in the merged API.
- Spring, JAX-RS and Micronaut: one component per controller class, with the class declaration line and its handler methods as locations.
  The finding of the class has `handlerType: "controller_class"`.
- Not split yet: Express, NestJS, Django, Flask, FastAPI, Go, ASP.NET and the other route detectors. They still emit the merged API.
- `properties.apiGroup` (new, on the component) is the group key; `apiGroupName` is used while classifying and is not kept. A component with
  `apiGroup` is never the main application. The application is the hub: when only grouped API components exist in a section, the scanner
  adds the application component it adds for any section without one, and the hub exposes each API with an `api_call` flow
  (`relationship: "exposes"`). Components of the Rails route walker no longer carry `isSectionApiNode`.
- Ids: the id of a component stays the hash of section, type, sub type, first source file and normalized name. Two groups whose names are equal
  in the same file get the usual `#2` suffix, in a fixed order.
- The rule packs have new rules for these forms (`patterns/routes.rules.yaml`: `routes/ruby-rails-*`, `routes/xml-magento-webapi-*`,
  `routes/php-wordpress-rest-*`, `routes/php-laravel-route-controller`, `routes/php-magento-controller-path`). The outcome of a route rule
  has an optional `group_name`. The route rules with `route_kind` set to `verb`, `resources` and the like no longer emit a finding each by themselves; the walker
  reads them.
- Size, API components before and after: discourse 5 to 141 (23 to 160 components, 377 to 507 flows); redmine 74 (one with 59 locations)
  to 59; magento 36 to 63 (the webapi services and one per controller class); wordpress 1 to 47; spring-petclinic 2 to 6.

## Round 7: names a request takes in JavaScript, vendor sections of the configuration, lone mail hosts, and Ruby files with a heredoc

Additive; nothing is removed or renamed, and no field is added. A consumer sees more findings of the kinds it already knows, and one
Ruby fix that changes which files are read.

- Ruby files are read as Ruby. The comment stripper no longer treats `//` and a slash with a star as comment starts in Ruby (it has
  neither). A heredoc that says "the `text/*` parts" used to blank all code up to the next star and slash, so every Ruby detector
  (hosts, imports, requests) missed what stood in that stretch. Ruby files with such text now give more findings, and none fewer.
- A literal URL that a JavaScript or TypeScript file binds to a name (`const zipUrl = \`https://api.github.com/...\``) is reported as
  `hostSource: "endpoint_binding"` when the file passes that name to a request function. A file that imports a request function
  (`const request = require('@tryghost/request')`, `import { got } from ...`) counts as a file that makes requests.
- A read of a configuration key in a section named after a catalog vendor (`config.get('tinybird:tracker')`) is reported with
  `hostSource: "setting_name"` and confidence 0.6, like the vendor words of round 6. No request call is needed in the file.
- A mail server host that stands alone as a string (`return 'smtp.gmail.com' if ...`) is reported when the catalog names the host. A mail
  host that the catalog does not know is still not named after its domain.
- A script or frame tag of a view whose `src` is a constant of the repository (`src="@PayPalCommerceDefaults.ApplePayScriptUrl"` in a
  `.cshtml` view) is reported for the host that the constant holds, as `template_resource`. New rule setting
  `template_constant_languages` in the `external-hosts` pack.
- Four new service names, all `third_party` components: `tinybird` (`analytics`), `apple_pay` and `google_pay` (`payment_processor`), and
  the existing `gmail` now also names the hosts `smtp.gmail.com`, `imap.gmail.com` and `pop.gmail.com`. The `DestinationRouter` result
  has an optional `derived: true` for a name taken from the domain (internal; not in the scan result).

## Round 6: vendors named by a setting, a name that a request takes, and sign-in switches

Additive; nothing is removed or renamed, and no field is added. A consumer sees more findings of the kinds it already knows.

- `hostSource: "setting_name"` is a new value of the `hostSource` property of a finding. It marks a vendor that the scanner names by a
  word in the name of the setting that a request call takes (`requests.post(settings.SLACK_WEBHOOK_URL, ...)`,
  `this.request(slackSettings.url, ...)`). The finding has no `url` and no `host`, like the findings of `gateway_model` and
  `config_driver`. The confidence is 0.6.
- A literal URL bound to any name (`EcbLink = "https://..."`, `$url = 'http://...'`) is reported as `hostSource: "endpoint_binding"` when the
  same file passes that name to a request call. A URL after `||`, `??` or `or` as the default of an endpoint name is reported the same
  way. A request whose URL has a placeholder as its whole host, in a file that names exactly one fixed domain as a host suffix
  (`"#{name}.freshdesk.com"`), is reported as `request_call` for that domain.
- A property of a configuration object (`this.config.get('gravatar').url`) reads the entry `gravatar.url` of the configuration file.
- The switches for sign-in providers in a site settings file (`enable_github_logins:` in `config/site_settings.yml`) are reported at the
  line of the switch with `selection: "config"`, as the drivers of round 5 are.
- Two new service names: `discord_auth` and `linkedin_auth` (the OmniAuth and Passport strategies, next to `github_auth` and
  `twitter_auth`). Both are `third_party` components of the sub type `auth_provider`.
- More imports name a vendor: the provider packages of the AI SDK and of LangChain (`@ai-sdk/groq`, `@langchain/mistralai`,
  `langchain_cohere`, `@ai-sdk/amazon-bedrock` ...), `omniauth-facebook`, and the Ruby constant `ForecastIO` (Pirate Weather).
- Gateway provider names `fireworks` (Fireworks AI) and `togetherai` (Together AI) are read in a model catalog, and `gatewayOrder:` marks
  a file as a gateway catalog on its own.

## Round 5: services that the project's maintainers run (`ownService`), and vendors that configuration selects

Additive; nothing is removed or renamed.

- `ownService?: true` is a new optional field on components, in the scan result schema (`detectedComponentSchema`) and as
  `data.ownService` on the node of the diagram graph. It is set on a `third_party` component when every call site of the vendor goes
  to a service that the maintainers of the scanned project run for every installation (update check, telemetry, licence check, hub)
  on the project's own domain. The operator who deploys the software is another party than its maintainers, so for the operator the
  service is a third party. The scanner used to leave the project's own domains out as first-party. Now a request to the project's own
  domain whose host starts with `hub.`, `telemetry.`, `analytics.`, `licenses.`, `updates.` and similar, or whose path says telemetry,
  update check, version check or licence, is reported. The rules are `external-hosts/own-service-host-*` and
  `external-hosts/own-service-path`. The field is absent, never `false`, on every other component, so a consumer that does not know it
  sees no change. A vendor that is also reached another way is a normal component. The name is the domain label of the project, plus `_hub`
  for a hub (`chatwoot_hub`). The host of the operator's own deployment is still left out.
- A vendor that configuration selects: an Active Storage service (`service: GCS` in `config/storage.yml`), a Laravel broadcasting,
  filesystem or Scout driver, `Socialite::driver('google')`, an OmniAuth `google_oauth2` provider, and a table of storage driver
  packages (`@directus/storage-driver-gcs`) are reported at the line of the choice. The finding carries `selection: "config"` in the
  properties of the component (a run-time choice: the code can route to the vendor, a deployment may not). The set of providers that an
  application on `laravel/ai` offers (`Lab::OpenAI`, `Lab::Anthropic`) is reported the same way.
- More URLs name a vendor: a host that ends in a placeholder (`` `https://api.retellai.com${endpoint}` ``), a URL that a function takes as its
  first argument with a path built at run time, and a picture URL (avatar, favicon, logo, thumbnail) with a run-time part
  (`https://eu.ui-avatars.com/api/?name=${name}`). Links (`<a href>`, `link_to`), log lines, redirects and comments stay out. A string that
  starts with a placeholder and continues with a path that only one vendor's API uses (Langfuse `/api/public/otel/v1/traces`) names that vendor.
- `import("pkg")` with a package name counts as an import, like `require("pkg")`. A path, a URL and a variable do not.
- Python manifests: `requirements/*.txt` and `requirements/*.in` (any list file in a folder named `requirements`), `*-requirements.txt`,
  `requirements*.in`, and in `pyproject.toml` the optional extras, PEP 735 dependency groups and `[tool.uv] dev-dependencies` are read as
  declared dependencies. Constraint and lock files are not manifests. A vendor named only there is a declared-only component.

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

## Round 4: more hosts reach a request

No other field is added. Scans of some repositories report more third-party components, found by these mechanisms:

- A host handed to a client class: `CheckerClient(host=settings.CHECKER_HOST)` in one file and `self.host + "/v1/reports"` in the
  class file. The request line in the class reports the host that the constructions of the class hand in (Python, TypeScript,
  JavaScript, Ruby, PHP).
- A generated SOAP client (a WCF `ClientBase` with an `EndpointAddress`, a JAX-WS `Service` with a `wsdlLocation`): the code that
  constructs it reports the endpoint host. A SOAP client built from a WSDL address (`SoapClient`, `zeep.Client`, `Savon.client`) counts as a request.
- Default settings of an installer or a seed (`HmrcApiUrl = "https://api.service.hmrc.gov.uk"`) name the host for a relative path on a
  configured base address in the file that sends the request.
- A bare host that a settings file holds as the default of a setting (discourse `site_settings.yml`, `gravatar_base_url`) and that code
  reads inside the host position of a URL (`"https://#{SiteSetting.gravatar_base_url}/avatar"`).
- Markup templates inside `.vue` and `.svelte` files (the file language `template`), and the image in a `noscript` tag (the Meta pixel).
  A URL on `www.facebook.com` with the path `/tr` is `facebook_pixel`.
- The model catalog of an AI gateway (`id: "xai/grok-4"`, `provider: "xai"`, `gatewayOrder: ["bedrock"]` in a TypeScript or JavaScript
  file that imports or calls the gateway) names the providers that receive the prompts. New provider prefixes for gateway and LiteLLM
  model ids: `xai`, `deepseek`, `moonshotai`, `deepinfra`, `mistral`, `perplexity`, `cohere`.
- A script or style registered with a URL (`wp_enqueue_script`, the script registry of WordPress) names the host of the URL.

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
