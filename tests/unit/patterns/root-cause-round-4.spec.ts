/**
 * Root-cause round 4 of the third-party evaluation: a host handed to a client class, a
 * generated SOAP client, the default settings of an installer, a bare host in a settings file, and markup templates in
 * `.vue` and `.svelte` files. The shapes are in patterns/external-hosts.rules.yaml; these tests pin the mechanisms in
 * src/patterns/detectors/external-hosts.ts, host-hops.ts and config-url-values.ts, each with the near misses that keep precision.
 */
import { createTemplateAnalyzer } from "../../../src/analyzers/template";
import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { runWithPythonModuleIndex } from "../../../src/patterns/detectors/source-module-index";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function hostFindings(source: FileInfo): Array<{ name: string; line: number; cdn: boolean }> {
  const findings =
    source.language === "template"
      ? createTemplateAnalyzer().detect(source)
      : matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true });
  return findings
    .filter((f) => f.properties?.hostSource !== undefined)
    .map((f) => ({ name: f.name, line: f.location.startLine, cdn: f.properties?.cdn === true }));
}

const names = (source: FileInfo): string[] => hostFindings(source).map((f) => f.name);

describe("a host handed to a client class", () => {
  const settings = file("app/settings.py", "python", ["CHECKER_HOST = 'https://api.checkr.com'"]);
  const client = file("app/checker_client.py", "python", [
    "import requests",
    "",
    "class CheckerClient:",
    "    def __init__(self, host, api_key):",
    "        self.host = host",
    "        self.api_key = api_key",
    "",
    "    def create_candidate(self, data):",
    "        r = requests.post(",
    "            self.host + '/v1/candidates',",
    "            json=data,",
    "        )",
    "        return r.json()",
  ]);
  const views = file("app/views.py", "python", ["def check():", "    client = CheckerClient(host=settings.CHECKER_HOST, api_key=key)"]);

  it("names the vendor at the request line in the class file, from the construction in another file", () => {
    runWithPythonModuleIndex([settings, client, views], () => {
      expect(hostFindings(client)).toEqual([{ name: "checkr", line: 10, cdn: false }]);
    });
  });

  it("reads the argument by position, and a literal URL", () => {
    const positional = file("app/jobs.py", "python", ["client = CheckerClient('https://api.checkr.com', key)"]);
    runWithPythonModuleIndex([client, positional], () => {
      expect(names(client)).toEqual(["checkr"]);
    });
  });

  it("near miss: no construction, two hosts for one class, a parameter that is not the host, a name that is not stored", () => {
    runWithPythonModuleIndex([client], () => expect(hostFindings(client)).toEqual([]));
    const other = file("app/other.py", "python", ["client = CheckerClient(host='https://api.other-vendor.io', api_key=key)"]);
    runWithPythonModuleIndex([settings, client, views, other], () => expect(hostFindings(client)).toEqual([]));
    const keyOnly = file("app/keys.py", "python", ["client = CheckerClient(host=lookup_host(), api_key='https://api.checkr.com')"]);
    runWithPythonModuleIndex([client, keyOnly], () => expect(hostFindings(client)).toEqual([]));
    const notStored = file("app/plain_client.py", "python", [
      "import requests",
      "class PlainClient:",
      "    def __init__(self, host):",
      "        self.endpoint = compute(host)",
      "    def go(self):",
      "        return requests.get(self.endpoint + '/x')",
    ]);
    const construct = file("app/use.py", "python", ["c = PlainClient(host='https://api.checkr.com')"]);
    runWithPythonModuleIndex([notStored, construct], () => expect(hostFindings(notStored)).toEqual([]));
  });

  it("follows this.baseUrl in a TypeScript class", () => {
    const api = file("src/api-client.ts", "typescript", [
      "export class ItemsClient {",
      "  constructor(baseUrl: string, token: string) {",
      "    this.baseUrl = baseUrl;",
      "  }",
      "  async items() {",
      "    return got(`${this.baseUrl}/items`);",
      "  }",
      "}",
    ]);
    const main = file("src/main.ts", "typescript", ["const client = new ItemsClient('https://api.example-vendor.io', token);"]);
    runWithPythonModuleIndex([api, main], () => expect(names(api)).toEqual(["example-vendor"]));
  });
});

