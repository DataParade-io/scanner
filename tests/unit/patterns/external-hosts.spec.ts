import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { registrableDomainOf, vendorNameFromHostname } from "../../../src/classifier/external-url-third-party";

/**
 * Host literals that reach an outbound call (DATAP-1031). The rules are in
 * patterns/external-hosts.rules.yaml; these tests pin what the detector does with them.
 */
function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function hostFindings(source: FileInfo): Array<{ name: string; line: number; domain?: unknown; source?: unknown }> {
  return matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true })
    .filter((f) => f.properties?.hostSource !== undefined)
    .map((f) => ({ name: f.name, line: f.location.startLine, domain: f.properties?.registeredDomain, source: f.properties?.hostSource }));
}

describe("external host detector", () => {
  it("names a request to an unknown host after its registered domain", () => {
    const ruby = file("app/lib/media.rb", "ruby", ['file = Down.download("https://api.eu.dramaboxdb.com/files/1")']);
    expect(hostFindings(ruby)).toEqual([{ name: "dramaboxdb", line: 1, domain: "dramaboxdb.com", source: "request_call" }]);
  });

  it("uses the catalog for the name of a host it knows", () => {
    const php = file("src/mail.php", "php", ['$r = wp_remote_post("https://api.eu.mailgun.net/v3/mg.example.org/messages", $args);']);
    const [finding] = hostFindings(php);
    expect(finding?.name).toBe("mailgun");
    expect(finding?.domain).toBe("mailgun.net");
  });

  it("reports a base URL constant only in a file that makes requests", () => {
    const client = file("app/services/linear_client.rb", "ruby", ['BASE_URL = "https://api.linear.app"', "def run; Net::HTTP.get(URI(BASE_URL)); end"]);
    expect(hostFindings(client).map((f) => f.source)).toEqual(["endpoint_binding"]);
    const constantsOnly = file("app/services/linear_urls.rb", "ruby", ['BASE_URL = "https://api.linear.app"']);
    expect(hostFindings(constantsOnly)).toEqual([]);
  });

  it("reports a literal mail server host", () => {
    const config = file("packages/lib/serverConfig.ts", "typescript", ['export const server = { host: "smtp.resend.com", port: 465 };']);
    expect(hostFindings(config).map((f) => f.name)).toEqual(["resend"]);
  });

  it("leaves out seed data and installers", () => {
    const seed = file("src/Installation/InstallRequiredData.cs", "csharp", ['ReCaptchaApiUrl = "https://www.google.com/recaptcha/",', 'HttpClient.Get();']);
    expect(hostFindings(seed)).toEqual([]);
  });

  it("names a host that serves several products by its path", () => {
    const captcha = file("src/Captcha.php", "php", ['$r = wp_remote_post("https://www.google.com/recaptcha/api/siteverify", $args);']);
    expect(hostFindings(captcha).map((f) => f.name)).toEqual(["google_recaptcha"]);
  });

  it("leaves out comments, namespaces, documentation links, code hosts and first-party-looking local hosts", () => {
    const quiet = file("app/lib/quiet.rb", "ruby", [
      '# Down.download("https://api.stripe.com/v1/charges")',
      'xml = Down.download("http://www.w3.org/2000/svg")',
      'Down.download("https://github.com/rails/rails")',
      'Down.download("https://docs.stripe.com/api")',
      'Down.download("http://localhost:3000/health")',
      'Down.download("https://api.example.com/v1")',
      'Down.download("https://10.0.0.5/v1")',
      'DOCS_URL = "https://stripe.com/docs"',
    ]);
    expect(hostFindings(quiet)).toEqual([]);
  });

  it("leaves out vendored, generated and test files", () => {
    const line = 'Down.download("https://api.stripe.com/v1/charges")';
    for (const path of ["vendor/bundle/stripe.rb", "app/lib/stripe_spec.rb", "app/assets/stripe.min.js", "docs/examples/stripe.rb"]) {
      expect(hostFindings(file(path, "ruby", [line]))).toEqual([]);
    }
  });

  it("does not report a list of links in a file with many hosts", () => {
    const links = Array.from({ length: 12 }, (_, i) => `LINK_${i}_URL = "https://partner-${i}.example-partner.io/x"`);
    const partners = file("app/lib/partners.rb", "ruby", ["Down.download(LINK_0_URL)", ...links]);
    expect(hostFindings(partners)).toEqual([]);
  });

  it("does not report a host that the code builds at run time", () => {
    const dynamic = file("app/lib/dynamic.rb", "ruby", ['Down.download("https://#{subdomain}.zendesk.com/api")', 'Down.download("https://api.#{domain}/v1")']);
    expect(hostFindings(dynamic)).toEqual([]);
  });
});

describe("registered domain", () => {
  it("reads the domain from the host, with a public suffix of one or two labels", () => {
    expect(registrableDomainOf("api.eu.mailgun.net")).toBe("mailgun.net");
    expect(registrableDomainOf("www.shop.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomainOf("api.service.hmrc.gov.uk")).toBe("hmrc.gov.uk");
    expect(vendorNameFromHostname("api.eu.mailgun.net")).toBe("mailgun");
    expect(vendorNameFromHostname("api.service.hmrc.gov.uk")).toBe("hmrc");
  });
});
