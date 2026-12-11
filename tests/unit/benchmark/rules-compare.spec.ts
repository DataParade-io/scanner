import {
  belongsToShard,
  formatDiffLines,
  globToRegExp,
  matchesTargets,
  normalizeScanOutput,
  parseCompareArgs,
  safeTargetName,
  stableStringify,
  summarizeDiff,
  type Json,
} from "../../benchmark/rules-compare";

describe("normalizeScanOutput", () => {
  it("drops timing keys at any depth", () => {
    const out = normalizeScanOutput({
      generatedAt: "2026-01-01",
      scanResult: { scanDurationMs: 12, scanTime: 3, nested: [{ elapsed: 1, durationMs: 2, keep: true }] },
    });
    expect(out).toEqual({ scanResult: { nested: [{ keep: true }] } });
  });

  it("makes key order irrelevant", () => {
    const a = normalizeScanOutput({ b: 1, a: { d: 1, c: 2 } });
    const b = normalizeScanOutput({ a: { c: 2, d: 1 }, b: 1 });
    expect(stableStringify(a)).toBe(stableStringify(b));
  });

  it("orders arrays of id objects by id and leaves other arrays alone", () => {
    const out = normalizeScanOutput({
      list: [{ id: "b" }, { id: "a" }],
      plain: ["z", "a"],
      mixed: [{ id: "b" }, { name: "a" }],
    }) as Record<string, Json>;
    expect(out.list).toEqual([{ id: "a" }, { id: "b" }]);
    expect(out.plain).toEqual(["z", "a"]);
    expect(out.mixed).toEqual([{ id: "b" }, { name: "a" }]);
  });

  it("drops undefined values and turns non-finite numbers into null", () => {
    expect(normalizeScanOutput({ a: undefined, b: Infinity, c: 1 })).toEqual({ b: null, c: 1 });
  });

  it("accepts a custom volatile pattern", () => {
    expect(normalizeScanOutput({ host: "x", keep: 1 }, /^host$/)).toEqual({ keep: 1 });
  });
});

describe("target helpers", () => {
  it("builds file-safe names", () => {
    expect(safeTargetName("fixture:go-basic")).toBe("fixture_go-basic");
    expect(safeTargetName("calcom@abc123")).toBe("calcom_abc123");
  });

  it("matches globs against the whole key", () => {
    expect(globToRegExp("fixture:*").test("fixture:go-basic")).toBe(true);
    expect(globToRegExp("calcom*").test("fixture:calcom")).toBe(false);
    expect(globToRegExp("a.b").test("axb")).toBe(false);
    expect(matchesTargets("anything", undefined)).toBe(true);
  });

  it("splits targets round-robin without gaps or overlap", () => {
    const owners = [0, 1, 2, 3, 4, 5, 6].map((i) => [0, 1, 2].filter((s) => belongsToShard(i, s, 3)));
    expect(owners.every((o) => o.length === 1)).toBe(true);
  });
});

describe("parseCompareArgs", () => {
  it("defaults to origin/develop, one shard, exit 0", () => {
    expect(parseCompareArgs([])).toEqual({ base: "origin/develop", shards: 1, targetTimeoutSeconds: 600, failOnDiff: false });
  });

  it("reads flags in both forms and ignores a bare --", () => {
    expect(parseCompareArgs(["--", "--base", "main", "--targets=fixture:*", "--exclude", "nop*", "--shards", "4", "--target-timeout", "30", "--fail-on-diff"])).toEqual({
      base: "main",
      targets: "fixture:*",
      exclude: "nop*",
      shards: 4,
      targetTimeoutSeconds: 30,
      failOnDiff: true,
    });
  });

  it("rejects unknown flags, missing values and bad shard counts", () => {
    expect(() => parseCompareArgs(["--nope"])).toThrow(/Unknown argument/);
    expect(() => parseCompareArgs(["--base"])).toThrow(/needs a value/);
    expect(() => parseCompareArgs(["--shards", "0"])).toThrow(/positive integer/);
    expect(() => parseCompareArgs(["--target-timeout", "0"])).toThrow(/positive number/);
  });
});

