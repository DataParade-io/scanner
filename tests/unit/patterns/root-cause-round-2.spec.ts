/**
 * Root-cause round 2 of the third-party evaluation: how a host literal reaches a request when the call
 * is not on the line of the literal. The hosts, names and shapes are in patterns/external-hosts.rules.yaml
 * and the third-party packs; these tests pin the mechanisms in src/patterns/detectors/external-hosts.ts,
 * each with the near misses that keep precision.
 */
import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { runWithPythonModuleIndex } from "../../../src/patterns/detectors/source-module-index";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function hostFindings(source: FileInfo): Array<{ name: string; line: number; source?: unknown }> {
  return matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true })
    .filter((f) => f.properties?.hostSource !== undefined)
    .map((f) => ({ name: f.name, line: f.location.startLine, source: f.properties?.hostSource }));
}

describe("a URL literal returned by a method named like an address", () => {
  it("binds the method name: Ruby, the literal on the line below def", () => {
    const channel = file("app/models/channel/telegram.rb", "ruby", [
      "class Telegram",
      "  def telegram_api_url",
      '    "https://api.telegram.org/bot#{bot_token}"',
      "  end",
      "  def send_message(text)",
      '    HTTParty.post("#{telegram_api_url}/sendMessage", body: { text: text })',
      "  end",
      "end",
    ]);
    expect(hostFindings(channel)).toEqual([{ name: "telegram", line: 3, source: "endpoint_binding" }]);
  });

  it("follows the method past a multi-line statement to the literal that ends it", () => {
    const agent = file("app/models/agents/transit_agent.rb", "ruby", [
      "class TransitAgent",
      "  def check_url",
      "    query = URI.encode_www_form([",
      '      ["command", "predictions"],',
      "    ])",
      '    "http://webservices.nextbus.com/service/publicXMLFeed?#{query}"',
      "  end",
      "  def check; Typhoeus::Request.new(check_url); end",
      "end",
    ]);
    expect(hostFindings(agent).map((f) => f.name)).toEqual(["nextbus"]);
  });

  it("reads a PHP method that returns the base address of a connector", () => {
    const connector = file("app/Http/Integrations/Wikipedia/WikipediaConnector.php", "php", [
      "class WikipediaConnector extends Connector",
      "{",
      "    public function resolveBaseUrl(): string",
      "    {",
      "        return 'https://en.wikipedia.org/api/rest_v1/';",
      "    }",
      "}",
    ]);
    // The framework makes the requests: a connector needs no request call of its own.
    expect(hostFindings(connector).map((f) => f.name)).toEqual(["wikimedia"]);
  });

  it("near miss: a method that is not named like an address", () => {
    const other = file("app/models/page.rb", "ruby", [
      "class Page",
      "  def title",
      '    "https://api.telegram.org/bot#{token}"',
      "  end",
      "  def go; HTTParty.get(title); end",
      "end",
    ]);
    expect(hostFindings(other)).toEqual([]);
  });

  it("near miss: another method sits between the address method and the literal", () => {
    const other = file("app/models/page.rb", "ruby", [
      "class Page",
      "  def base_url",
      "    ENV.fetch('BASE_URL')",
      "  end",
      "  def banner",
      '    "https://api.telegram.org/bot#{token}"',
      "  end",
      "  def go; HTTParty.get(base_url); end",
      "end",
    ]);
    expect(hostFindings(other)).toEqual([]);
  });

  it("near miss: a connector method that returns a computed address, a constants-only class", () => {
    const connector = file("app/Http/Integrations/X/XConnector.php", "php", [
      "class XConnector extends Connector",
      "{",
      "    public function resolveBaseUrl(): string",
      "    {",
      "        return config('services.x.url');",
      "    }",
      "}",
    ]);
    expect(hostFindings(connector)).toEqual([]);
    const constants = file("app/Support/Urls.php", "php", ["class Urls", "{", "    public function homeUrl(): string", "    {", "        return 'https://api.telegram.org/bot';", "    }", "}"]);
    expect(hostFindings(constants)).toEqual([]);
  });
});

describe("an oEmbed provider table", () => {
  const table = [
    "class WP_oEmbed {",
    "  public function __construct() {",
    "    $providers = array(",
    "      '#https?://(www\\.)?reddit\\.com/r/[^/]+/comments/.*#i' => array( 'https://www.reddit.com/oembed', true ),",
    "      '#https?://(.+\\.)?vimeo\\.com/.*#i' => array( 'https://vimeo.com/api/oembed.{format}', true ),",
    "      '#https?://pca\\.st/.+#i' => array( 'https://pca.st/oembed.json', true ),",
    "    );",
    "  }",
    "  public function fetch( $provider ) { return wp_safe_remote_get( $provider ); }",
    "}",
  ];

  it("names each provider whose endpoint the table lists", () => {
    const names = hostFindings(file("src/wp-includes/class-wp-oembed.php", "php", table)).map((f) => f.name);
    expect(names.sort()).toEqual(["pocket_casts", "reddit", "vimeo"]);
  });

  it("near miss: the same table in a file that makes no request, and a URL that only has oembed in a word", () => {
    const withoutRequests = file("src/provider-list.php", "php", table.slice(0, -3).concat(["  }", "}"]));
    expect(hostFindings(withoutRequests)).toEqual([]);
    const other = file("src/docs.php", "php", ["$x = array( 'https://example.org/docs/embedding' );", "wp_remote_get( $x );", "$l = 'https://api.acme-embeds.io/v1/embedded';"]);
    expect(hostFindings(other)).toEqual([]);
  });
});

