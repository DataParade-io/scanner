/**
 * Root-cause round 1 of the third-party evaluation: vendor naming, declared-only dependencies, code
 * of the project that is named like a vendor, URLs that are not calls, and Ruby gems that source
 * files reach only through their constants. The package and host lists are in the rule packs;
 * these tests pin the mechanisms around them.
 */
import type { FileInfo, FileLanguage } from "../../../src/core/types/file";
import type { RawFinding } from "../../../src/core/types/detection";
import { matchPatterns } from "../../../src/patterns/engine";
import { detectRubyPatterns } from "../../../src/analyzers/ruby/detector";
import { runWithPythonModuleIndex, isRepoOwnModule } from "../../../src/patterns/detectors/source-module-index";

function fileOf(filePath: string, language: FileLanguage, content: string): FileInfo {
  return { path: filePath, name: filePath.split("/").pop() ?? filePath, language, size: content.length, content };
}

function vendorNames(findings: RawFinding[]): string[] {
  return findings.filter((f) => f.pattern === "external_api_call").map((f) => f.name);
}

describe("Ruby constants name the gem that defines them", () => {
  it("names a vendor from the constant of its gem", () => {
    const source = fileOf(
      "app/services/send.rb",
      "ruby",
      ["class Send", "  def go", "    Twilio::REST::Client.new(sid, token)", "    Slack::Notifier.new(url)", "    Aws::S3::Client.new", "  end", "end"].join("\n"),
    );
    expect(vendorNames(detectRubyPatterns(source)).sort()).toEqual(["aws", "slack", "twilio"]);
  });

  it("near miss: a constant that only starts like the vendor's", () => {
    const source = fileOf("app/services/other.rb", "ruby", "class Other\n  def go\n    Twiliox::Client.new\n    AwsHelper::Thing.call\n    Slack::Mine.new\n  end\nend\n");
    expect(vendorNames(detectRubyPatterns(source))).toEqual([]);
  });

  it("near miss: a module that the file declares itself is not the gem", () => {
    const source = fileOf(
      "lib/integrations/slack.rb",
      "ruby",
      ["module Integrations", "  module Slack", "    class Sender", "      def go; Slack::Web::Client.new; end", "    end", "  end", "end"].join("\n"),
    );
    expect(vendorNames(detectRubyPatterns(source))).toEqual([]);
  });

  it("near miss: a constant in a string or after a method call", () => {
    const source = fileOf("app/services/text.rb", "ruby", 'class T\n  def go\n    log("Twilio::REST::Client failed")\n    thing.Twilio::Foo\n  end\nend\n');
    expect(vendorNames(detectRubyPatterns(source))).toEqual([]);
  });
});

describe("code of the project that is named like a vendor", () => {
  const files = [
    fileOf("packages/app-store/package.json", "json", '{"name":"@acme/app-store"}'),
    fileOf("src/Plugins/GoogleAuthenticator/Models/Model.cs", "csharp", "namespace Nop.Plugin.MultiFactorAuth.GoogleAuthenticator.Models { public class Model {} }"),
  ];

  it("knows the packages of the workspace and the namespaces the files declare", () => {
    runWithPythonModuleIndex(files, () => {
      expect(isRepoOwnModule("@acme/app-store")).toBe(true);
      expect(isRepoOwnModule("@acme/app-store/stripepayment")).toBe(true);
      expect(isRepoOwnModule("@acme/app-store-extras")).toBe(false);
      expect(isRepoOwnModule("stripe")).toBe(false);
      expect(isRepoOwnModule("Nop.Plugin.MultiFactorAuth.GoogleAuthenticator.Models")).toBe(true);
      expect(isRepoOwnModule("Nop.Plugin.MultiFactorAuth.GoogleAuthenticator.Services")).toBe(false);
      expect(isRepoOwnModule("Google.Authenticator")).toBe(false);
    });
  });

  it("does not name a vendor from an import of a workspace package", () => {
    const source = fileOf("packages/features/send.ts", "typescript", 'import { pay } from "@acme/app-store/stripepayment";');
    const imports = [{ module: "@acme/app-store/stripepayment", names: ["pay"], startLine: 1 }];
    const run = (): string[] => vendorNames(matchPatterns({ language: "typescript", file: source, imports }));
    expect(run()).toEqual(["stripe"]);
    expect(runWithPythonModuleIndex(files, run)).toEqual([]);
  });

  it("does not name a vendor from a using of a namespace the project declares", () => {
    const declaring = fileOf("src/Acme.Stripe/Models/Charge.cs", "csharp", "namespace Acme.Stripe.Models { public class Charge {} }");
    const source = fileOf("src/Acme.Web/Pay.cs", "csharp", "using Acme.Stripe.Models;\nnamespace Acme.Web { public class Pay {} }\n");
    const usings = [{ module: "Acme.Stripe.Models", names: [], moduleForms: ["acme.stripe.models"], startLine: 1 }];
    const named = (): string[] => vendorNames(matchPatterns({ language: "csharp", file: source, imports: usings }));
    expect(named()).toEqual(["stripe"]);
    expect(runWithPythonModuleIndex([declaring, source], named)).toEqual([]);
  });
});

