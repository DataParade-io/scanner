/**
 * Engine features for DATAP-1004 step 3: priority, context guards (`requires`), capture
 * templates in outcomes, and multi-line (windowed) fixtures.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { loadRuleEngine } from "../../../src/rules";

const HEAD = `schema: rules/v1
pack: demo
kind: flow_control
version: 1
description: Demo pack.
settings:
  skip_flow_types: []
rules:
`;

function rule(id: string, body: string, positive = '{ code: "q", outcome: {} }', negative = '{ code: "zzz" }'): string {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-ctx-"));
  fs.writeFileSync(path.join(dir, "demo.rules.yaml"), HEAD + rules);
  try {
    return loadRuleEngine(dir).pack("demo", "flow_control");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("rule priority", () => {
  const pack = load(
    rule("low", "    match: { any: ['db'] }\n    outcome: { control: low, effect: mitigates }") +
      rule("high", "    priority: 10\n    match: { any: ['db'] }\n    outcome: { control: high, effect: mitigates }") +
      rule("mid", "    priority: 5\n    match: { any: ['db'] }\n    outcome: { control: mid, effect: mitigates }") +
      rule("mid-two", "    priority: 5\n    match: { any: ['db'] }\n    outcome: { control: mid-two, effect: mitigates }"),
  );

  it("returns higher priorities first and keeps YAML order for equal ones", () => {
    expect(pack.rules.map((r) => r.id)).toEqual(["demo/high", "demo/mid", "demo/mid-two", "demo/low"]);
    expect(pack.matchString("db").map((m) => m.outcome.control)).toEqual(["high", "mid", "mid-two", "low"]);
    expect(pack.matchLines({ path: "f", lines: ["db"] }).map((m) => m.outcome.control)).toEqual(["high", "mid", "mid-two", "low"]);
  });

  it("firstString is the first-match-wins read", () => {
    expect(pack.firstString("db")?.outcome.control).toBe("high");
    expect(pack.firstString("db", { filter: (r) => r.priority < 10 })?.outcome.control).toBe("mid");
    expect(pack.firstString("nothing")).toBeUndefined();
  });
});

describe("context guards", () => {
  const pack = load(
    rule(
      "file-has",
      "    match: { any: ['\\.query\\('] }\n    requires: { file_has: ['^import .*\\bpg\\b'] }\n    outcome: { control: pg, effect: mitigates }",
      '{ code: "import pg from \\"pg\\"\\n\\nconst r = await db.query(sql)", line: 3, outcome: { control: pg } }',
      '{ code: "const r = await db.query(sql)" }, { code: "import fs from \\"fs\\"\\ndb.query(sql)" }',
    ) +
      rule(
        "file-lacks",
        "    match: { any: ['\\bsave\\('] }\n    requires: { file_lacks: ['dry_run'] }\n    outcome: { control: save, effect: mitigates }",
        '{ code: "model.save(x)", outcome: { control: save } }',
        '{ code: "dry_run = true\\nmodel.save(x)" }',
      ) +
      rule(
        "path-has",
        "    match: { any: ['\\.exec\\('] }\n    requires: { file_has: ['^import .*\\bpg\\b'], path_has: ['\\.sql$'] }\n    outcome: { control: path-has, effect: mitigates }",
        '{ code: "import pg from \\"pg\\"\\nrun.exec(1)", line: 2, outcome: { control: path-has } }',
        '{ code: "run.exec(1)" }',
      ) +
      rule(
        "near",
        "    match: { any: ['\\bsend\\('] }\n    requires: { near: { any: ['\\btls\\b'], lines: 2 } }\n    outcome: { control: near, effect: mitigates }",
        '{ code: "tls = true\\nx = 1\\nsend(x)", line: 3, outcome: { control: near } }, { code: "send(x)\\ny = 1\\ntls = on", line: 1, outcome: { control: near } }',
        '{ code: "tls = true\\na = 1\\nb = 2\\nsend(x)" }',
      ) +
      rule(
        "not-near",
        "    match: { any: ['\\buse\\('] }\n    requires: { not_near: { any: ['\\bif\\b'], lines_before: 2, lines_after: 0, exclude_self: true } }\n    outcome: { control: not-near, effect: mitigates }",
        '{ code: "if (a) {\\n  x()\\n}\\nuse(b)", line: 4, outcome: { control: not-near } }, { code: "if (a) use(b)", line: 1, outcome: { control: not-near } }',
        '{ code: "if (a) {\\n  use(b)\\n}" }',
      ) +
      rule(
        "near-other",
        "    match: { any: ['\\bpair\\b'] }\n    requires: { near: { any: ['\\bpair\\b'], lines: 1, exclude_self: true } }\n    outcome: { control: near-other, effect: mitigates }",
        '{ code: "pair\\npair", outcome: { control: near-other } }',
        '{ code: "pair\\nx\\nx" }',
      ) +
      rule(
        "inside",
        "    match: { any: ['\\bhas_many\\b'] }\n    requires: { inside: { start: '^class\\s+\\w+\\s*<\\s*ApplicationRecord', end: '^end\\b', max_lines: 10 } }\n    outcome: { control: inside, effect: mitigates }",
        '{ code: "class Post < ApplicationRecord\\n  has_many :tags\\nend", line: 2, outcome: { control: inside } }',
        '{ code: "class Post < ApplicationRecord\\nend\\nhas_many :tags" }, { code: "class Plain\\n  has_many :tags\\nend" }',
      ),
  );
  const run = (id: string, code: string, path = "f") =>
    pack.matchLines({ path, lines: code.split("\n") }, { filter: (r) => r.id === `demo/${id}` }).map((m) => m.evidence.startLine);

  it("file_has needs an import (or any line) elsewhere in the file", () => {
    expect(run("file-has", 'import pg from "pg"\n\nconst r = await db.query(sql)')).toEqual([3]);
    expect(run("file-has", "const r = await db.query(sql)")).toEqual([]);
  });

  it("path_has satisfies file_has by the path of the file", () => {
    expect(run("path-has", "run.exec(1)")).toEqual([]);
    expect(run("path-has", "run.exec(1)", "db/q.sql")).toEqual([1]);
    expect(run("path-has", 'import pg from "pg"\nrun.exec(1)')).toEqual([2]);
  });

  it("file_lacks drops the match when the file has the line", () => {
    expect(run("file-lacks", "model.save(x)")).toEqual([1]);
    expect(run("file-lacks", "dry_run = true\nmodel.save(x)")).toEqual([]);
  });

  it("near looks N lines before and after, the line itself included", () => {
    expect(run("near", "tls = true\nx = 1\nsend(x)")).toEqual([3]);
    expect(run("near", "send(x)\ny = 1\ntls = on")).toEqual([1]);
    expect(run("near", "tls = true\na = 1\nb = 2\nsend(x)")).toEqual([]);
  });

  it("not_near drops the match when a regex matches in the window; exclude_self leaves the match line out", () => {
    expect(run("not-near", "if (a) {\n  x()\n}\nuse(b)")).toEqual([4]);
    expect(run("not-near", "if (a) {\n  use(b)\n}")).toEqual([]);
    // The match line itself is not read, so an `if` on the same line does not drop it.
    expect(run("not-near", "if (a) use(b)")).toEqual([1]);
  });

  it("near with exclude_self needs another line", () => {
    expect(run("near-other", "pair\npair")).toEqual([1, 2]);
    expect(run("near-other", "pair\nx\nx")).toEqual([]);
  });

  it("inside needs the match to sit in an open span", () => {
    expect(run("inside", "class Post < ApplicationRecord\n  has_many :tags\nend")).toEqual([2]);
    expect(run("inside", "class Post < ApplicationRecord\nend\nhas_many :tags")).toEqual([]);
    expect(run("inside", "class Plain\n  has_many :tags\nend")).toEqual([]);
    const far = ["class Post < ApplicationRecord", ...Array(12).fill("  x"), "  has_many :tags"].join("\n");
    expect(run("inside", far)).toEqual([]);
  });

  it("a string match reads the lines of the string", () => {
    expect(pack.matchString("tls = true\nsend(x)", { filter: (r) => r.id === "demo/near" })).toHaveLength(1);
    expect(pack.matchString("send(x)", { filter: (r) => r.id === "demo/near" })).toHaveLength(0);
  });

  it("rejects a guard that does not compile", () => {
    expect(() => load(rule("bad", "    match: { any: ['x'] }\n    requires: { file_has: ['(open'] }\n    outcome: { control: a, effect: mitigates }"))).toThrow(
      /requires\.file_has "\(open"/,
    );
  });
});

describe("capture templates", () => {
  const pack = load(
    rule(
      "numbered",
      "    match: { any: ['webhooks/(sendgrid|mailgun)/(\\w+)'] }\n    outcome: { control: 'vendor:$1 event:$2 cost:$$5', effect: mitigates }",
      '{ code: "post \\"webhooks/mailgun/delivered\\"", outcome: { control: \'vendor:mailgun event:delivered cost:$5\' } }',
      '{ code: "webhooks/other/x" }',
    ) +
      rule(
        "named",
        "    match: { any: ['@(?<verb>Get|Post)\\(.(?<route>[^\\x27]*).\\)'] }\n    outcome: { control: '${verb} ${route}', effect: mitigates }",
        "{ code: \"@Get('/users')\", outcome: { control: 'Get /users' } }",
        '{ code: "@Other()" }',
      ),
  );

  it("fills numbered and named captures and `$$`", () => {
    expect(pack.matchString('x "webhooks/sendgrid/open" y', { filter: (r) => r.id === "demo/numbered" })[0]?.outcome.control).toBe("vendor:sendgrid event:open cost:$5");
    expect(pack.matchLines({ path: "f", lines: ["@Post('/a/b')"] }, { filter: (r) => r.id === "demo/named" })[0]?.outcome.control).toBe("Post /a/b");
  });

  it("rejects a capture the regex does not have", () => {
    expect(() => load(rule("bad", "    match: { any: ['(a)'] }\n    outcome: { control: '$2', effect: mitigates }"))).toThrow(/capture 2 but .* has 1 group/);
    expect(() => load(rule("bad", "    match: { any: ['(a)'] }\n    outcome: { control: '${nope}', effect: mitigates }"))).toThrow(/named capture "nope"/);
  });
});

describe("windowed fixtures", () => {
  it("a multi-line fixture can state the evidence line and end line", () => {
    const pack = load(
      rule(
        "span",
        "    match: { any: ['open\\(\\s*\\n\\s*verify'], scope: span }\n    evidence: span\n    outcome: { control: span, effect: weakens }",
        '{ code: "x\\nopen(\\n  verify", line: 2, end_line: 3, outcome: { control: span } }',
        '{ code: "open(verify)" }',
      ),
    );
    const [m] = pack.matchSpan({ path: "f", lines: ["x", "open(", "  verify"] }, { startIndex: 0, endIndex: 2 });
    expect([m!.evidence.startLine, m!.evidence.endLine]).toEqual([2, 3]);
  });
});
