/**
 * Root-cause round 6 of the third-party evaluation: a name that a request call takes (a literal URL bound to it, a vendor in it), a
 * setting read through an object, a default after `||`, a placeholder host with a fixed domain in the file, a base address handed to a
 * client class through `URI.join`, sign-in switches in a site settings file, and provider names outside a gateway import. The shapes
 * are in patterns/external-hosts.rules.yaml and patterns/third-party-routes.rules.yaml; these tests pin the mechanisms, each with the
 * near misses that keep precision.
 */
import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { detectConfigDrivers } from "../../../src/patterns/detectors/config-drivers";
import { runWithPythonModuleIndex } from "../../../src/patterns/detectors/source-module-index";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function hostFindings(source: FileInfo): Array<{ name: string; line: number; source: unknown }> {
  const findings =
    source.language === "yaml"
      ? detectConfigDrivers({ path: source.path, language: "yaml", content: source.content }, source)
      : matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true });
  return findings
    .filter((f) => f.properties?.hostSource !== undefined)
    .map((f) => ({ name: f.name, line: f.location.startLine, source: f.properties?.hostSource }));
}
const names = (source: FileInfo): string[] => hostFindings(source).map((f) => f.name);

describe("a literal URL bound to a name that a request call takes", () => {
  it("names the vendor of a link property that the file passes to the client, and of a bare url variable", () => {
    const ecb = file("src/Plugins/Ecb/EcbProvider.cs", "csharp", [
      "var stream = await httpClient.GetStreamAsync(_settings.FeedLink);",
      "var defaults = new EcbSettings",
      "{",
      '    FeedLink = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"',
      "};",
    ]);
    expect(hostFindings(ecb).map((f) => [f.name, f.line])).toContainEqual(["ecb", 4]);
    const update = file("src/wp-includes/update.php", "php", [
      "$url = 'http://api.acme-updates.io/core/check/1.7/?' . http_build_query( $query );",
      "$response = wp_remote_post( $url, $options );",
    ]);
    expect(hostFindings(update).map((f) => f.line)).toContain(1);
  });

  it("near miss: the name is not passed to a request call, a comment, a name used in a comparison", () => {
    expect(names(file("a/Settings.cs", "csharp", ['var s = new Settings { FeedLink = "https://www.acme-feeds.io/feed.xml" };', "Render(s.FeedLink);"]))).toEqual([]);
    expect(names(file("a/b.php", "php", ["// $url = 'http://api.acme-updates.io/core/check/';", "$response = wp_remote_post( $url, $options );"]))).toEqual([]);
    expect(names(file("a/c.php", "php", ["if ($url == 'http://api.acme-updates.io/') {", "  $response = wp_remote_post( $url, $options );", "}"]))).toEqual([]);
  });
});

describe("a vendor in the name of the setting that a request call takes", () => {
  it("names the vendor for a settings constant, and for a property of a settings object", () => {
    const python = file("readthedocs/subscriptions/event_handlers.py", "python", [
      "import requests",
      "from django.conf import settings",
      "response = requests.post(settings.SLACK_WEBHOOK_RTD_NOTIFICATIONS_CHANNEL, json=message, timeout=3)",
    ]);
    expect(hostFindings(python).map((f) => [f.name, f.line, f.source])).toEqual([["slack", 3, "setting_name"]]);
    const ts = file("core/slack-ping-service.ts", "typescript", ["const slackSettings = this.getSlackSettings();", "return this.request(slackSettings.url, { method: 'POST' });"]);
    expect(names(ts)).toEqual(["slack"]);
  });

  it("near miss: a read that is no request, a word that is an everyday word, a name of no vendor, a comment", () => {
    expect(names(file("a.py", "python", ["import requests", "value = cache.get(slack_key)"]))).toEqual([]);
    expect(names(file("a.py", "python", ["import requests", "requests.post(settings.LINE_ITEMS_URL, json=m)"]))).toEqual([]);
    expect(names(file("a.py", "python", ["import requests", "requests.post(settings.REPORT_ENDPOINT, json=m)"]))).toEqual([]);
    expect(names(file("a.py", "python", ["import requests", "# requests.post(settings.SLACK_WEBHOOK, json=m)"]))).toEqual([]);
    // A file that makes no request has no request call to read.
    expect(names(file("a.ts", "typescript", ["const slackSettings = load();", "log(slackSettings.url);"]))).toEqual([]);
  });
});

