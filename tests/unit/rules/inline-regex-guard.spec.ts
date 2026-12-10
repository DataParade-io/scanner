import { checkInlineRegexes, countInlineRegexes, inventoryInlineRegexes, loadAllowlist } from "../../../src/rules/inline-regex";

describe("inline regex guard (DATAP-1004)", () => {
  it("counts regex literals and RegExp constructions", () => {
    const text = 'const a = /x+/g; const b = new RegExp("y"); const c = RegExp(z); const d = "/not/a/regex/";';
    expect(countInlineRegexes("t.ts", text)).toBe(3);
  });

  it("src/ matches docs/rules/inline-regex-allowlist.yaml", () => {
    expect(checkInlineRegexes(inventoryInlineRegexes(), loadAllowlist())).toEqual([]);
  });
});
