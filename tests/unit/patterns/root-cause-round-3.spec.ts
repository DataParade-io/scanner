/**
 * Root-cause round 3 of the third-party evaluation: vendor hosts in markup templates, in configuration files, in
 * constants of Python and TypeScript, on code hosts that are API bases, and in OAuth sites. The shapes are in
 * patterns/external-hosts.rules.yaml; these tests pin the mechanisms in src/patterns/detectors/external-hosts.ts
 * and src/patterns/detectors/config-url-values.ts, each with the near misses that keep precision.
 */
import { createTemplateAnalyzer } from "../../../src/analyzers/template";
import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { runWithPythonModuleIndex } from "../../../src/patterns/detectors/source-module-index";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function hostFindings(source: FileInfo): Array<{ name: string; line: number }> {
  const findings =
    source.language === "template"
      ? createTemplateAnalyzer().detect(source)
      : matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true });
  return findings.filter((f) => f.properties?.hostSource !== undefined).map((f) => ({ name: f.name, line: f.location.startLine }));
}

const names = (source: FileInfo): string[] => hostFindings(source).map((f) => f.name);

describe("hosts that a markup template loads", () => {
  it("names the vendor of a script tag, a frame tag and a stylesheet link", () => {
    const layout = file("app/views/layouts/_portal_analytics.html.erb", "template", [
      '<script defer data-domain="<%= @portal.plausible_domain %>" src="https://plausible.io/js/script.js"></script>',
      '<script async src="https://www.googletagmanager.com/gtag/js?id=<%= @portal.ga4_measurement_id %>"></script>',
      '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-1"></iframe></noscript>',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      '<link href="https://fonts.googleapis.com/css?family=Roboto" rel="stylesheet">',
    ]);
    expect(hostFindings(layout)).toEqual([
      { name: "plausible", line: 1 },
      { name: "google_analytics", line: 2 },
      { name: "google_tag_manager", line: 3 },
      { name: "google_fonts", line: 4 },
      { name: "google_fonts", line: 5 },
    ]);
  });

  it("names the script that an inline snippet loader fetches, also when the URL is a string argument", () => {
    const layout = file("app/views/layouts/_analytics.html.erb", "template", [
      "<script>",
      "  (function(h,o,t,j,a,r){",
      "  r=o.createElement('script');r.async=1;",
      "  a.appendChild(r);",
      "  })(window,document,'https://static.hotjar.com/c/hotjar-','.js?sv=');",
      "</script>",
      "<script>",
      "  !function(f,b,e,v,n,t,s){t=b.createElement(e);t.src=v;s.parentNode.insertBefore(t,s)}(window, document,'script',",
      "    'https://connect.facebook.net/en_US/fbevents.js');",
      "</script>",
    ]);
    expect(hostFindings(layout)).toEqual([
      { name: "hotjar", line: 5 },
      { name: "facebook_pixel", line: 9 },
    ]);
  });

  it("reads Blade and Razor templates through the PHP and C# languages", () => {
    const blade = file("resources/views/layout.blade.php", "php", ['<script src="https://plausible.io/js/script.js"></script>']);
    const razor = file("Views/Checkout/_PickupPoints.cshtml", "csharp", ['<script src="https://maps.googleapis.com/maps/api/js?key=abc"></script>']);
    expect(names(blade)).toEqual(["plausible"]);
    expect(names(razor)).toEqual(["google_maps"]);
  });

  it("near miss: public script CDNs, relative paths, canonical links, images, comments and the page's own host", () => {
    const layout = file("app/views/layouts/application.html.erb", "template", [
      '<script src="https://cdn.jsdelivr.net/npm/vue@3"></script>',
      '<script src="https://unpkg.com/react@18"></script>',
      '<script src="/assets/app.js"></script>',
      '<link rel="canonical" href="https://example.org/page">',
      '<link rel="alternate" hreflang="de" href="https://de.example.org/page">',
      '<img src="https://images.example.net/logo.png">',
      '<!-- <script src="https://plausible.io/js/script.js"></script> -->',
      '<script src="https://{{ shop.domain }}/app.js"></script>',
      '<a href="https://plausible.io/docs">Docs</a>',
    ]);
    expect(hostFindings(layout)).toEqual([]);
  });

  it("near miss: an email template (the mail client loads its fonts) and a library on the Google script CDN", () => {
    const email = file("saleor/plugins/user_email/default_email_templates/account_delete.html", "template", ['<link href="https://fonts.googleapis.com/css?family=Ubuntu" rel="stylesheet" type="text/css">']);
    const page = file("src/Views/Layout.html", "template", ['<script src="https://ajax.googleapis.com/ajax/libs/jquery/3.7.1/jquery.min.js"></script>']);
    expect(hostFindings(email)).toEqual([]);
    expect(hostFindings(page)).toEqual([]);
  });

  it("near miss: an inline script that loads nothing, a data block, a file that is not a template", () => {
    const layout = file("app/views/layouts/_tags.html.erb", "template", [
      "<script>",
      "  gtag('config', 'G-1');",
      "  var docs = 'https://plausible.io/docs';",
      "</script>",
      '<script type="application/ld+json">{"url": "https://schema.example.org"}</script>',
    ]);
    const notTemplate = file("app/services/page.rb", "ruby", ['  "<script src=\\"https://plausible.io/js/script.js\\"></script>"']);
    expect(hostFindings(layout)).toEqual([]);
    expect(hostFindings(notTemplate)).toEqual([]);
  });

  it("near miss: a page that lists more hosts than the cap is a page of links", () => {
    const hosts = Array.from({ length: 14 }, (_, n) => `<script src="https://widget${n}.vendor${n}.io/embed.js"></script>`);
    expect(hostFindings(file("public/links.html", "template", hosts))).toEqual([]);
  });
});

