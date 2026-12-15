/**
 * Pack kinds for infrastructure as code and the third-party service tables (DATAP-1007). Kept
 * apart from kinds.ts so the kind lists of different steps do not collide. kinds.ts spreads
 * `infrastructureKinds` into `ruleKinds`.
 */
import { z } from "zod";

import { PATTERN_IDS, type PatternId } from "../core/types/detection";

const patternId = z.enum(PATTERN_IDS as unknown as [PatternId, ...PatternId[]]);

/**
 * How the Terraform parser reads a file (patterns/terraform-syntax.rules.yaml). `role` says what
 * the regex finds. A `reference` template is written as `$1`; the parser fills it in.
 */
const terraformSyntax = {
  settings: z.strictObject({}),
  outcome: z.discriminatedUnion("role", [
    /** A line that may open a block; the block regexes are tried on it. */
    z.strictObject({ role: z.literal("block_probe") }),
    z.strictObject({
      role: z.literal("block"),
      block_kind: z.enum(["resource", "data", "module", "provider"]),
      resource_type_group: z.number().int().positive().optional(),
      block_name_group: z.number().int().positive(),
    }),
    z.strictObject({
      role: z.literal("reference"),
      template: z.string().min(1),
      skip_when_first_token_reserved: z.boolean().default(false),
    }),
    z.strictObject({ role: z.literal("reserved_reference_first_token") }),
    /** A resource type whose block folds into the resource its parent line names. */
    z.strictObject({ role: z.literal("satellite_child_type"), satellite: z.string().min(1) }),
    z.strictObject({
      role: z.literal("satellite_parent_line"),
      satellite: z.string().min(1),
      capture_group: z.number().int().positive(),
    }),
  ]),
};

/** What a Terraform resource type or provider name means (patterns/terraform-resource-types.rules.yaml). */
const terraformResourceType = {
  settings: z.strictObject({
    /** What a resource type means when no rule matches it. */
    fallback_hint: z.strictObject({ component_subtype: z.string().min(1), cloud_provider: z.string().min(1) }),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({
      role: z.literal("component_hint"),
      component_subtype: z.string().min(1),
      cloud_provider: z.string().min(1),
    }),
    z.strictObject({ role: z.literal("provider_service_name"), service_name: z.string().min(1) }),
    /** A helper provider (random, time, null, tls, terraform). Compared as written. */
    z.strictObject({ role: z.literal("omitted_utility") }),
    /** IAM and identity resources. The rule has flag i. */
    z.strictObject({ role: z.literal("omitted_identity") }),
  ]),
};

/** A CloudFormation or SAM resource type and the Terraform type it is read as (patterns/cloudformation-resource-types.rules.yaml). */
const cloudformationResourceType = {
  settings: z.strictObject({}),
  outcome: z.strictObject({ terraform_type: z.string().min(1) }),
};

const serviceName = z.string().min(1);

/**
 * A third-party service named by an import or by a URL host (patterns/third-party-services.rules.yaml).
 * An `import` rule matches the module or imported name of an import (`match.any` holds each package
 * fragment as a literal). A `url_host` rule matches a literal host fragment anywhere in a URL; `domains`
 * lists the same hosts as whole domains, for the callers that compare a host (a host equals a domain
 * or ends in `.domain`). A test keeps the two lists equal. An `import_symbol` rule matches the imported name together
 * with its module (`atlassian.Confluence` of `from atlassian import Confluence`), for a package that serves several
 * products and names the product only by the name it exports.
 */
const thirdPartyService = {
  settings: z.strictObject({
    /**
     * The confidence of an import finding that is weaker evidence: the import is in a test file, or the
     * package is a dev dependency in its manifest. The finding is kept, with this confidence; a value below the minimum confidence of a scan (0.5) keeps the finding out of the report.
     */
    lowered_confidence: z.strictObject({
      test_file: z.number().gt(0).lte(1),
      dev_dependency: z.number().gt(0).lte(1),
    }),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({
      role: z.literal("import"),
      service: serviceName,
      pattern_id: patternId,
      confidence: z.number().gt(0).lte(1),
    }),
    z.strictObject({
      role: z.literal("import_symbol"),
      service: serviceName,
      pattern_id: patternId,
      confidence: z.number().gt(0).lte(1),
    }),
    z.strictObject({
      role: z.literal("url_host"),
      service: serviceName,
      pattern_id: patternId,
      confidence: z.number().gt(0).lte(1),
      domains: z.array(z.string().min(1)).min(1),
    }),
  ]),
};