describe("a generated SOAP client", () => {
  const reference = file("src/Libraries/Nop.Services/Connected Services/EuropaCheckVatService/Reference.cs", "csharp", [
    "    public partial class checkVatPortTypeClient : System.ServiceModel.ClientBase<EuropaCheckVatService.checkVatPortType>",
    "    {",
    "        private static System.ServiceModel.EndpointAddress GetEndpointAddress()",
    "        {",
    '            return new System.ServiceModel.EndpointAddress("http://ec.europa.eu/taxation_customs/vies/services/checkVatService");',
    "        }",
    "    }",
  ]);
  const service = file("src/Libraries/Nop.Services/Tax/CheckVatService.cs", "csharp", [
    "var s = new EuropaCheckVatService.checkVatPortTypeClient();",
    "var result = await s.checkVatAsync(new EuropaCheckVatService.checkVatRequest { vatNumber = vatNumber });",
  ]);

  it("names the vendor at the line that constructs the client", () => {
    runWithPythonModuleIndex([reference, service], () => {
      expect(hostFindings(service)).toEqual([{ name: "eu_vies", line: 1, cdn: false }]);
    });
  });

  it("near miss: a client class of another host in the same name, a plain class, a file that defines the client itself", () => {
    const plain = file("src/Plain.cs", "csharp", ["public class Plain : Base { }", 'var e = new EndpointAddress("http://ec.europa.eu/x");']);
    const useless = file("src/Use.cs", "csharp", ["var s = new Plain();"]);
    runWithPythonModuleIndex([plain, useless], () => expect(hostFindings(useless)).toEqual([]));
    runWithPythonModuleIndex([reference, service], () => expect(hostFindings(reference).filter((f) => f.name === "eu_vies").length).toBeLessThanOrEqual(1));
  });
});

describe("default settings of an installer, read by name in the file that sends the request", () => {
  const install = file("src/Libraries/Nop.Services/Installation/InstallRequiredData.cs", "csharp", [
    "var taxSettings = new TaxSettings",
    "{",
    '    HmrcApiUrl = "https://api.service.hmrc.gov.uk",',
    "};",
  ]);
  const check = file("src/Libraries/Nop.Services/Tax/CheckVatService.cs", "csharp", [
    "var client = _httpClientFactory.CreateClient();",
    "client.BaseAddress = new Uri(_taxSettings.HmrcApiUrl);",
    'var response = await client.PostAsync("/oauth/token", data);',
  ]);

  it("names the vendor at the use, and the installer itself reports nothing", () => {
    runWithPythonModuleIndex([install, check], () => {
      expect(names(check)).toHaveLength(1);
      expect(hostFindings(install)).toEqual([]);
    });
  });

  it("near miss: a test file with the same binding is not a source of defaults", () => {
    const test = file("src/Tests/TaxServiceTests.cs", "csharp", ['_taxSettings.HmrcApiUrl = "https://test-api.service.hmrc.gov.uk";']);
    runWithPythonModuleIndex([test, check], () => expect(hostFindings(check)).toEqual([]));
  });
});

describe("a bare host in a settings file", () => {
  const settings = file("config/site_settings.yml", "yaml" as FileInfo["language"], [
    "users:",
    "  gravatar_base_url:",
    "    default: www.gravatar.com",
    "    hidden: true",
    "  title:",
    "    default: example.org",
  ]);
  const avatar = file("app/models/user_avatar.rb", "ruby", ['    "https://#{SiteSetting.gravatar_base_url}/avatar/#{email_hash}.png?s=#{max}&d=404"']);

  it("names the vendor at the read inside the host position of a URL", () => {
    runWithPythonModuleIndex([settings, avatar], () => expect(names(avatar)).toEqual(["gravatar"]));
  });

  it("near miss: a setting read outside a URL host, a setting whose default is no host", () => {
    const outside = file("app/models/other.rb", "ruby", [
      "    SiteSetting.gravatar_base_url",
      '    "https://example.org/#{SiteSetting.title}"',
    ]);
    runWithPythonModuleIndex([settings, outside], () => expect(hostFindings(outside)).toEqual([]));
  });
});