describe("a configuration key whose value is a URL", () => {
  const config = file("config/koel.php", "php", [
    "<?php",
    "return [",
    "    'services' => [",
    "        'lastfm' => [",
    "            'key' => env('LASTFM_API_KEY'),",
    "            'endpoint' => 'https://ws.audioscrobbler.com/2.0',",
    "        ],",
    "        'listenbrainz' => [",
    "            'endpoint' => env('LISTENBRAINZ_API_ENDPOINT', 'https://api.listenbrainz.org'),",
    "        ],",
    "        'docs' => [",
    "            'endpoint' => 'https://docs.koel.dev',",
    "        ],",
    "    ],",
    "];",
  ]);
  const connector = file("app/Http/Integrations/Lastfm/LastfmConnector.php", "php", [
    "class LastfmConnector extends Connector",
    "{",
    "    public function resolveBaseUrl(): string",
    "    {",
    "        return config('koel.services.lastfm.endpoint');",
    "    }",
    "}",
  ]);

  it("names the vendor at the read of the key, with the host from the configuration file", () => {
    runWithPythonModuleIndex([config, connector], () => {
      expect(hostFindings(connector)).toEqual([{ name: "lastfm", line: 5 }]);
    });
  });

  it("reads a default of env() and a JSON file with a colon key", () => {
    const listenbrainz = file("app/Http/Integrations/ListenBrainz/Connector.php", "php", ["class C { function base() { return config('koel.services.listenbrainz.endpoint'); } }"]);
    const json = file("core/shared/config/defaults.json", "json", ['{ "updateCheck": { "url": "https://updates.vendor-example.io" } }']);
    const service = file("core/server/services/update-check.js", "javascript", ["const url = this.config.get('updateCheck:url');", "fetchIt(url);"]);
    runWithPythonModuleIndex([config, listenbrainz, json, service], () => {
      expect(names(listenbrainz)).toEqual(["listenbrainz"]);
      expect(names(service)).toEqual(["vendor-example"]);
    });
  });

  it("near miss: the configuration file itself, an unknown key, a documentation host, outside a scan", () => {
    const unknown = file("app/Http/Integrations/Other.php", "php", ["class O { function base() { return config('koel.services.other.endpoint'); } }"]);
    const docs = file("app/Http/Integrations/Docs.php", "php", ["class D { function base() { return config('koel.services.docs.endpoint'); } }"]);
    runWithPythonModuleIndex([config, unknown, docs], () => {
      expect(hostFindings(config)).toEqual([]);
      expect(hostFindings(unknown)).toEqual([]);
      expect(hostFindings(docs)).toEqual([]);
    });
    expect(hostFindings(connector)).toEqual([]);
  });
});

describe("constants of Python and TypeScript read in another file", () => {
  it("names the vendor at a settings constant that a request file reads, and at one that a client receives", () => {
    const settings = file("app/settings.py", "python", ["class Base:", '    MAILERLITE_API_SUBSCRIBERS_URL = "https://api.mailerlite.com/api/v2/subscribers"', "CHECKER_HOST = 'https://api.checkr.com'"]);
    const signals = file("app/signals.py", "python", ["import requests", "def go():", "    url = settings.MAILERLITE_API_SUBSCRIBERS_URL", "    requests.post(url, json={})"]);
    const views = file("app/views.py", "python", ["def check():", "    client = CheckerClient(host=settings.CHECKER_HOST)"]);
    runWithPythonModuleIndex([settings, signals, views], () => {
      expect(hostFindings(signals)).toEqual([{ name: "mailerlite", line: 3 }]);
      expect(hostFindings(views)).toEqual([{ name: "checkr", line: 2 }]);
      expect(hostFindings(settings)).toEqual([]);
    });
  });

  it("names the vendor at an imported TypeScript constant", () => {
    const constants = file("src/indexnow/constants.ts", "typescript", ["export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';"]);
    const service = file("src/indexnow/service.ts", "typescript", ["import { INDEXNOW_ENDPOINT } from './constants';", "const target = new URL(INDEXNOW_ENDPOINT);", "await got(target.toString());"]);
    runWithPythonModuleIndex([constants, service], () => {
      expect(names(service)).toEqual(["indexnow"]);
      expect(hostFindings(constants)).toEqual([]);
    });
  });

  it("near miss: a file that reads no settings constant and makes no request, a constant with two hosts", () => {
    const settings = file("app/settings.py", "python", ["CHECKER_HOST = 'https://api.checkr.com'"]);
    const other = file("app/other_settings.py", "python", ["CHECKER_HOST = 'https://api.other-vendor.io'"]);
    const plain = file("app/plain.py", "python", ["def go(checker_host):", "    return checker_host"]);
    const views = file("app/views.py", "python", ["client = CheckerClient(host=settings.CHECKER_HOST)"]);
    runWithPythonModuleIndex([settings, plain], () => expect(hostFindings(plain)).toEqual([]));
    runWithPythonModuleIndex([settings, other, views], () => expect(hostFindings(views)).toEqual([]));
  });
});