/**
 * Which service a URL, a model id or a Google API name means (patterns/third-party-routes.rules.yaml).
 * - `route_host`: a host that serves several products. `fallback_service` names the product when no
 *   path or hint rule of the host matches.
 * - `route_path` and `route_hint`: the URL path (no query) and the calling code's names. The rules of
 *   one `route` must all match, so a route with both tests is two rules.
 * - `path_route_path` and `path_route_hint`: the same for a URL whose host is only known at run time.
 *   Both tests are required.
 * - `llm_model_prefix`: the `provider/` part of a gateway model id (the text is lower case).
 * - `path_signature`: the start of a URL path (text) that only one vendor's API uses (`/api/public/otel/v1/traces` is Langfuse). It names
 *   the vendor when the host comes from a setting.
 * - `google_api`: the API name of `googleapiclient.discovery.build` (the text is lower case).
 */
const thirdPartyRoute = {
  settings: z.strictObject({}),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({ role: z.literal("route_host"), host: z.string().min(1), fallback_service: serviceName.optional() }),
    z.strictObject({
      role: z.enum(["route_path", "route_hint"]),
      host: z.string().min(1),
      route: z.string().min(1),
      service_name: serviceName,
      sub_type: z.string().min(1).optional(),
    }),
    z.strictObject({
      role: z.enum(["path_route_path", "path_route_hint"]),
      route: z.string().min(1),
      service_name: serviceName,
      sub_type: z.string().min(1).optional(),
    }),
    z.strictObject({ role: z.literal("llm_model_prefix"), service_name: serviceName }),
    z.strictObject({ role: z.literal("google_api"), service_name: serviceName }),
    z.strictObject({ role: z.literal("path_signature"), service_name: serviceName }),
  ]),
};

/** A shared hosting suffix (`*.run.app`): a host on it is someone's own service, never a vendor (patterns/platform-hosts.rules.yaml). */
const platformHost = {
  settings: z.strictObject({}),
  outcome: z.strictObject({ platform: z.string().min(1), name: z.string().min(1) }),
};

