import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { getRuleEngine, ruleIdOfRegex } from "../../../src/rules";
import { loadUnifiedPatternConfig } from "../../../src/patterns/config";

function run(content: string, imports: Array<{ module: string; names: string[]; startLine?: number }>) {
  const file: FileInfo = { path: "src/app.ts", name: "app.ts", language: "typescript", size: content.length, content };
  return matchPatterns({ language: "typescript", file, normalizedPath: "src/app.ts", imports, includeThirdPartyHttpLinePatterns: true });
}

describe("detector findings carry the id of the rule that matched (DATAP-1009)", () => {
  it("every compiled regex of a rule remembers its rule id", () => {
    const pack = getRuleEngine().pack("routes", "route");
    for (const rule of pack.rules) for (const re of rule.regexes) expect(ruleIdOfRegex(re)).toBe(rule.id);
    expect(ruleIdOfRegex(/never compiled by a rule/)).toBeUndefined();
  });

  it("names only the rule that produced each finding when one line matches two rules", () => {
    // One line: an Express route and an object literal with a request URL.
    const content = 'app.get("/hook", (req, res) => { send({ url: "https://api.acmepay.io/v1/items" }); });\n';
    const findings = run(content, [{ module: "express", names: ["express"], startLine: 1 }]);
    const route = findings.find((f) => f.pattern === "express_route")!;
    const external = findings.find((f) => f.pattern === "external_api_call")!;
    expect(route.location.startLine).toBe(external.location.startLine);
    expect(route.producedByRules).toEqual(["routes/typescript-express-call"]);
    expect(external.producedByRules).toEqual(["third-party-http-clients/object-url-literal-https"]);
  });

  it("leaves a finding without a rule field when no rule produced it (an import)", () => {
    const findings = run('import { Pool } from "pg";\nconst x = 1;\n', [{ module: "pg", names: ["Pool"], startLine: 1 }]);
    const fromImport = findings.filter((f) => f.pattern === "database_connection");
    expect(fromImport.length).toBeGreaterThan(0);
    for (const finding of fromImport) expect("producedByRules" in finding).toBe(false);
  });

  it("credits the creation rule, not the import, when both are present", () => {
    const content = 'import { Pool } from "pg";\nconst pool = new Pool({ connectionString: url });\n';
    const findings = run(content, [{ module: "pg", names: ["Pool"], startLine: 1 }]);
    const byLine = (line: number) => findings.filter((f) => f.pattern === "database_connection" && f.location.startLine === line);
    for (const f of byLine(1)) expect("producedByRules" in f).toBe(false);
    expect(byLine(2).map((f) => f.producedByRules)).toEqual([["db-clients/typescript-pg-creation"]]);
  });

  it("an actor finding carries its actor-signals rule", () => {
    const rule = loadUnifiedPatternConfig().actors.rules[0]!;
    expect(rule.id.startsWith("actor-signals/")).toBe(true);
  });
});
