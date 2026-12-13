/**
 * Public CDNs are third parties (owner decision, 2026-12-13): a script, a stylesheet or a font that a page loads from a public
 * CDN makes the visitor's browser send its IP address and the page URL to the CDN operator. The finding names the operator and
 * is marked `cdn`. The hosts are the rule `external-hosts/public-cdn-host`; the detector is src/patterns/detectors/external-hosts.ts.
 */
import { createTemplateAnalyzer } from "../../../src/analyzers/template";
import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";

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

describe("public CDNs", () => {
  it("names the operator of a script, a stylesheet and a font that a page loads, and marks the finding as a CDN", () => {
    const layout = file("app/views/layouts/application.html.erb", "template", [
      '<script src="https://cdn.jsdelivr.net/npm/vue@3"></script>',
      '<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>',
      '<script src="https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js"></script>',
      '<script src="https://ajax.googleapis.com/ajax/libs/jquery/3.7.1/jquery.min.js"></script>',
      '<script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>',
      '<link rel="stylesheet" href="https://stackpath.bootstrapcdn.com/bootstrap/4.5.2/css/bootstrap.min.css">',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    ]);
    expect(hostFindings(layout)).toEqual([
      { name: "jsdelivr", line: 1, cdn: true },
      { name: "unpkg", line: 2, cdn: true },
      { name: "cloudflare", line: 3, cdn: true },
      { name: "google_hosted_libraries", line: 4, cdn: true },
      { name: "jquery_cdn", line: 5, cdn: true },
      { name: "bootstrapcdn", line: 6, cdn: true },
      { name: "google_fonts", line: 7, cdn: true },
      { name: "google_fonts", line: 8, cdn: true },
    ]);
  });

  it("marks the host of a request in code too, but not an ordinary vendor", () => {
    const loader = file("app/Http/Preview.php", "php", ['$js = file_get_contents("https://cdn.jsdelivr.net/npm/@vercel/stega/dist/index.js");', '$r = file_get_contents("https://api.stripe.com/v1/charges");']);
    expect(hostFindings(loader)).toEqual([
      { name: "jsdelivr", line: 1, cdn: true },
      { name: "stripe", line: 2, cdn: false },
    ]);
  });

  it("near miss: package registries, the API host of a CDN operator, links in comments, an email template, a relative path", () => {
    const layout = file("app/views/layouts/application.html.erb", "template", [
      '<script src="https://registry.npmjs.org/vue"></script>',
      '<!-- <script src="https://cdn.jsdelivr.net/npm/vue@3"></script> -->',
      '<script src="/assets/app.js"></script>',
      '<a href="https://cdn.jsdelivr.net/npm/vue">Vue on jsDelivr</a>',
    ]);
    const email = file("app/views/order_mailer/confirm.html.erb", "template", ['<link href="https://fonts.googleapis.com/css?family=Ubuntu" rel="stylesheet">']);
    const api = file("app/lib/stats.rb", "ruby", ['HTTParty.get("https://data.jsdelivr.com/v1/package/npm/vue")']);
    expect(hostFindings(layout)).toEqual([]);
    expect(hostFindings(email)).toEqual([]);
    expect(names(api)).not.toContain("jsdelivr");
  });
});