/**
 * What makes a host literal an outbound call to a vendor (patterns/external-hosts.rules.yaml).
 * - `request_call`: a line where a request call takes a literal URL. `url` holds the scheme and host, `path`
 *   the static start of the path (up to a placeholder). An `endpoint_binding` also gives the `name` it binds.
 * - `endpoint_binding`: a line that binds a literal URL to a name that says it is an endpoint (`BASE_URL`,
 *   `base_uri`, `apiUrl`). It counts only in a file that also has a `request_shape` line.
 * - `bare_literal`: a line that holds only a literal URL (or returns one). It binds the name of the method defined
 *   just above it, when an `endpoint_method` rule names that method, and then counts as an `endpoint_binding`.
 * - `dynamic_call_arg`: a function call whose first argument is a URL with a static vendor host and a path or query built at run
 *   time (`externalRequest(`https://api.opensea.io/api/v1/asset/${id}`)`). `name` holds the function. A function that
 *   `non_call_function` names (open, redirect, log ...) does not count.
 * - `dynamic_resource`: a URL with a static vendor host and a run-time path or query, in code about an avatar, favicon, logo or
 *   other picture. The picture service receives what the placeholder holds. A line that `link_line` matches is a link, not a load.
 * - `driver_config_path`: a path (text) of a file in which a framework configuration selects a driver (`config/storage.yml`,
 *   `config/broadcasting.php`). `context` names the kind of file; a `driver_selection` rule of the same context applies to it,
 *   and one with context `any` applies to every file of its language.
 * - `driver_selection`: a line that selects a vendor by the name of a driver, a provider or a package (`service: GCS`, `'driver' => 'pusher'`,
 *   `Socialite::driver('google')`, `provider :google_oauth2`, `@directus/storage-driver-gcs`). The choice may be made at run time by
 *   configuration; the code can route to the vendor, so it is reported at that line with the property `selection: config`.
 * - `placeholder_path`: a string that starts with a placeholder (the host comes from a setting) and continues with a path (`"#{endpoint}/api/public/otel/v1/traces"`).
 *   A `path_signature` rule of the routes pack may name the vendor whose API has that path.
 * - `own_service_host`, `own_service_path`: a host (text) or a request path (text) of a service that the maintainers of the project run
 *   for every installation (telemetry, update check, licence check, hub). A request to such a host or path on the project's own domain is
 *   reported with `ownService: true` instead of being left out as first-party: the operator who deploys the software is another party
 *   than its maintainers. `suffix` is added to the name of the project (`hub` gives `chatwoot_hub`). `literal_call: true` marks a rule for every host
 *   of the project's domain: it applies only to a literal URL that a request call takes or that a name binds for a client, because upstream source that
 *   hard-codes a request to its own domain calls a service of its maintainers (an operator's own host is never in upstream source).
 *   `provider_endpoint: true` marks a rule for the endpoint of an embed provider table (`oembed_endpoint`) on the project's domain: the table lists the services that
 *   receive the URL an author embedded, so a provider on the project's own domain is a service of the maintainers. `service_name` names that service by its own vendor key (`public-api.wordpress.com` is `videopress`), where the domain label would name the project. `tld_in_name: true` adds the top-level
 *   domain to the name (`wordpress.tv` is `wordpress_tv`), because the project's domain label alone names the project, not that service.
 * - `proxy_assignment`: a line that sets the proxy of the process (`os.environ["HTTPS_PROXY"] = vgs_outbound_route`). Every request that follows goes through the
 *   proxy, so the vendor named by a word of the name (a catalog vendor) receives the requests. `expr` is the name or property path.
 * - `site_metadata_url`: a line with a `url` property whose object is the metadata of a site (an og image, a theme colour, a creator or a
 *   site name stands near it). That URL is a link to the site, not a call; the line patterns of the HTTP client pack skip it.
 * - `vendor_named_file`: the path (text) of a source file of the application. A word of its name that is a catalog vendor (`email/azure_acs.go`)
 *   names the vendor that the file talks to when the file makes requests and its host is a setting of the operator.
 * - `embedded_script`: a script tag whose `src` is a literal URL inside a string of a settings default (`PageShareCode = "<script src=\"https://...\">"` of an installer). The application renders the
 *   default into its pages, so every installation that keeps it makes the visitor's browser load that host. `url` and `path` as in `request_call`.
 * - `optional_endpoint_guard`: a line that runs a branch only when an endpoint setting is set (`if captcha.endpoint != ""`). A provider class with such a guard
 *   works without the vendor by default (it checks in process), so the vendor is a choice of the operator, and a file named after it is not a vendor call.
 * - `qualified_reference`: a type that code names with its whole namespace and no `using` (`Google.Cloud.Translation.V2.TranslationClient.CreateFromApiKey(...)`).
 *   `name` is the namespace path. The catalog reads it as the import it stands for.
 * - `binding_alias`: a line that sets a variable from a setting with a literal URL as its default (`const analyticsUrl = env('X_URL', 'https://...')`).
 *   `name` is the variable. A binding counts as used when the variable is used again in the file, not the name of the setting.
 * - `non_call_function`: a function name (text) whose URL argument is shown, logged or followed, not requested.
 * - `link_line`: a line that sets the target of a link (`<a href=...>`, `link_to`, `href:`).
 * - `endpoint_method`: a method definition line (text) whose method is named like a URL, an endpoint or a base
 *   address. `name` holds the method name.
 * - `method_definition`: a line that defines any method. A lone URL literal binds the nearest method definition above it,
 *   and only when that is an `endpoint_method`.
 * - `oembed_endpoint`: a literal URL whose path is an oEmbed endpoint (a provider table of an embed handler).
 *   It counts only in a file that also has a `request_shape` line, and is not limited to a few hosts per file.
 * - `template_path`: a path (text) of a markup template (HTML, ERB, Liquid, Handlebars, Blade, Razor ...).
 * - `email_template_path`: a path (text) of an email template. A mail client loads its fonts and stylesheets, so it names no vendor.
 * - `template_resource`: a line of a template where a script or frame tag, a stylesheet or preconnect link, or a font-face
 *   rule loads a literal URL (`url` holds scheme and host, `path` the static path start).
 * - `inline_script_open`, `inline_script_close`: the lines that open and close an inline script block of a template.
 * - `snippet_loader_marker`: a line of an inline script that loads another script (createElement of a script, `.src =`,
 *   `insertBefore`). A block with such a line is a snippet loader.
 * - `snippet_loader_url`: a URL literal; inside a snippet loader block it is the script that the loader fetches.
 * - `config_value_file`: a path (text) of a file of application configuration (config arrays, defaults.json, YAML settings).
 * - `config_read`: a line that reads a configuration key (`config('a.b.c')`, `config.get('a:b')`). `key` holds the key.
 * - `config_url_value`: a value (text) of a configuration entry that holds a literal URL. `url` and `path` as in `request_call`.
 * - `settings_read`: a line that reads a settings constant of a framework (`settings.CHECKER_HOST`). `name` holds the constant.
 *   A URL constant read this way reaches a client without a request call in the same file.
 * - `settings_host_read`: a read of a setting in the host position of a URL (`"https://#{SiteSetting.gravatar_base_url}/avatar"`). `name`
 *   holds the setting. A settings file whose default for that name is a bare host (`config_host_value`) gives the host.
 * - `settings_default_path`: a path (text) of an installer or a seed whose bindings are default settings that other code reads by name.
 * - `class_definition`, `constructor_params`, `attribute_assignment`, `attribute_url_use`, `construction`: the parts of a client class
 *   whose constructor stores the host (`self.host = host`) that a request uses (`self.host + "/v1"`), and the code that constructs it
 *   (`Client(host=settings.X)`). The request line reports the host the constructions hand in.
 * - `soap_client_class`, `soap_endpoint`: a generated SOAP client class and the endpoint address it holds. A line that constructs
 *   the class (`construction`) in another file sends its requests to that address.
 * - `gateway_marker`, `gateway_model_word`: a file that uses an AI gateway (a `gateway` import, the gateway call, its host), and the words of
 *   its model catalog that name a provider (`id: "xai/grok-4"`, `provider: "xai"`, `gatewayOrder: ["bedrock"]`). `words` holds the
 *   provider word, or the items of a list. The `llm_model_prefix` rules of the routes pack say which words are providers.
 * - `client_config_name`: a binding name (text) that configures the base address of a client library (`base_uri`).
 * - `client_base_method`: a method name (text) that an HTTP client framework calls for the base address of a connector
 *   (`resolveBaseUrl`). A literal URL it returns counts without a request call in the same file.
 * - `mail_host`: a literal mail server host (`smtp.resend.com`). `host` holds it.
 * - `mail_host_literal`: a mail server host (`smtp.gmail.com`) that stands as a whole string anywhere in code (`return 'smtp.gmail.com' if google?`).
 *   It counts only when the vendor catalog names the host; a mail host that the catalog does not know is not named after its domain.
 * - `template_constant`: a script or frame tag of a view whose `src` is a constant of the repository (`src="@PayPalCommerceDefaults.ApplePayScriptUrl"`);
 *   `name` holds the dotted name. The URL constants of the languages in `settings.template_constant_languages` resolve it.
 * - `config_vendor_section`: a read of a key in a configuration section named after a vendor (`config.get('tinybird:tracker')`). `name` holds the
 *   section. It counts only for a vendor of the catalog that is not an everyday word.
 * - `request_shape`: a line that makes a request. It says the file calls out; it names no host.
 * - `request_argument`: a request call whose first argument is a name or a property path (`wp_remote_post( $url, $args )`,
 *   `httpClient.GetStreamAsync(settings.EcbLink)`, `requests.post(settings.SLACK_WEBHOOK, json=m)`). `expr` holds the argument. The name
 *   stands for the address in two ways: a literal URL that the same file binds to that name (`named_literal`) is the address that the call
 *   requests, and a word of the name that is a known vendor (`slackSettings.url`, `SLACK_WEBHOOK_URL`) names that vendor.
 * - `named_literal`: a line that binds a literal URL to any name (`EcbLink = "https://..."`, `$url = 'http://...'`). It counts only when the
 *   same file passes that name to a request call (`request_argument`).
 * - `url_literal`: any literal URL in a script or component file. It counts only when its host is a `public_cdn_host`: a script, stylesheet or
 *   font that a component loads (`<script src="https://cdn.jsdelivr.net/...">`, an object property that holds the URL of a script).
 * - `address_word` (text): a word that says a name holds an address (`url`, `endpoint`, `webhook`, `host`). A setting name names a vendor only with one.
 * - `ambiguous_vendor_word` (text): a word that is also a catalog vendor but too common as a word to name it from a setting name (`line`, `make`, `box`).
 * - `dynamic_host_call`: a request call whose URL has a placeholder as its whole host (`HTTParty.get("https://#{domain}/api/v2")`).
 *   When the same file names exactly one registered domain as the suffix of a host (`host_suffix`), that domain is the host.
 * - `host_suffix`: a host suffix literal (`.freshdesk.com` in a validation pattern or a string that builds the host); `host` holds the domain.
 * - `comment_line`, `non_call_line`: lines whose URLs are comments, documentation, licences or namespaces.
 * - `non_vendor_host`: a host (text) that names no vendor: schema, licence and documentation links, package registries.
 * - `public_cdn_host`: a host (text) of a public CDN that serves scripts, stylesheets and fonts to the visitor's browser
 *   (jsDelivr, cdnjs, unpkg, Google Hosted Libraries, Google Fonts). A finding on it is marked `cdn`.
 * - `code_host`: a code host or package registry (text). A literal on it is a link, unless `api_base_name` (the binding's name)
 *   or `api_path` (the path of the URL) says it addresses an API.
 * - `non_source_path`: a path (text) whose files are generated, vendored, documentation, examples or seed data.
 */