describe("Go request calls that are not Get or Post", () => {
  it("counts http.PostForm as a request, so a URL constant it uses is reported", () => {
    const captcha = file("captcha/hcaptcha.go", "go", [
      'const HCaptchaVerifyUrl = "https://hcaptcha.com/siteverify"',
      "func verify() { resp, err := http.PostForm(HCaptchaVerifyUrl, reqData) }",
    ]);
    expect(hostFindings(captcha).map((f) => f.name)).toEqual(["hcaptcha"]);
  });

  it("near miss: the constant is never used", () => {
    const captcha = file("captcha/hcaptcha.go", "go", ['const HCaptchaVerifyUrl = "https://hcaptcha.com/siteverify"', "func verify() { resp, err := http.PostForm(other, reqData) }"]);
    expect(hostFindings(captcha)).toEqual([]);
  });
});

describe("a URL constant defined in another file of the repository", () => {
  const defaults = file("src/Plugins/Omnisend/OmnisendDefaults.cs", "csharp", ["public static class OmnisendDefaults", "{", '    public static string BaseApiUrl => "https://api.omnisend.com/v3";', "}"]);
  const client = file("src/Plugins/Omnisend/OmnisendHttpClient.cs", "csharp", [
    "public class OmnisendHttpClient",
    "{",
    "    public async Task Send() { await _httpClient.PostAsync(OmnisendDefaults.BaseApiUrl + \"/batches\", body); }",
    "}",
  ]);

  it("names the vendor at the use in a file that makes requests, not at the constants class", () => {
    runWithPythonModuleIndex([defaults, client], () => {
      expect(hostFindings(client)).toEqual([{ name: "omnisend", line: 3, source: "endpoint_binding" }]);
      expect(hostFindings(defaults)).toEqual([]);
    });
  });

  it("near miss: outside a scan there is no index", () => {
    expect(hostFindings(client)).toEqual([]);
  });

  it("near miss: a short name, a name with two hosts, a file that makes no request, another language", () => {
    const shortName = file("src/A.cs", "csharp", ["public static class A", "{", '    public static string Url => "https://api.omnisend.com/v3";', "}"]);
    const usesShort = file("src/B.cs", "csharp", ["class B { void Go() { _httpClient.GetAsync(A.Url); } }"]);
    const other = file("src/Plugins/Other/OtherDefaults.cs", "csharp", ["public static class OtherDefaults", "{", '    public static string BaseApiUrl => "https://api.other-vendor.io/v1";', "}"]);
    const noRequest = file("src/Plugins/Omnisend/OmnisendService.cs", "csharp", ["class OmnisendService { string Base => OmnisendDefaults.BaseApiUrl; }"]);
    const ruby = file("app/lib/client.rb", "ruby", ["class Client", "  def go; Net::HTTP.get(URI(OmnisendDefaults.BaseApiUrl)); end", "end"]);
    // an option key that other files read is not a constant
    const agent = file("app/models/agents/twilio_agent.rb", "ruby", ["class TwilioAgent", "  def default_options", "    { 'server_url' => 'http://somename.com:3000' }", "  end", "end"]);
    const reader = file("app/models/agents/other_agent.rb", "ruby", ["class OtherAgent", "  def go; HTTParty.get(interpolated['server_url']); end", "  def server_url; options['server_url']; end", "end"]);
    runWithPythonModuleIndex([defaults, shortName, usesShort, noRequest, ruby, agent, reader], () => {
      expect(hostFindings(reader)).toEqual([]);
      expect(hostFindings(usesShort)).toEqual([]);
      expect(hostFindings(noRequest)).toEqual([]);
      expect(hostFindings(ruby)).toEqual([]);
    });
    // two packages bind the name and the file is in neither: no definition is the one
    const outside = file("src/Shared/Sender.cs", "csharp", ["class Sender { async Task Go() { await _httpClient.PostAsync(OmnisendDefaults.BaseApiUrl, body); } }"]);
    runWithPythonModuleIndex([defaults, other, outside], () => {
      expect(hostFindings(outside)).toEqual([]);
    });
  });

  it("names the definition of the package of the file when another package binds the same name", () => {
    const other = file("src/Plugins/Other/OtherDefaults.cs", "csharp", ["public static class OtherDefaults", "{", '    public static string BaseApiUrl => "https://api.other-vendor.io/v1";', "}"]);
    runWithPythonModuleIndex([defaults, other, client], () => {
      expect(hostFindings(client)).toEqual([{ name: "omnisend", line: 3, source: "endpoint_binding" }]);
    });
  });
});