describe("summarizeDiff", () => {
  it("reports no sections for equal outputs", () => {
    const value = { components: [{ id: "a" }] } as Json;
    expect(summarizeDiff(value, value)).toEqual({ changedSections: [], sections: [] });
  });

  it("reports added, removed and changed ids with counts", () => {
    const base = { components: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c" }], dataFlows: [{ id: "f" }] } as Json;
    const head = { components: [{ id: "a", name: "A2" }, { id: "b", name: "B" }, { id: "d" }], dataFlows: [{ id: "f" }] } as Json;
    const diff = summarizeDiff(base, head);
    expect(diff.changedSections).toEqual(["components"]);
    expect(diff.sections[0]).toMatchObject({
      kind: "list",
      baseCount: 3,
      headCount: 3,
      keyedById: true,
      added: ["d"],
      removed: ["c"],
      changed: [{ id: "a", fields: ["name"] }],
    });
  });

  it("matches items without ids by content and notices pure reordering", () => {
    const added = summarizeDiff({ warnings: ["a"] }, { warnings: ["a", "b"] });
    expect(added.sections[0]).toMatchObject({ keyedById: false, added: ["\"b\""], removed: [], reordered: false });
    const reordered = summarizeDiff({ warnings: ["a", "b"] }, { warnings: ["b", "a"] });
    expect(reordered.sections[0]).toMatchObject({ reordered: true });
  });

  it("lists changed leaf paths for object sections and whole-value changes", () => {
    const diff = summarizeDiff(
      { scanResult: { filesScanned: 1, totalLines: 5 }, note: "x" },
      { scanResult: { filesScanned: 2, totalLines: 5 }, note: "y" },
    );
    expect(diff.sections).toEqual([
      { kind: "value", section: "note", paths: [], truncated: false },
      { kind: "value", section: "scanResult", paths: ["filesScanned"], truncated: false },
    ]);
  });

  it("treats a section present on one side only as a change", () => {
    const diff = summarizeDiff({ a: 1 }, { a: 1, b: [{ id: "x" }] });
    expect(diff.changedSections).toEqual(["b"]);
  });

  it("formats one readable line per section and caps long id lists", () => {
    const base = { components: [] } as Json;
    const head = { components: Array.from({ length: 12 }, (_, i) => ({ id: `c${String(i).padStart(2, "0")}` })) } as Json;
    const [line] = formatDiffLines(summarizeDiff(base, head));
    expect(line).toContain("components: 0 -> 12; +12 added [c00, c01");
    expect(line).toContain("+4 more");
  });
});

describe("summarizeDiff nested sections and unkeyed lists", () => {
  it("summarizes lists inside an object section by id", () => {
    const base = { scanResult: { components: [{ id: "a", properties: { x: 1, y: 1 } }], filesScanned: 1 } } as Json;
    const head = { scanResult: { components: [{ id: "a", properties: { x: 2, y: 1 } }, { id: "b" }], filesScanned: 1 } } as Json;
    const [section, ...rest] = summarizeDiff(base, head).sections;
    expect(rest).toEqual([]);
    expect(section).toMatchObject({
      kind: "list",
      section: "scanResult.components",
      baseCount: 1,
      headCount: 2,
      added: ["b"],
      changed: [{ id: "a", fields: ["properties.x"] }],
    });
  });

  it("pairs id-less items by label and reports them as changed, not added and removed", () => {
    const base = { findings: [{ name: "mssql", confidence: 0.8 }, { name: "redis", confidence: 1 }] } as Json;
    const head = { findings: [{ name: "mssql", confidence: 0.9 }, { name: "redis", confidence: 1 }] } as Json;
    expect(summarizeDiff(base, head).sections[0]).toMatchObject({
      keyedById: false,
      added: [],
      removed: [],
      changed: [{ id: "mssql", fields: ["confidence"] }],
      reordered: false,
    });
  });
});