describe("a per-request base address", () => {
  const oauth = file("src/Zettle/Domain/Api/OAuth/OAuthApiRequest.cs", "csharp", ['public class OAuthApiRequest', '{', '    public override string BaseUrl => "https://oauth.zettle.com/";', '}']);
  const product = file("src/Zettle/Domain/Api/Product/CreateProductRequest.cs", "csharp", ['public class CreateProductRequest', '{', '    public string BaseUrl => "https://products.izettle.com/";', '}']);
  const client = file("src/Zettle/Services/ZettleHttpClient.cs", "csharp", ["public class ZettleHttpClient", "{", "    async Task Send(IApiRequest request) { var uri = request.BaseUrl; await _httpClient.SendAsync(message); }", "}"]);

  it("names the vendor of the hosts that the request classes bind, at the use in the client (one finding for one vendor)", () => {
    runWithPythonModuleIndex([oauth, product, client], () => {
      expect(names(client)).toEqual(["zettle"]);
    });
  });

  it("near miss: a name that is not a base address name and has two hosts", () => {
    const a = file("src/A.cs", "csharp", ['class A { public string TargetAddress => "https://api.vendor-a.io/"; }']);
    const b = file("src/B.cs", "csharp", ['class B { public string TargetAddress => "https://api.vendor-b.io/"; }']);
    const use = file("src/Use.cs", "csharp", ["class Use { async Task Go(A request) { await _httpClient.GetAsync(request.TargetAddress); } }"]);
    runWithPythonModuleIndex([a, b, use], () => expect(hostFindings(use)).toEqual([]));
  });
});

describe("an API base on a code host, and an OAuth site", () => {
  it("counts a code host that a name says is an API base, not a link to a repository", () => {
    const api = file("oauth/services/gitlab.py", "python", ["import requests", "class GitLabService:", '    base_api_url = "https://gitlab.com"', "    def get(self):", "        return self.session.get(self.base_api_url, timeout=3)"]);
    const link = file("oauth/services/links.py", "python", ["class Links:", '    repo_url = "https://gitlab.com/readthedocs/readthedocs.org"', "    def get(self):", "        return self.session.get(self.repo_url, timeout=3)"]);
    expect(names(api)).toEqual(["gitlab"]);
    expect(hostFindings(link)).toEqual([]);
  });

  it("names the vendor of the site of a Ruby OAuth2 client", () => {
    const concern = file("app/controllers/concerns/notion_concern.rb", "ruby", [
      "  def oauth_client",
      "    ::OAuth2::Client.new(app_id, app_secret, {",
      "      site: 'https://api.notion.com',",
      "      authorize_url: '/oauth/authorize'",
      "    })",
      "  end",
    ]);
    const shop = file("app/controllers/shopify_controller.rb", "ruby", ["  OAuth2::Client.new(id, secret, site: \"https://#{shop_domain}\")"]);
    const signIn = file("app/controllers/concerns/microsoft_concern.rb", "ruby", ["  ::OAuth2::Client.new(id, secret, { site: 'https://login.microsoftonline.com' })"]);
    expect(names(concern)).toEqual(["notion"]);
    expect(hostFindings(shop)).toEqual([]);
    // a sign-in host is not an API that the application sends data to
    expect(hostFindings(signIn)).toEqual([]);
  });

  it("counts a URL that is passed to a download job in the same file", () => {
    const job = file("app/jobs/avatar_from_gravatar_job.rb", "ruby", [
      "class AvatarFromGravatarJob",
      "  def perform(avatarable)",
      '    gravatar_url = "https://www.gravatar.com/avatar/#{hash}?d=404"',
      "    Avatar::AvatarFromUrlJob.perform_later(avatarable, gravatar_url)",
      "  end",
      "end",
    ]);
    expect(names(job)).toEqual(["gravatar"]);
  });
});
