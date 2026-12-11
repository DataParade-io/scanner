/**
 * The language detection packs (routes, db-clients, auth-libraries, serverless-handlers,
 * external-apis, env-config) hold entries and rules. Each rule names an entry of its own
 * language, and each language analyzer can build its config from them.
 */
import { loadCppPatternConfig } from "../../../src/analyzers/cpp/cpp-rules";
import { loadCSharpPatternConfig } from "../../../src/analyzers/csharp/csharp-rules";
import { loadGoPatternConfig } from "../../../src/analyzers/go/go-rules";
import { loadJvmPatternConfig } from "../../../src/analyzers/jvm/jvm-rules";
import { loadPhpPatternConfig } from "../../../src/analyzers/php/php-rules";
import { loadPythonPatternConfig } from "../../../src/analyzers/python/python-rules";
import { loadRubyPatternConfig } from "../../../src/analyzers/ruby/ruby-rules";
import { loadTypeScriptPatternConfig } from "../../../src/analyzers/typescript/typescript-rules";
import { getRuleEngine } from "../../../src/rules";

const SECTION_PACKS = ["routes", "db-clients", "auth-libraries", "serverless-handlers", "external-apis", "env-config"];

describe("language detection packs", () => {
  const engine = getRuleEngine();

  for (const id of SECTION_PACKS) {
    describe(id, () => {
      const pack = engine.packs.find((p) => p.id === id)!;
      const entries = (pack.settings as { entries: Array<{ id: string; language: string }> }).entries;

      it("has no two entries with the same id and language", () => {
        const keys = entries.map((e) => `${e.language}/${e.id}`);
        expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
      });

      it("has rules that name an entry of their own language", () => {
        const known = new Set(entries.map((e) => `${e.language}/${e.id}`));
        const dangling = pack.rules
          .filter((r) => !known.has(`${r.languages[0]}/${(r.outcome as { entry: string }).entry}`))
          .map((r) => r.id);
        expect(dangling).toEqual([]);
      });

      it("has rules for one language each", () => {
        expect(pack.rules.filter((r) => r.languages.length !== 1).map((r) => r.id)).toEqual([]);
      });
    });
  }

  it("builds the config of every language analyzer", () => {
    expect(loadTypeScriptPatternConfig().dbClients.length).toBeGreaterThan(0);
    expect(loadPythonPatternConfig().dbClients.length).toBeGreaterThan(0);
    expect(loadRubyPatternConfig().routes.frameworks.length).toBeGreaterThan(0);
    expect(loadJvmPatternConfig().routes.frameworks.length).toBeGreaterThan(0);
    expect(loadGoPatternConfig().routes.frameworks.length).toBeGreaterThan(0);
    expect(loadPhpPatternConfig().routes.frameworks.length).toBeGreaterThan(0);
    expect(loadCSharpPatternConfig().routes.frameworks.length).toBeGreaterThan(0);
    expect(loadCppPatternConfig().routes.frameworks.length).toBeGreaterThan(0);
  });
});
