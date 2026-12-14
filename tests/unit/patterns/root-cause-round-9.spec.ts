/**
 * Root-cause round 9 of the third-party evaluation. Each mechanism has its shapes in the rule packs; these tests pin it, with near misses.
 */
import fs from "fs";
import os from "os";
import path from "path";
import type { FileInfo } from "../../../src/core/types/file";
import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { matchPatterns } from "../../../src/patterns/engine";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function findings(source: FileInfo): Array<{ name: string; line: number }> {
  return matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true })
    .filter((f) => f.pattern === "external_api_call")
    .map((f) => ({ name: f.name.toLowerCase(), line: f.location.startLine }));
}
const names = (source: FileInfo): string[] => findings(source).map((f) => f.name);

describe("a provider that calls its endpoint only when the operator sets one", () => {
  const always = [
    "func (a *AcmeCaptchaProvider) Verify(token string) (bool, error) {",
    '\turl := fmt.Sprintf("%s/verify", a.endpoint)',
    '\treq, err := http.NewRequest("POST", url, body)',
    "\tresp, err := client.Do(req)",
    "}",
  ];
  const optional = [
    "func (c *AcmeCaptchaProvider) Verify(token string) (bool, error) {",
    '\tif c.endpoint != "" {',
    "\t\treturn verifyByServer(c.endpoint, token)",
    "\t}",
    "\treturn verifyLocally(token)",
    "}",
    "func verifyByServer(endpoint string, token string) (bool, error) {",
    '\treq, err := http.NewRequest("POST", endpoint, body)',
    "\tresp, err := client.Do(req)",
    "}",
  ];

  it("near miss: a file named after a vendor with an optional endpoint names no vendor", () => {
    expect(names(file("captcha/azure.go", "go", optional))).toEqual([]);
  });

  it("still names the vendor when the endpoint is required", () => {
    expect(findings(file("captcha/azure.go", "go", always))).toContainEqual({ name: "azure", line: 3 });
  });

  it("near miss: a guard that stops on an empty endpoint is not an optional one", () => {
    const required = [always[0], '\tif c.endpoint == "" {', "\t\treturn false, errMissing", "\t}", ...always.slice(1)];
    expect(names(file("captcha/azure.go", "go", required))).toContain("azure");
  });
});

describe("a script tag in a default setting of an installer", () => {
  const installer = (src: string): FileInfo =>
    file("src/Libraries/Shop.Services/Installation/InstallRequiredData.cs", "csharp", [
      "var settings = new CatalogSettings",
      "{",
      `    PageShareCode = "<div class=\\"share\\"></div><script type=\\"text/javascript\\" src=\\"${src}\\" async=\\"async\\"></script>",`,
      "};",
    ]);

  it("names the host that the script loads", () => {
    expect(findings(installer("https://platform-api.sharethis.com/js/sharethis.js#property=1"))).toContainEqual({ name: "sharethis", line: 3 });
  });

  it("near miss: a script of the site itself, and a picture tag", () => {
    expect(names(installer("/js/share.js"))).toEqual([]);
    const picture = file("src/Libraries/Shop.Services/Installation/InstallRequiredData.cs", "csharp", ['    Logo = "<img src=\\"https://cdn.example.org/logo.png\\">",']);
    expect(names(picture)).toEqual([]);
  });
});

describe("an embed provider of the project's own domain", () => {
  function repo(files: Record<string, string>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "own-provider-"));
    fs.mkdirSync(path.join(root, ".git"));
    fs.writeFileSync(path.join(root, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/widgetco/widgetco.git\n');
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content);
    }
    return root;
  }
  async function thirdParties(files: Record<string, string>): Promise<string[]> {
    const root = repo(files);
    try {
      const { scanResult } = await scan(root, createDefaultScanConfiguration({ enableAiInference: false }));
      return scanResult.components.filter((c) => c.type === "third_party").map((c) => String(c.properties.serviceName)).sort();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  const manifestOf = (homepage: string): string => JSON.stringify({ name: "widgetco", homepage });
  const table = (host: string): string =>
    ["<?php", "class Oembed {", "  public function fetch( $url ) {", "    $providers = array(", `      '#https?://${host.replace(/\./g, "\\.")}/.*#i' => array( 'https://${host}/oembed/', true ),`, "    );", "    return wp_safe_remote_get( $url );", "  }", "}"].join("\n");

  it("is a service of the maintainers whose name keeps the top-level domain", async () => {
    expect(await thirdParties({ "package.json": manifestOf("https://widgetco.tv"), "src/class-oembed.php": table("widgetco.tv") })).toContain("widgetco_tv");
  });

  it("near miss: a provider under com keeps the project name only", async () => {
    expect(await thirdParties({ "package.json": manifestOf("https://widgetco.com"), "src/class-oembed.php": table("shop.widgetco.com") })).not.toContain("widgetco_com");
  });
});