describe("a default after ||, ??, or", () => {
  it("names the vendor of the default of an endpoint name, in a file that makes requests", () => {
    const rb = file("lib/integrations/openai/key_validator.rb", "ruby", [
      "connection = Faraday.new do |f|",
      "end",
      "endpoint = InstallationConfig.find_by(name: 'CAPTAIN_OPEN_AI_ENDPOINT')&.value.presence || 'https://api.openai.com/'",
      '"#{endpoint.chomp(\'/\')}/v1"',
    ]);
    expect(hostFindings(rb).map((f) => [f.name, f.line])).toEqual([["openai", 3]]);
  });

  it("near miss: a name that is no endpoint, a default that nothing reads, a comparison", () => {
    expect(names(file("a.rb", "ruby", ["require 'faraday'", "Faraday.get(x)", "title = params[:title] || 'https://api.openai.com/'"]))).toEqual([]);
    expect(names(file("b.rb", "ruby", ["require 'faraday'", "Faraday.get(x)", "endpoint = Setting.get(:endpoint)&.value.presence"]))).toEqual([]);
    expect(names(file("c.rb", "ruby", ["require 'faraday'", "Faraday.get(x)", "if endpoint == other || mode == 'https://api.openai.com/'", "end"]))).toEqual([]);
  });
});

describe("a placeholder host with a fixed domain in the file", () => {
  const lines = [
    "class Client",
    "  DOMAIN_REGEX = /\\A[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.acme-desk\\.com\\z/i",
    "  def request(path)",
    "    HTTParty.get(",
    '      "https://#{@domain}/api/v2#{path}",',
    "      timeout: 30",
    "    )",
    "  end",
    "end",
  ];

  it("names the domain for a request whose host is a placeholder, also with the URL on the next line", () => {
    expect(hostFindings(file("app/client.rb", "ruby", lines)).map((f) => [f.name, f.line])).toEqual([["acme-desk", 5]]);
    expect(names(file("app/client2.rb", "ruby", ["HTTParty.get(", '  "https://#{@domain}/api/v2",', "  timeout: 3", ")", '"#{name}.acme-desk.com"']))).toEqual(["acme-desk"]);
  });

  it("near miss: no domain in the file, two domains, a link, a log line, a URL that is no request argument", () => {
    expect(names(file("a.rb", "ruby", lines.filter((line) => !line.includes("DOMAIN_REGEX"))))).toEqual([]);
    expect(names(file("b.rb", "ruby", [...lines, '  OTHER = /\\.other-desk\\.net\\z/']))).toEqual([]);
    expect(names(file("c.ts", "typescript", ["window.open(`https://${host}/page`);", "const d = `${x}.acme-desk.com`;"]))).toEqual([]);
  });
});

describe("a setting read through an object", () => {
  const defaults = file("core/shared/config/defaults.json", "json" as FileInfo["language"], ['{ "gravatar": { "url": "https://www.gravatar.com/avatar/{hash}?s={size}" }, "other": { "url": "https://www.example-b.test/x" } }']);

  it("names the host of the entry that a property of the configuration object reads", () => {
    const code = file("core/lib/gravatar.js", "javascript", ["    const gravatarUrl = this.config.get('gravatar').url;"]);
    runWithPythonModuleIndex([defaults, code], () => expect(hostFindings(code).map((f) => [f.name, f.line])).toEqual([["gravatar", 1]]));
  });

  it("near miss: the object itself, a property that holds no URL, a read of another object", () => {
    const object = file("core/lib/a.js", "javascript", ["    const g = this.config.get('gravatar');"]);
    const other = file("core/lib/b.js", "javascript", ["    const g = this.config.get('gravatar').size;"]);
    const settings = file("core/lib/c.js", "javascript", ["    const g = this.settings.get('gravatar').url;"]);
    runWithPythonModuleIndex([defaults, object, other, settings], () => {
      expect(hostFindings(object)).toEqual([]);
      expect(hostFindings(other)).toEqual([]);
      expect(hostFindings(settings)).toEqual([]);
    });
  });
});