const externalHost = {
  settings: z.strictObject({
    /** A file whose bindings name more distinct hosts than this is a list of links, not integrations. */
    max_binding_hosts_per_file: z.number().int().positive(),
    /** A template that loads more distinct hosts than this is a page of links, not an integration. */
    max_template_hosts_per_file: z.number().int().positive(),
    /** Hosts that a base address name stands for when each request class of an API binds its own. */
    max_per_request_hosts: z.number().int().positive(),
    same_package_directories: z.number().int().positive(),
    /** Languages whose request files use URL constants that another file of the repository binds. */
    url_constant_languages: z.array(z.string().min(1)),
    /** The languages of the code behind a view (`.cshtml` is C#, `.erb` is Ruby): the constants of these languages resolve a `src` of a view. */
    template_constant_languages: z.array(z.string().min(1)),
    /** The data categories (taxonomy ids) that the visitor's browser sends to a public CDN with every load: the IP address and the page URL. */
    public_cdn_data_categories: z.array(z.string().min(1)),
    /** Text that a file holds when it can name AI providers: an AI gateway or an AI framework. Other files are not read for provider lists. */
    provider_list_hints: z.array(z.string().min(1)).min(1),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({ role: z.literal("request_call"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("endpoint_binding"), url: z.string().min(1), path: z.string(), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("bare_literal"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("dynamic_call_arg"), url: z.string().min(1), path: z.string(), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("dynamic_resource"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("non_call_function") }),
    z.strictObject({ role: z.literal("driver_config_path"), context: z.string().min(1) }),
    z.strictObject({ role: z.literal("driver_selection"), context: z.string().min(1), service_name: serviceName, sub_type: z.string().min(1).optional() }),
    z.strictObject({ role: z.literal("placeholder_path"), path: z.string().min(1) }),
    z.strictObject({ role: z.literal("own_service_host"), suffix: z.string().min(1).optional(), literal_call: z.literal(true).optional(), provider_endpoint: z.literal(true).optional(), tld_in_name: z.literal(true).optional(), service_name: serviceName.optional() }),
    z.strictObject({ role: z.literal("own_service_path") }),
    z.strictObject({ role: z.literal("binding_alias"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("link_line") }),
    z.strictObject({ role: z.literal("endpoint_method"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("method_definition") }),
    z.strictObject({ role: z.literal("oembed_endpoint"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("template_path") }),
    z.strictObject({ role: z.literal("email_template_path") }),
    z.strictObject({ role: z.literal("template_resource"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("inline_script_open") }),
    z.strictObject({ role: z.literal("inline_script_close") }),
    z.strictObject({ role: z.literal("snippet_loader_marker") }),
    z.strictObject({ role: z.literal("snippet_loader_url"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("config_value_file") }),
    z.strictObject({ role: z.literal("config_read"), key: z.string().min(1), property: z.string().min(1).optional() }),
    z.strictObject({ role: z.literal("config_url_value"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("settings_read"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("settings_host_read"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("config_host_value"), host: z.string().min(1) }),
    z.strictObject({ role: z.literal("settings_default_path") }),
    z.strictObject({ role: z.literal("class_definition"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("constructor_params"), params: z.string() }),
    z.strictObject({ role: z.literal("attribute_assignment"), attribute: z.string().min(1), param: z.string().min(1) }),
    z.strictObject({ role: z.literal("attribute_url_use"), attribute: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("construction"), name: z.string().min(1), args: z.string() }),
    z.strictObject({ role: z.literal("soap_client_class"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("soap_endpoint"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("gateway_marker") }),
    z.strictObject({ role: z.literal("gateway_model_word"), words: z.string().min(1) }),
    z.strictObject({ role: z.literal("client_config_name") }),
    z.strictObject({ role: z.literal("client_base_method") }),
    z.strictObject({ role: z.literal("mail_host"), host: z.string().min(1) }),
    z.strictObject({ role: z.literal("mail_host_literal"), host: z.string().min(1) }),
    z.strictObject({ role: z.literal("template_constant"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("config_vendor_section"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("request_shape") }),
    z.strictObject({ role: z.literal("site_metadata_url") }),
    z.strictObject({ role: z.literal("vendor_named_file") }),
    z.strictObject({ role: z.literal("embedded_script"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("optional_endpoint_guard") }),
    z.strictObject({ role: z.literal("qualified_reference"), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("request_argument"), expr: z.string().min(1) }),
    z.strictObject({ role: z.literal("proxy_assignment"), expr: z.string().min(1) }),
    z.strictObject({ role: z.literal("named_literal"), url: z.string().min(1), path: z.string(), name: z.string().min(1) }),
    z.strictObject({ role: z.literal("ambiguous_vendor_word") }),
    z.strictObject({ role: z.literal("address_word") }),
    z.strictObject({ role: z.literal("url_literal"), url: z.string().min(1), path: z.string() }),
    z.strictObject({ role: z.literal("dynamic_host_call") }),
    z.strictObject({ role: z.literal("host_suffix"), host: z.string().min(1) }),
    z.strictObject({ role: z.literal("comment_line") }),
    z.strictObject({ role: z.literal("non_call_line") }),
    z.strictObject({ role: z.literal("non_vendor_host") }),
    z.strictObject({ role: z.literal("public_cdn_host") }),
    z.strictObject({ role: z.literal("code_host") }),
    z.strictObject({ role: z.literal("api_base_name") }),
    z.strictObject({ role: z.literal("api_path") }),
    z.strictObject({ role: z.literal("non_source_path") }),
  ]),
};

export const infrastructureKinds = {
  terraform_syntax: terraformSyntax,
  terraform_resource_type: terraformResourceType,
  cloudformation_resource_type: cloudformationResourceType,
  third_party_service: thirdPartyService,
  third_party_route: thirdPartyRoute,
  platform_host: platformHost,
  external_host: externalHost,
} as const;
