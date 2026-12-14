/**
 * Root-cause round 7 of the third-party evaluation: a name that a request takes in TypeScript and JavaScript, a vendor named by a
 * section of the configuration, a mail host that stands alone as a string, a view whose script comes from a constant, new catalog
 * services (gmail hosts, tinybird, apple_pay, google_pay), and the Ruby comment stripper. The shapes are in
 * patterns/external-hosts.rules.yaml and patterns/third-party-services.rules.yaml; these tests pin the mechanisms, each with the near
 * misses that keep precision.
 */
import type { FileInfo } from "../../../src/core/types/file";
import { stripCommentsPreservingLayout } from "../../../src/analyzers/shared/strip-comments";
import { matchPatterns } from "../../../src/patterns/engine";
import { runWithPythonModuleIndex } from "../../../src/patterns/detectors/source-module-index";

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

describe("a literal URL bound to a name that a request function of TypeScript or JavaScript takes", () => {
  it("names the host of a template URL that the file passes to an imported request function", () => {
    const installer = file("core/themes/installer.js", "javascript", [
      "const request = require('@tryghost/request');",
      "const zipUrl = `https://api.github.com/repos/${org}/${repo}/zipball`;",
      "const response = await request(zipUrl, { followRedirect: true });",
    ]);
    expect(findings(installer)).toContainEqual({ name: "github", line: 2 });
  });

  it("near miss: the name is not passed to a request, a function that is not imported as a request function", () => {
    expect(names(file("a.js", "javascript", ["const request = require('@tryghost/request');", "const archive = `https://api.github.com/repos/${org}/zipball`;", "log(archive);"]))).toEqual([]);
    expect(names(file("b.js", "javascript", ["const zipUrl = `https://api.github.com/repos/${org}/zipball`;", "const response = await request(zipUrl);"]))).toEqual([]);
    expect(names(file("c.js", "javascript", ["const requestId = require('./id');", "const url = `https://api.github.com/x`;", "send(url);"]))).toEqual([]);
  });
});

describe("a read of a configuration section named after a vendor", () => {
  it("names the vendor of a catalog service, without a request call in the file", () => {
    const head = file("core/frontend/helpers/ghost_head.js", "javascript", ["function tracker() {", "  const statsConfig = config.get('tinybird:tracker');", "  return statsConfig;", "}"]);
    expect(findings(head)).toContainEqual({ name: "tinybird", line: 2 });
  });

  it("near miss: a section that names no vendor, a key without a section, an everyday word, another object, a comment", () => {
    expect(names(file("a.js", "javascript", ["const c = config.get('database:client');"]))).toEqual([]);
    expect(names(file("b.js", "javascript", ["const c = config.get('tinybird');"]))).toEqual([]);
    expect(names(file("c.js", "javascript", ["const c = config.get('mail:transport');"]))).toEqual([]);
    expect(names(file("d.js", "javascript", ["const c = settings.get('tinybird:tracker');"]))).toEqual([]);
    expect(names(file("e.js", "javascript", ["// const c = config.get('tinybird:tracker');"]))).toEqual([]);
  });
});

describe("a mail host that stands alone as a string", () => {
  it("names a mail host that the catalog knows", () => {
    const helper = file("app/mailers/helper.rb", "ruby", ["def provider_domain", "  return 'smtp.gmail.com' if @inbox.channel.google?", "end"]);
    expect(findings(helper)).toContainEqual({ name: "gmail", line: 2 });
  });

  it("near miss: a mail host that the catalog does not know, a sentence, a host with a port in a label, a placeholder host", () => {
    expect(names(file("a.rb", "ruby", ["  return 'smtp.office365.com' if @inbox.channel.microsoft?"]))).toEqual([]);
    expect(names(file("b.rb", "ruby", ["  note = 'use smtp.gmail.com for mail'"]))).toEqual([]);
    expect(names(file("c.rb", "ruby", ['  label = "smtp.gmail.com:587 (TLS)"']))).toEqual([]);
    expect(names(file("d.rb", "ruby", ["  return 'smtp.example.com' if test?"]))).toEqual([]);
  });
});

describe("a view whose script source is a constant of the repository", () => {
  it("names the host of the constant that a script tag takes", () => {
    const defaults = file("src/Plugins/Pay/PayDefaults.cs", "csharp", ["public static class PayDefaults", "{", '    public static string ApplePayScriptUrl => "https://applepay.cdn-apple.com/jsapi/v1/apple-pay-sdk.js";', "}"]);
    const view = file("src/Plugins/Pay/Views/Buttons.cshtml", "template", ['<script asp-location="Auto" src="@PayDefaults.ApplePayScriptUrl"></script>']);
    runWithPythonModuleIndex([defaults, view], () => expect(findings(view)).toContainEqual({ name: "apple_pay", line: 1 }));
  });

  it("near miss: a source that is a model property, a constant that holds no URL, a constant that two hosts bind", () => {
    const model = file("src/Plugins/Pay/Views/A.cshtml", "template", ['<script src="@Model.Script.Url"></script>']);
    const unknown = file("src/Plugins/Pay/Views/B.cshtml", "template", ['<script src="@PayDefaults.MissingScriptUrl"></script>']);
    const two = [
      file("src/a/D1.cs", "csharp", ['    public static string SharedScriptUrl => "https://js.stripe.com/v3/";']),
      file("src/a/D2.cs", "csharp", ['    public static string SharedScriptUrl => "https://applepay.cdn-apple.com/x.js";']),
    ];
    const shared = file("src/a/Views/C.cshtml", "template", ['<script src="@Defaults.SharedScriptUrl"></script>']);
    runWithPythonModuleIndex([model, unknown, ...two, shared], () => {
      expect(names(model)).toEqual([]);
      expect(names(unknown)).toEqual([]);
      expect(names(shared)).toEqual([]);
    });
  });
});

describe("the Ruby comment stripper", () => {
  it("keeps the code after a heredoc that says `text/*`", () => {
    const source = ["description <<~MD", "  Use the `text/*` parts as the body.", "MD", "", "host = 'imap.gmail.com'", "# a comment"].join("\n");
    const stripped = stripCommentsPreservingLayout(source, { hashComments: true, cStyleComments: false });
    expect(stripped).toContain("host = 'imap.gmail.com'");
    expect(stripped).not.toContain("a comment");
  });

  it("still strips the slash comments of the other languages", () => {
    const stripped = stripCommentsPreservingLayout("a = 1; /* x */ b = 2; // y", {});
    expect(stripped).not.toContain("x */");
    expect(stripped).not.toContain("// y");
  });
});
