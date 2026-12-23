import fs from "fs";
import os from "os";
import path from "path";

import { RulePackError, expandFragments, loadRuleEngine } from "../../../src/rules";

function pack(extra: Record<string, string> = {}, ruleBody = ""): string {
  return `schema: rules/v1
pack: demo
kind: flow_control
version: 1
description: Demo pack.
settings:
  skip_flow_types: []
${extra.fragments ?? ""}
rules:
  - id: demo/tls
    languages: [python]
    match:
      any: ['{host}://secure']
    outcome: { control: tls, effect: mitigates }
    reason: Demo reason.
    fixtures:
      positive:
        - { code: "https://secure", outcome: { control: tls } }
      negative:
        - { code: "http://plain" }
${ruleBody}`;
}

function load(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  try {
    return loadRuleEngine(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const FRAGMENTS = "fragments:\n  host: 'https?'\n";

describe("rule engine", () => {
  it("expands fragments, nested fragments included, and leaves escaped braces", () => {
    expect(expandFragments("{a}-{b}", { a: "x{b}", b: "y" })).toBe("xy-y");
    expect(expandFragments("\\{a}", { a: "x" })).toBe("\\{a}");
    expect(() => expandFragments("{a}", { a: "{a}" })).toThrow(/refers to itself/);
    expect(() => expandFragments("{nope}", {})).toThrow(/unknown fragment/);
    expect(expandFragments("{shape(a|{w})}", { shape: "^@@$", w: "b|c" })).toBe("^(?:a|b|c)$");
  });

  it("applies language filters and reports evidence", () => {
    const engine = load({ "demo.rules.yaml": pack({ fragments: FRAGMENTS }) });
    const p = engine.pack("demo", "flow_control");
    const file = { path: "a.py", lines: ["x = 1", "u = 'https://secure'"] };
    expect(p.matchLines(file, { language: "python" }).map((m) => [m.ruleId, m.evidence.startLine])).toEqual([["demo/tls", 2]]);
    expect(p.matchLines(file, { language: "go" })).toEqual([]);
    expect(p.matchText("http://secure").map((r) => r.id)).toEqual(["demo/tls"]);
  });

  it("matches span rules across lines", () => {
    const body = `  - id: demo/span
    languages: [any]
    match: { any: ['open\\(\\s*\\n\\s*verify'], scope: span }
    evidence: span
    outcome: { control: span, effect: weakens }
    reason: Demo reason.
    fixtures:
      positive:
        - { code: "x\\nopen(\\n  verify", outcome: { control: span } }
      negative:
        - { code: "open(verify)" }
`;
    const p = load({ "demo.rules.yaml": pack({ fragments: FRAGMENTS }, body) }).pack("demo", "flow_control");
    const lines = ["x", "open(", "  verify=False)"];
    const m = p.matchSpan({ path: "f", lines }, { startIndex: 0, endIndex: 2 });
    expect(m.map((x) => [x.ruleId, x.evidence.startLine, x.evidence.endLine])).toEqual([["demo/span", 2, 3]]);
  });

  it("names the file and rule id for each problem", () => {
    const bad = pack({ fragments: FRAGMENTS }, `  - id: demo/nofixtures
    languages: [any]
    match: { any: ['x'] }
    outcome: { control: a, effect: mitigates }
    reason: Demo reason.
    fixtures: { positive: [], negative: [] }
  - id: demo/tls
    languages: [any]
    match: { any: ['(unclosed', '{missing}'] }
    outcome: { control: b, effect: sideways }
    reason: Demo reason.
    fixtures:
      positive: [{ code: "x", outcome: {} }]
      negative: [{ code: "y" }]
  - id: other/wrong-prefix
    languages: [any]
    match: { any: ['x'] }
    outcome: { control: a, effect: mitigates }
    reason: Demo reason.
    fixtures:
      positive: [{ code: "x", outcome: {} }]
      negative: [{ code: "y" }]
`);
    let error: unknown;
    try {
      load({ "demo.rules.yaml": bad });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RulePackError);
    const message = (error as Error).message;
    expect(message).toContain("demo.rules.yaml [demo/nofixtures]: fixtures.positive: needs at least one positive fixture");
    expect(message).toContain("fixtures.negative: needs at least one negative fixture");
    expect(message).toContain("[demo/tls]: id is also used in demo.rules.yaml");
    expect(message).toContain("[demo/tls]: outcome.effect");
    expect(message).toContain("[other/wrong-prefix]: id must start with \"demo/\"");
  });

  it("rejects an unknown fragment and a regex that does not compile", () => {
    const text = pack({ fragments: FRAGMENTS }).replace("'{host}://secure'", "'{missing}', '(unclosed'");
    expect(() => load({ "demo.rules.yaml": text })).toThrow(/unknown fragment \{missing\}[\s\S]*Invalid regular expression/);
  });

  it("lists files that are not in the rules/v1 format as legacy", () => {
    const engine = load({ "demo.rules.yaml": pack({ fragments: FRAGMENTS }), "old.rules.yaml": "version: 1\nrules: []\n" });
    expect(engine.legacyFiles).toEqual(["old.rules.yaml"]);
  });
});
