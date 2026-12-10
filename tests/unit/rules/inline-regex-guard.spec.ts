import { checkInlineRegexes, countInlineRegexes, inventoryInlineRegexes, loadAllowlist } from "../../../src/rules/inline-regex";

describe("inline regex guard (DATAP-1004)", () => {
  it("counts regex literals and RegExp constructions", () => {
    const text = 'const a = /x+/g; const b = new RegExp("y"); const c = RegExp(z); const d = "/not/a/regex/";';
    expect(countInlineRegexes("t.ts", text)).toBe(3);
  });

  it("bans the reason not-migrated with a clear error", () => {
    const inventory = new Map([["src/a.ts", 2]]);
    const allowlist = new Map([["src/a.ts", { count: 2, reason: "not-migrated" as never, note: "moves later" }]]);
    const problems = checkInlineRegexes(inventory, allowlist);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("src/a.ts");
    expect(problems[0]).toContain("'not-migrated' is not allowed");
    expect(problems[0]).toContain("rule pack");
  });

  it("does not list not-migrated in the allowlist", () => {
    for (const [file, entry] of loadAllowlist()) expect([file, entry.reason]).not.toEqual([file, "not-migrated"]);
  });

  it("src/ matches docs/rules/inline-regex-allowlist.yaml", () => {
    expect(checkInlineRegexes(inventoryInlineRegexes(), loadAllowlist())).toEqual([]);
  });
});
