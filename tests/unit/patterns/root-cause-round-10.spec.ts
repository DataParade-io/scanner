/**
 * Root-cause round 10 of the third-party evaluation. Each mechanism has its shapes in the rule packs; these tests pin it, with near misses.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { dropSelfHostedServices } from "../../../src/classifier/self-hostable-services";
import type { RawFinding } from "../../../src/core/types/detection";

function repo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "round-10-"));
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

const finding = (service: string, properties: Record<string, unknown> = {}): RawFinding => ({
  pattern: "external_api_call",
  name: service,
  confidence: 0.85,
  location: { filePath: "app.py", startLine: 1, endLine: 1 },
  properties: { serviceName: service, ...properties },
});

describe("a client of a self-hostable service", () => {
  it("is dropped when no finding names a hosted endpoint", () => {
    expect(dropSelfHostedServices([finding("elasticsearch", { sdkPackage: "elasticsearch" }), finding("elastic_apm"), finding("meilisearch")])).toEqual([]);
  });

  it("is kept, with its imports, when a finding names a hosted endpoint", () => {
    const hosted = finding("elasticsearch", { url: "https://deploy.es.us-east-1.aws.elastic-cloud.com:9243", host: "deploy.es.us-east-1.aws.elastic-cloud.com:9243" });
    const kept = dropSelfHostedServices([finding("elasticsearch", { sdkPackage: "elasticsearch" }), hosted]);
    expect(kept).toHaveLength(2);
  });

  it("near miss: a hosted endpoint of one product does not keep another, and other vendors are untouched", () => {
    const hosted = finding("typesense", { host: "abc.a1.typesense.net" });
    const out = dropSelfHostedServices([finding("elasticsearch"), hosted, finding("algolia"), finding("scout_apm")]);
    expect(out.map((f) => f.name)).toEqual(["typesense", "algolia", "scout_apm"]);
  });

  it("near miss: an operator's own host does not make the client a vendor", () => {
    expect(dropSelfHostedServices([finding("elasticsearch", { host: "search:9200" }), finding("elasticsearch", { host: "elastic-cloud.com.example.org" })])).toEqual([]);
  });

  it("reports no search client of a project that declares or imports one", async () => {
    const found = await thirdParties({
      "package.json": JSON.stringify({ name: "widgetco", dependencies: { "@elastic/elasticsearch": "8.0.0", meilisearch: "0.40.0" } }),
      "src/search.ts": 'import { Client } from "@elastic/elasticsearch";\nexport const client = new Client({ node: process.env.ES_URL });\n',
    });
    expect(found).not.toContain("elasticsearch");
    expect(found).not.toContain("meilisearch");
  });

  it("reports the client when the code points at Elastic Cloud", async () => {
    const found = await thirdParties({
      "package.json": JSON.stringify({ name: "widgetco", dependencies: { "@elastic/elasticsearch": "8.0.0" } }),
      "src/search.ts": 'import { Client } from "@elastic/elasticsearch";\nexport const client = new Client({ node: "https://deploy.es.us-east-1.aws.elastic-cloud.com:9243" });\n',
    });
    expect(found).toContain("elasticsearch");
  });
});

describe("the VideoPress endpoint of an embed provider table", () => {
  const table = (host: string): string =>
    ["<?php", "class Oembed {", "  public function fetch( $url ) {", "    $providers = array(", `      '#https?://videopress\\.com/v/.*#i' => array( 'https://${host}/oembed/', true ),`, "    );", "    return wp_safe_remote_get( $url );", "  }", "}"].join("\n");

  it("is videopress, not the project", async () => {
    const found = await thirdParties({ "package.json": JSON.stringify({ name: "widgetco", homepage: "https://wordpress.com" }), "src/class-oembed.php": table("public-api.wordpress.com") });
    expect(found).toContain("videopress");
    expect(found).not.toContain("wordpress");
  });

  it("near miss: another endpoint of the project keeps the project name", async () => {
    const found = await thirdParties({ "package.json": JSON.stringify({ name: "widgetco", homepage: "https://wordpress.com" }), "src/class-oembed.php": table("api.wordpress.com") });
    expect(found).not.toContain("videopress");
  });
});

describe("an OAuth identity library next to a mail OAuth marker", () => {
  const smtp = (usings: string[], mechanism = "new SaslMechanismOAuth2(account.Email, token)"): string =>
    [...usings.map((u) => `using ${u};`), "class SmtpBuilder {", `  object Build() { return ${mechanism}; }`, "}"].join("\n");

  it("names Gmail for Google.Apis.Auth and Microsoft 365 for MSAL", async () => {
    const found = await thirdParties({
      "src/Mail/GoogleSmtp.cs": smtp(["MailKit.Security", "Google.Apis.Auth.OAuth2"]),
      "src/Mail/ExchangeSmtp.cs": smtp(["MailKit.Security", "Microsoft.Identity.Client"]),
    });
    expect(found).toContain("gmail");
    expect(found).toContain("microsoft_365");
  });

  it("near miss: the identity library without a mail marker names no mail vendor", async () => {
    const found = await thirdParties({ "src/Drive/Uploader.cs": smtp(["Google.Apis.Auth.OAuth2"], "new object()") });
    expect(found).not.toContain("gmail");
  });

  it("near miss: a plain SASL login with MSAL imported elsewhere names no mail vendor", async () => {
    const found = await thirdParties({ "src/Mail/Plain.cs": smtp(["MailKit.Security"], "new SaslMechanismPlain(user, password)") });
    expect(found).not.toContain("microsoft_365");
  });
});