describe("templates in .vue and .svelte files", () => {
  it("reads the script, frame and link tags of a single-file component", () => {
    const vue = file("src/components/VideoEmbed.vue", "template", [
      "<template>",
      '  <iframe src="https://player.vimeo.com/video/1"></iframe>',
      "</template>",
      "<script>export default { name: 'VideoEmbed' };</script>",
    ]);
    const svelte = file("src/routes/+layout.svelte", "template", ['<svelte:head><script defer src="https://plausible.io/js/script.js"></script></svelte:head>']);
    expect(names(vue)).toEqual(["vimeo"]);
    expect(names(svelte)).toEqual(["plausible"]);
  });

  it("near miss: a link, an image and a component of the project itself", () => {
    const vue = file("src/components/Card.vue", "template", [
      "<template>",
      '  <a href="https://vimeo.com/1">Watch</a>',
      '  <img src="https://images.example.net/a.png">',
      "</template>",
    ]);
    expect(hostFindings(vue)).toEqual([]);
  });
});

describe("the Meta pixel noscript image", () => {
  it("names facebook_pixel for the image in a noscript tag, not for another image or another path", () => {
    const layout = file("app/views/layouts/_pixel.html.erb", "template", [
      '<noscript><img height="1" width="1" src="https://www.facebook.com/tr?id=1&ev=PageView&noscript=1"></noscript>',
      '<img src="https://www.facebook.com/tr?id=1&ev=PageView&noscript=1">',
    ]);
    expect(hostFindings(layout)).toEqual([{ name: "facebook_pixel", line: 1, cdn: false }]);
    expect(hostFindings(file("app/views/layouts/_plain.html.erb", "template", ['<noscript><img src="/pixel.gif"></noscript>']))).toEqual([]);
  });
});

describe("the model catalog of an AI gateway", () => {
  const catalog = file("lib/ai/models.ts", "typescript", [
    'import { gateway } from "ai";',
    "export const chatModels = [",
    "  {",
    '    gatewayOrder: ["bedrock", "deepinfra"],',
    '    id: "deepseek/deepseek-v3.2",',
    '    name: "DeepSeek V3.2",',
    '    provider: "deepseek",',
    "  },",
    "  {",
    '    id: "openai/gpt-oss-20b",',
    '    provider: "openai",',
    "  },",
    "];",
  ]);

  it("names the providers of the model ids, the provider fields and the provider order", () => {
    const found = names(catalog);
    expect(found).toEqual(expect.arrayContaining(["aws", "deepinfra", "deepseek", "openai"]));
  });

  it("near miss: a file without a gateway, a word that is no provider, a sort order", () => {
    const plain = file("lib/ai/plain.ts", "typescript", ['export const m = { id: "deepseek/deepseek-v3.2", provider: "deepseek" };']);
    const other = file("lib/ai/other.ts", "typescript", ['import { gateway } from "ai";', 'export const a = { id: "next/font", provider: "acme-widgets", order: ["asc", "desc"] };']);
    expect(hostFindings(plain)).toEqual([]);
    expect(hostFindings(other)).toEqual([]);
  });
});

describe("a script registered with a URL, and a constant handed to a client", () => {
  it("names the host of a script that WordPress registers, not a relative one", () => {
    const loader = file("src/wp-includes/script-loader.php", "php", [
      "\t$scripts->add( 'site-icon', '/wp-admin/js/site-icon.js', array( 'jquery' ), false, 1 );",
      "\t$scripts->add( 'prototype', 'https://ajax.googleapis.com/ajax/libs/prototype/1.7.1.0/prototype.js', array(), '1.7.1' );",
    ]);
    expect(hostFindings(loader)).toEqual([{ name: "google_hosted_libraries", line: 2, cdn: true }]);
  });

  it("resolves a bare constant that is handed to the client constructor", () => {
    const settings = file("app/settings.py", "python", ["API_HOST = 'https://api.example-vendor.io'"]);
    const client = file("app/client.py", "python", [
      "import requests",
      "class VendorClient:",
      "    def __init__(self, host):",
      "        self.host = host",
      "    def go(self):",
      "        return requests.get(self.host + '/v1/items')",
    ]);
    const use = file("app/use.py", "python", ["c = VendorClient(API_HOST)"]);
    runWithPythonModuleIndex([settings, client, use], () => expect(names(client)).toEqual(["example-vendor"]));
  });
});
