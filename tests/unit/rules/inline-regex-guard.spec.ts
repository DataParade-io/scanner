import { checkInlineRegexes, countInlineRegexes, inventoryInlineRegexes, loadAllowlist } from "../../../src/rules/inline-regex";
import {
  checkInlineVocabularies,
  countInlineVocabularies,
  inventoryInlineVocabularies,
  loadVocabularyAllowlist,
  VOCABULARY_THRESHOLD,
} from "../../../src/rules/inline-vocabulary";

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

describe("inline vocabulary guard (DATAP-1004)", () => {
  const words = (n: number): string => Array.from({ length: n }, (_, i) => `"w${i}"`).join(", ");

  it("counts a Set, an array and a table of strings from the threshold up", () => {
    const n = VOCABULARY_THRESHOLD;
    expect(countInlineVocabularies("t.ts", `const a = new Set([${words(n)}]);`)).toBe(1);
    expect(countInlineVocabularies("t.ts", `const a = [${words(n)}] as const;`)).toBe(1);
    expect(countInlineVocabularies("t.ts", `const a = { a: "1", b: "2", c: "3", d: "4", e: "5" };`)).toBe(1);
    expect(countInlineVocabularies("t.ts", `const a = { x: [${words(n)}] };`)).toBe(1);
    expect(countInlineVocabularies("t.ts", `const a = new Map([["a", "1"], ["b", "2"], ["c", "3"]]);`)).toBe(0);
  });

  it("does not count short lists, code objects or types", () => {
    const n = VOCABULARY_THRESHOLD - 1;
    expect(countInlineVocabularies("t.ts", `const a = new Set([${words(n)}]);`)).toBe(0);
    expect(countInlineVocabularies("t.ts", `const a = { a: "1", b: "2", c: "3", d: "4", e: f(), g: "6" };`)).toBe(0);
    expect(countInlineVocabularies("t.ts", `type T = ${Array.from({ length: n + 3 }, (_, i) => `"w${i}"`).join(" | ")};`)).toBe(0);
  });

  it("counts a nested list once", () => {
    expect(countInlineVocabularies("t.ts", `const a = [[${words(VOCABULARY_THRESHOLD)}]];`)).toBe(1);
  });

  it("src/ matches the vocabularies section of docs/rules/inline-regex-allowlist.yaml", () => {
    expect(checkInlineVocabularies(inventoryInlineVocabularies(), loadVocabularyAllowlist())).toEqual([]);
  });

  it("reports an unlisted collection, a wrong count, a bad reason and a missing note", () => {
    const inventory = new Map([["src/a.ts", 2], ["src/b.ts", 1]]);
    const allowlist = new Map<string, { count: number; reason: "config"; note: string }>([
      ["src/b.ts", { count: 2, reason: "config", note: "" }],
      ["src/c.ts", { count: 1, reason: "config", note: "x" }],
    ]);
    const problems = checkInlineVocabularies(inventory, allowlist);
    expect(problems.join("\n")).toMatch(/src\/a\.ts: 2 string collection\(s\).*not in the allowlist/);
    expect(problems.join("\n")).toMatch(/src\/b\.ts: 1 string collections, allowlist says 2/);
    expect(problems.join("\n")).toMatch(/src\/b\.ts: a vocabulary entry needs a note/);
    expect(problems.join("\n")).toMatch(/src\/c\.ts: listed under vocabularies but has no long string collection/);
  });
});
