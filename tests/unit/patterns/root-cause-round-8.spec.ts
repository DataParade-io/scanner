/**
 * Root-cause round 8 of the third-party evaluation. Each mechanism has its shapes in the rule packs; these tests pin it, with near misses.
 */
import fs from "fs";
import os from "os";
import path from "path";
import type { FileInfo } from "../../../src/core/types/file";
import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { createTemplateAnalyzer } from "../../../src/analyzers/template";
import { matchPatterns } from "../../../src/patterns/engine";
import { parseCSharpCompilationUnit } from "../../../src/analyzers/csharp/parser";
import { detectCSharpPatternsFromModel } from "../../../src/analyzers/csharp/patterns";
import { runWithPythonModuleIndex } from "../../../src/patterns/detectors/source-module-index";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function findings(source: FileInfo): Array<{ name: string; line: number }> {
  const all = source.language === "template" ? createTemplateAnalyzer().detect(source) : matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true });
  return all
    .filter((f) => f.pattern === "external_api_call")
    .map((f) => ({ name: f.name.toLowerCase(), line: f.location.startLine }));
}
const names = (source: FileInfo): string[] => findings(source).map((f) => f.name);

function importedAs(source: FileInfo, imports: Array<{ module: string; names: string[]; startLine: number }>): string[] {
  return matchPatterns({ language: source.language, file: source, imports, includeThirdPartyHttpLinePatterns: true })
    .filter((f) => f.pattern === "external_api_call")
    .map((f) => f.name.toLowerCase());
}

describe("an import that names the product by the name it exports", () => {
  it("names confluence and jira from the class of the atlassian package", () => {
    const plugin = file("plugin.py", "python", ["from atlassian import Confluence", "from atlassian import Jira"]);
    expect(importedAs(plugin, [{ module: "atlassian", names: ["Confluence"], startLine: 1 }])).toEqual(["confluence"]);
    expect(importedAs(plugin, [{ module: "atlassian", names: ["Jira"], startLine: 2 }])).toEqual(["jira"]);
  });

  it("near miss: another class of the package, a module of the same name, a local module", () => {
    const plugin = file("plugin.py", "python", ["from atlassian import Bitbucket"]);
    expect(importedAs(plugin, [{ module: "atlassian", names: ["Bitbucket"], startLine: 1 }])).toEqual([]);
    expect(importedAs(plugin, [{ module: "atlassian", names: [], startLine: 1 }])).toEqual([]);
    expect(importedAs(plugin, [{ module: ".atlassian", names: ["Confluence"], startLine: 1 }])).toEqual([]);
  });

  it("names dub from the alias dub-package", () => {
    const lib = file("lib/dub.ts", "typescript", ['import { Dub } from "dub-package";']);
    expect(importedAs(lib, [{ module: "dub-package", names: ["Dub"], startLine: 1 }])).toEqual(["dub"]);
  });
});

describe("a type written with its whole namespace", () => {
  it("is the import of the namespace", () => {
    const source = file("src/Factory.cs", "csharp", ["public class F", "{", "    var c = Google.Cloud.Translation.V2.TranslationClient.CreateFromApiKey(key);", "}"]);
    const model = parseCSharpCompilationUnit(source);
    expect(detectCSharpPatternsFromModel(model).map((f) => `${f.name}:${f.location.startLine}`)).toContain("google_translate:3");
  });

  it("near miss: a property path of an object, a using line, a namespace that names no vendor", () => {
    const source = file("src/Factory.cs", "csharp", ["using Google.Cloud.Translation.V2.Extra;", "public class F", "{", "    var n = settings.Provider.Name.Value;", "    var l = System.Collections.Generic.List.Create();", "}"]);
    const model = parseCSharpCompilationUnit(source);
    expect(detectCSharpPatternsFromModel(model).map((f) => f.name)).not.toContain("google_translate:4");
    expect(detectCSharpPatternsFromModel(model).filter((f) => f.location.startLine !== 1).map((f) => f.name)).toEqual([]);
  });
});

