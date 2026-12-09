/**
 * Engine features for DATAP-1004 step 4: every match of a rule on a text (`matchAll`) and
 * rewriting a text by rules (`replaceAll`).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { loadRuleEngine } from "../../../src/rules";

const HEAD = `schema: rules/v1
pack: demo
kind: span_signal
version: 1
description: Demo pack.
rules:
`;

function rule(id: string, body: string, positive: string, negative: string): string {
  return `  - id: demo/${id}
    languages: [any]
${body}
    reason: Demo reason.
    fixtures:
      positive: [${positive}]
      negative: [${negative}]
`;
}

function load(rules: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-bulk-"));
  fs.writeFileSync(path.join(dir, "demo.rules.yaml"), HEAD + rules);
  try {
    return loadRuleEngine(dir).pack("demo", "span_signal");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("matchAll", () => {
  const pack = load(
    rule(
      "call",
      `    match: { any: ['call\\(([a-z]+)\\)'], scope: span }\n    outcome: { signal: call, value: '$1' }`,
      '{ code: "call(a)", outcome: { signal: call, value: a } }',
      '{ code: "other(a)" }',
    ) +
      rule(
        "word",
        `    match: { any: ['\\bword\\b'], scope: span }\n    outcome: { signal: word }`,
        '{ code: "a word", outcome: { signal: word } }',
        '{ code: "swordfish" }',
      ) +
      rule("line-rule", `    match: { any: ['call'] }\n    outcome: { signal: line }`, '{ code: "call", outcome: { signal: line } }', '{ code: "x" }'),
  );

  it("returns every match of a span rule with captures filled, rule by rule", () => {
    const hits = pack.matchAll("call(a) word\ncall(b)\nword");
    expect(hits.map((h) => [h.outcome.signal, h.outcome.value, h.index])).toEqual([
      ["call", "a", 0],
      ["call", "b", 13],
      ["word", undefined, 8],
      ["word", undefined, 21],
    ]);
    expect(hits[0]!.length).toBe(7);
  });

  it("is repeatable and ignores line-scope rules", () => {
    expect(pack.matchAll("call(a)")).toHaveLength(1);
    expect(pack.matchAll("call(a)")).toHaveLength(1);
    expect(pack.matchAll("nothing")).toEqual([]);
  });

  it("honors the filter", () => {
    expect(pack.matchAll("call(a) word", { filter: (r) => r.outcome.signal === "word" })).toHaveLength(1);
  });
});

describe("replaceAll", () => {
  const pack = load(
    rule(
      "quoted",
      `    match: { any: ['(["])[a-z]+\\1'], scope: span }\n    outcome: { signal: quoted, value: '$1$1' }`,
      '{ code: "x = \\"abc\\"", outcome: { signal: quoted } }',
      '{ code: "x = abc" }',
    ) +
      rule(
        "later",
        `    match: { any: ['x = '], scope: span }\n    outcome: { signal: later, value: 'y = ' }`,
        '{ code: "x = 1", outcome: { signal: later } }',
        '{ code: "z" }',
      ),
  );
  const value = (o: { value?: string }) => o.value ?? "";

  it("replaces every match, with captures, and later rules read the earlier result", () => {
    expect(pack.replaceAll('x = "abc" and "de"', value)).toBe('y = "" and ""');
  });

  it("leaves a text without matches alone", () => {
    expect(pack.replaceAll("plain text", value)).toBe("plain text");
  });

  it("is repeatable", () => {
    expect(pack.replaceAll('"a"', value)).toBe('""');
    expect(pack.replaceAll('"a"', value)).toBe('""');
  });
});