describe("a dependency that only a dev dependency section declares", () => {
  const confidenceOf = (devDependency: boolean): number | undefined => {
    const manifest = fileOf("packages/functions-js/package.json", "typescript", "");
    const imports = [{ module: "openai", names: ["openai"], startLine: 50, devDependency }];
    const [finding] = matchPatterns({ language: "typescript", file: manifest, normalizedPath: manifest.path, imports });
    return finding?.confidence;
  };

  it("is below the default minimum confidence of a scan, so it is not reported", () => {
    expect(confidenceOf(true)).toBeLessThan(0.5);
  });

  it("near miss: the same package in the runtime dependencies is reported", () => {
    expect(confidenceOf(false)).toBeGreaterThanOrEqual(0.5);
  });
});

describe("URLs that the code does not call", () => {
  function hostSources(source: FileInfo): Array<string | undefined> {
    return matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true })
      .filter((f) => f.pattern === "external_api_call")
      .map((f) => f.properties?.serviceName as string | undefined);
  }

  it("leaves out a URL in a Python docstring", () => {
    const source = fileOf(
      "readthedocs/telemetry/collectors.py",
      "python",
      ['import requests', "", "def collect():", '    """', "    Output of conda list:", "", '        {"base_url": "https://conda.anaconda.org/conda-forge"}', '    """', "    return requests.get(url)"].join("\n"),
    );
    expect(hostSources(source)).toEqual([]);
  });

  it("near miss: a URL bound to a base name in code, next to a docstring", () => {
    const source = fileOf(
      "app/client.py",
      "python",
      ['import requests', "", "def collect():", '    """Collect."""', '    BASE_URL = "https://api.linear.app"', "    return requests.get(BASE_URL)"].join("\n"),
    );
    expect(hostSources(source)).toEqual(["linear"]);
  });

  it("leaves out an author URL of a plugin", () => {
    const plugin = fileOf("plugins/core/plugin.py", "python", ['import requests', 'author_url = "https://manypets.com/"'].join("\n"));
    expect(hostSources(plugin)).toEqual([]);
  });

  it("near miss: an endpoint property of a provider table is still an endpoint", () => {
    const table = fileOf("lib/providers.ts", "typescript", 'export const provider = { defaultEndpoint: "https://api.anthropic.com/v1/messages" };');
    expect(hostSources(table)).toEqual(["anthropic"]);
  });
});

describe("one name for a vendor, whatever host shows it", () => {
  function services(source: FileInfo): string[] {
    return matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true })
      .filter((f) => f.pattern === "external_api_call")
      .map((f) => f.properties?.serviceName as string)
      .filter(Boolean);
  }

  it("names the Dropbox API host dropbox", () => {
    const source = fileOf("lib/dropbox_api_client.rb", "ruby", 'API_ROOT = "https://api.dropboxapi.com/2"\nHTTParty.post(API_ROOT + "/files/list_folder", body: {})');
    expect(services(source)).toContain("dropbox");
    expect(services(source)).not.toContain("dropboxapi");
  });

  it("names the Open-Meteo hosts open_meteo", () => {
    const source = fileOf("lib/ai/tools/get-weather.ts", "typescript", 'const r = await fetch("https://api.open-meteo.com/v1/forecast?latitude=1");');
    expect(services(source)).toEqual(["open_meteo"]);
  });

  it("names a Google Calendar call google_calendar", () => {
    const calendar = fileOf("lib/holidays.ts", "typescript", 'const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events");');
    expect(services(calendar)).toEqual(["google_calendar"]);
  });

  it("near miss: another path on the Google APIs host is not the calendar", () => {
    const other = fileOf("lib/holidays.ts", "typescript", 'const r = await fetch("https://www.googleapis.com/discovery/v1/apis");');
    expect(services(other)).not.toContain("google_calendar");
  });
});