describe("a URL that is not an image because its path says images", () => {
  const defaults = file("src/Plugins/Cf/CfDefaults.cs", "csharp", ['    public static string BaseApiUrl => "https://api.cloudflare.com/client/v4/accounts/{0}/images/v1{1}";']);
  const other = file("src/Plugins/Om/OmDefaults.cs", "csharp", ['    public static string BaseApiUrl => "https://api.omnisend.com/v3";', '    public static string BatchesApiUrl => BaseApiUrl + "/batches";']);

  it("names the host of a versioned API path that a client takes from a constants class", () => {
    const client = file("src/Plugins/Cf/Services/Client.cs", "csharp", ["        var uri = new Uri(string.Format(CfDefaults.BaseApiUrl, id, path));", "        var response = await _httpClient.SendAsync(request);"]);
    runWithPythonModuleIndex([defaults, other, client], () => expect(findings(client)).toContainEqual({ name: "cloudflare", line: 1 }));
  });

  it("near miss: a path that names a picture file or a static picture directory is not a call", () => {
    const logo = file("src/Plugins/Cf/Services/Logo.cs", "csharp", ['    public static string LogoUrl => "https://static.example-assets.io/images/logo.svg";', '    public static string BannerUrl => "https://static.example-assets.io/img/banner";']);
    expect(names(logo)).toEqual([]);
  });
});

describe("site metadata", () => {
  it("near miss: a url property of a site config is a link", () => {
    const site = file("config/site.ts", "typescript", ["export const siteConfig = {", '  url: "https://tx.shadcn.com",', '  ogImage: "https://tx.shadcn.com/og.jpg",', "}"]);
    expect(names(site)).toEqual([]);
  });

  it("a url property of a request config still names its host", () => {
    const config = file("lib/api.ts", "typescript", ["const config = {", '  url: "https://api.example-vendor.io/v1/items",', '  method: "GET",', "}"]);
    expect(names(config)).not.toEqual([]);
  });
});

describe("a library that works in the process of the application", () => {
  it("near miss: the altcha-lib libraries name no vendor", () => {
    const source = file("captcha/altcha.go", "go", ['import altcha "github.com/altcha-org/altcha-lib-go/v2"']);
    expect(importedAs(source, [{ module: "github.com/altcha-org/altcha-lib-go/v2", names: ["altcha"], startLine: 1 }])).toEqual([]);
  });
});

describe("a source file named after a vendor that makes requests", () => {
  const provider = [
    "func (a *AzureACSEmailProvider) Send(to string) error {",
    '\turl := fmt.Sprintf("%s/emails:send", a.Endpoint)',
    '\treq, err := http.NewRequest("POST", url, body)',
    "\tresp, err := client.Do(req)",
    "}",
  ];

  it("names the vendor when the host is a setting", () => {
    expect(findings(file("email/azure_acs.go", "go", provider))).toContainEqual({ name: "azure", line: 3 });
  });

  it("names the vendor also when a library that the file calls has a finding of its own", () => {
    const source = file("email/azure_acs.go", "go", provider);
    const found = matchPatterns({ language: "go", file: source, includeThirdPartyHttpLinePatterns: true, imports: [{ module: "net/http", names: ["http"], startLine: 1 }] });
    expect(found.map((f) => f.name.toLowerCase())).toContain("azure");
  });

  it("near miss: a file whose name has no vendor, an everyday word, no request call, a test file", () => {
    expect(names(file("email/provider.go", "go", provider))).toEqual([]);
    expect(names(file("email/line_items.go", "go", provider))).toEqual([]);
    expect(names(file("email/azure_acs.go", "go", ["func Name() string {", '\treturn "azure"', "}"]))).toEqual([]);
    expect(names(file("email/azure_acs_test.go", "go", provider))).toEqual([]);
  });
});