describe("a base address handed to a client class and joined with URI.join", () => {
  const client = file("app/services/crm/base_client.rb", "ruby", [
    "class Crm::Leadsquared::Api::BaseClient",
    "  include HTTParty",
    "  def initialize(access_key, secret_key, endpoint_url)",
    "    @base_uri = endpoint_url",
    "  end",
    "  def get(path)",
    "    full_url = URI.join(@base_uri, path).to_s",
    "    self.class.get(full_url)",
    "  end",
    "end",
  ]);
  const setup = file("app/services/crm/setup_service.rb", "ruby", [
    "def initialize(hook)",
    "  @client = Crm::Leadsquared::Api::BaseClient.new(@access_key, @secret_key, 'https://api.leadsquared.com/v2/')",
    "end",
  ]);

  it("names the vendor at the join, from the construction with a literal URL in another file", () => {
    runWithPythonModuleIndex([client, setup], () => expect(hostFindings(client).map((f) => [f.name, f.line])).toEqual([["leadsquared", 7]]));
  });

  it("near miss: two hosts for the class, a join of a local variable, a construction without a URL", () => {
    const second = file("app/services/crm/other.rb", "ruby", ["x = Crm::Leadsquared::Api::BaseClient.new(a, b, 'https://api.acme-other.io/v2/')"]);
    runWithPythonModuleIndex([client, setup, second], () => expect(hostFindings(client)).toEqual([]));
    const local = file("app/services/crm/local.rb", "ruby", ["class Local", "  include HTTParty", "  def get(path)", "    full_url = URI.join(base, path).to_s", "    self.class.get(full_url)", "  end", "end"]);
    runWithPythonModuleIndex([local, setup], () => expect(hostFindings(local)).toEqual([]));
    const none = file("app/services/crm/none.rb", "ruby", ["x = Crm::Leadsquared::Api::BaseClient.new(a, b, url)"]);
    runWithPythonModuleIndex([client, none], () => expect(hostFindings(client)).toEqual([]));
  });
});

describe("sign-in switches in a site settings file", () => {
  it("names the providers that the application offers", () => {
    const settings = file("config/site_settings.yml", "yaml", [
      "login:",
      "  enable_google_oauth2_logins:",
      "    default: false",
      "  enable_github_logins:",
      "    default: false",
      "  enable_twitter_logins:",
      "  enable_facebook_logins:",
      "  enable_discord_logins:",
      "  enable_linkedin_oidc_logins:",
      "  google_oauth2_client_secret:",
    ]);
    expect(names(settings).sort()).toEqual(["discord_auth", "facebook_login", "github_auth", "google_auth", "linkedin_auth", "twitter_auth"]);
  });

  it("near miss: the same keys in another settings file, a secret of a provider", () => {
    expect(names(file("config/database.yml", "yaml", ["  enable_github_logins:"]))).toEqual([]);
    expect(names(file("config/site_settings.yml", "yaml", ["  github_client_secret:", "  enable_github_something:"]))).toEqual([]);
  });
});

describe("provider names of a model catalog outside the file that imports the gateway", () => {
  it("reads a provider order in a catalog that names the gateway only by its order key", () => {
    const catalog = file("lib/ai/models.ts", "typescript", ["export const titleModel = {", '  gatewayOrder: ["fireworks", "bedrock"],', '  id: "moonshotai/kimi-k2.5",', "};"]);
    expect(names(catalog).sort()).toEqual(["aws", "fireworks_ai", "moonshotai"]);
  });

  it("near miss: a provider order that is no gateway order, an unknown provider", () => {
    expect(names(file("lib/ai/other.ts", "typescript", ['export const t = { providerOrder: ["fireworks"], id: "a" };']))).toEqual([]);
    expect(names(file("lib/ai/more.ts", "typescript", ['export const t = { gatewayOrder: ["acme-unknown"] };']))).toEqual([]);
  });
});

describe("a public CDN literal in a script or component file", () => {
  it("names the CDN for a JSX src and for an object property that holds a script URL", () => {
    const jsx = file("app/layout.tsx", "typescript", ["<script", '  src="https://cdn.jsdelivr.net/pyodide/v0.23.4/full/pyodide.js"', "/>"]);
    expect(hostFindings(jsx).map((f) => [f.name, f.line])).toEqual([["jsdelivr", 2]]);
    const prop = file("artifacts/client.tsx", "typescript", ['const p = await load({ indexURL: "https://cdn.jsdelivr.net/pyodide/v0.23.4/full/" });']);
    expect(names(prop)).toEqual(["jsdelivr"]);
  });

  it("near miss: a comment, a link to a page, a URL that is no CDN, a host that is built", () => {
    expect(names(file("a.tsx", "typescript", ["// https://cdn.jsdelivr.net/npm/x"]))).toEqual([]);
    expect(names(file("b.tsx", "typescript", ['<a href="https://cdn.jsdelivr.net/npm/x">x</a>']))).toEqual([]);
    expect(names(file("c.tsx", "typescript", ['const u = "https://api.acme-widgets.io/x.js";']))).toEqual([]);
    expect(names(file("d.tsx", "typescript", ["const u = `https://${cdn}/x.js`;"]))).toEqual([]);
  });
});

describe("a vendor word in a name that is no address", () => {
  it("near miss: a cache key with a vendor word in it", () => {
    expect(names(file("a/Factory.cs", "csharp", ["var model = await _cache.GetAsync(productImageSquarePictureCacheKey, async () => 1);", "var c = new HttpClient();"]))).toEqual([]);
  });
});