describe("a literal request to the project's own domain", () => {
  function repo(files: Record<string, string>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "own-literal-"));
    fs.mkdirSync(path.join(root, ".git"));
    fs.writeFileSync(path.join(root, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/widgetco/widgetco.git\n');
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content);
    }
    return root;
  }
  async function thirdParties(files: Record<string, string>): Promise<Array<{ name: string; ownService: boolean }>> {
    const root = repo(files);
    try {
      const { scanResult } = await scan(root, createDefaultScanConfiguration({ enableAiInference: false }));
      return scanResult.components.filter((c) => c.type === "third_party").map((c) => ({ name: String(c.properties.serviceName), ownService: c.ownService === true }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  const manifest = JSON.stringify({ name: "widgetco", homepage: "https://widgetco.com" });

  it("is a service of the maintainers, named after the project", async () => {
    const found = await thirdParties({
      "package.json": manifest,
      "lib/StoreClient.cs": ['public class StoreClient', '{', '    public async Task Check()', '    {', '        _httpClient.BaseAddress = new Uri("https://www.widgetco.com/");', '        await _httpClient.GetStringAsync("check");', '    }', '}'].join("\n"),
    });
    expect(found).toEqual([{ name: "widgetco", ownService: true }]);
  });

  it("near miss: a link to the project, and a literal that no request takes, name no service", async () => {
    const found = await thirdParties({
      "package.json": manifest,
      "lib/Links.cs": ['public class Links', '{', '    public string Home = "https://www.widgetco.com/";', '    public string Docs => "https://docs.widgetco.com/guide";', '}'].join("\n"),
    });
    expect(found).toEqual([]);
  });
});

describe("a view that builds the address of a script in a variable", () => {
  it("names the host that the variable holds", () => {
    const view = file("src/Views/Checkout/_PickupPoints.cshtml", "template", ["@if (Model.DisplayMap)", "{", '    var src = $"https://maps.googleapis.com/maps/api/js{(string.IsNullOrEmpty(key) ? string.Empty : $"?key={key}")}";', "}"]);
    expect(findings(view)).toContainEqual({ name: "google_maps", line: 3 });
  });

  it("near miss: a variable that is not a script address, a source that is a model property", () => {
    expect(names(file("src/Views/A.cshtml", "template", ['    var href = $"https://maps.googleapis.com/maps/api/js";']))).toEqual([]);
    expect(names(file("src/Views/B.cshtml", "template", ["    var src = Model.ScriptUrl;"]))).toEqual([]);
  });
});

describe("a namespace-looking string", () => {
  it("near miss: a resource key in an attribute is not a qualified type", () => {
    const source = file("src/Models/SeoSettingsModel.cs", "csharp", ["public class M", "{", '    [NopResourceDisplayName("Admin.Configuration.Settings.GeneralCommon.TwitterMetaTags")]', "    public bool TwitterMetaTags { get; set; }", "}"]);
    expect(detectCSharpPatternsFromModel(parseCSharpCompilationUnit(source))).toEqual([]);
  });
});

describe("a process that sets its proxy from a name with a vendor in it", () => {
  it("names the vendor, without a request call in the file", () => {
    const views = file("app/views.py", "python", ["def turn_on_outbound():", "    if vgs_outbound_route is not None:", '        os.environ["HTTPS_PROXY"] = vgs_outbound_route']);
    expect(findings(views)).toContainEqual({ name: "vgs", line: 3 });
  });

  it("near miss: a proxy that is a literal, a name with no vendor, another variable", () => {
    expect(names(file("a.py", "python", ['    os.environ["HTTPS_PROXY"] = "http://proxy.local:3128"']))).toEqual([]);
    expect(names(file("b.py", "python", ['    os.environ["HTTPS_PROXY"] = corporate_route']))).toEqual([]);
    expect(names(file("c.py", "python", ['    os.environ["PATH"] = vgs_outbound_route']))).toEqual([]);
  });
});
