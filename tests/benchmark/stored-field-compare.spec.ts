import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import YAML from "yaml";

import {
  buildAdjudication,
  comparePasses,
  renderPassComparisonMarkdown,
  seededRandom,
} from "./stored-field-compare";
import type { FieldLabel, StoredFieldCensus } from "./stored-field-census";
import { validateCensusStructure } from "./stored-field-census";

function field(
  name: string,
  line: number,
  extra: Partial<FieldLabel>,
): FieldLabel {
  return {
    id: `T.${name}`,
    entity: "T",
    name,
    line,
    state: "not_personal",
    rationale: `Reason for ${name}.`,
    review_state: "proposed",
    proposed_by: "model-one",
    proposed_at: "2026-12-22",
    ...extra,
  };
}

const personal = (
  name: string,
  line: number,
  extra: Partial<FieldLabel> = {},
) =>
  field(name, line, {
    state: "personal",
    type: "pd:EmailAddress",
    settled_by: "name",
    name_says_type: true,
    ...extra,
  });

function census(
  fields: FieldLabel[],
  file = "a.ts",
  nonField: StoredFieldCensus["non_field"] = [
    { from: 1, to: 1, reason: "syntax" },
  ],
): StoredFieldCensus {
  const last = Math.max(...fields.map((f) => f.end_line ?? f.line), 1) + 1;
  return {
    version: "stored-field-census/1",
    file_path: file,
    completeness: "partial",
    partial_reason: "test",
    entities: [{ name: "T", from: 2, to: last }],
    non_field: nonField,
    fields,
  };
}

describe("comparePasses", () => {
  const passA = census([
    personal("email", 2),
    personal("owner", 3, {
      type: "pd:UID",
      settled_by: "reference",
      name_says_type: false,
      also: [{ name: "ownerId", line: 4 }],
    }),
    field("status", 5, {}),
    personal("contact", 6, {
      type: undefined,
      types: ["pd:EmailAddress", "pd:TelephoneNumber"],
      name_says_type: false,
      settled_by: "write_site",
    }),
    personal("who", 7, {
      type: "pd:Name",
      settled_by: "write_site",
      name_says_type: false,
    }),
    field("extra", 8, {
      state: "possible",
      settled_by: "nothing",
      shape: "free_text_or_json",
    }),
    personal("onlyA", 9),
  ]);
  const passB = census([
    personal("email", 2, { proposed_by: "model-two" }),
    personal("ownerId", 3, {
      type: "pd:UID",
      settled_by: "validator_or_type",
      name_says_type: false,
    }),
    field("status", 5, { state: "possible", settled_by: "nothing" }),
    personal("contact", 6, {
      type: "pd:EmailAddress",
      name_says_type: false,
      settled_by: "write_site",
    }),
    personal("who", 7, {
      type: "pd:City",
      settled_by: "write_site",
      name_says_type: true,
    }),
    field("extra", 8, { state: "possible", settled_by: "nothing" }),
  ]);
  const c = comparePasses([passA], [passB]);
  const names = (list: Array<{ names: string[] }>) =>
    list.map((p) => p.names.join("/"));

  it("pairs by name, and a name under also with the field that holds it", () => {
    expect(c.fields).toEqual({ paired: 6, onePassOnly: 1, union: 7 });
    expect(c.agreed.find((p) => p.names.includes("owner"))?.via_also).toBe(
      true,
    );
    expect(names(c.onePassOnly)).toEqual(["onlyA"]);
  });

  it("splits agreed from disputed: settled_by and shape alone do not make a dispute", () => {
    expect(names(c.agreed).sort()).toEqual(["email", "extra", "owner/ownerId"]);
    const owner = c.agreed.find((p) => p.names.includes("owner"))!;
    expect(owner.differs_on).toEqual(["settled_by"]);
    const extra = c.agreed.find((p) => p.names.includes("extra"))!;
    expect(extra.differs_on).toEqual(["shape"]);
    expect(c.disputed.map((p) => [p.names[0], p.disputed_on])).toEqual([
      ["status", ["state"]],
      ["contact", ["types"]],
      ["who", ["types", "name_says_type"]],
    ]);
  });

  it("reports an agreement rate per attribute with its own denominator", () => {
    expect(c.agreement.presence).toEqual({
      compared: 7,
      agreed: 6,
      rate: 6 / 7,
    });
    expect(c.agreement.state).toMatchObject({ compared: 6, agreed: 5 });
    expect(c.agreement.types).toMatchObject({ compared: 4, agreed: 2 });
    expect(c.agreement.name_says_type).toMatchObject({
      compared: 4,
      agreed: 3,
    });
    expect(c.agreement.settled_by).toMatchObject({ compared: 5, agreed: 4 });
    expect(c.agreement.mixed).toMatchObject({ compared: 4, agreed: 4 });
    expect(c.agreement.shape).toMatchObject({ compared: 6, agreed: 5 });
    expect(c.disputeCauses).toEqual({ state: 1, types: 2, name_says_type: 1 });
  });

  it("counts a related type as agreement only when both are personal", () => {
    const related = comparePasses(
      [census([personal("n", 2, { type: "pd:Name" })])],
      [census([personal("n", 2, { type: "dpx:FirstName" })])],
    );
    expect(related.agreement.types).toMatchObject({ compared: 1, agreed: 1 });
    expect(related.agreement.types_exact).toMatchObject({
      compared: 1,
      agreed: 0,
    });
    expect(related.agreed).toHaveLength(1);
    const unrelated = comparePasses(
      [census([personal("n", 2, { type: "pd:Name" })])],
      [census([personal("n", 2, { type: "pd:City" })])],
    );
    expect(unrelated.disputed).toHaveLength(1);
  });

  it("says when the other pass put the lines of a one-pass field in a non_field range", () => {
    const withNon = comparePasses(
      [census([personal("x", 3), personal("y", 4)])],
      [
        census([personal("y", 4)], "a.ts", [
          { from: 1, to: 3, reason: "code_not_schema" },
        ]),
      ],
    );
    expect(
      withNon.onePassOnly.map((o) => [o.names, o.pass, o.other_pass_non_field]),
    ).toEqual([[["x"], "a", "code_not_schema (lines 1-3)"]]);
  });

  it("leaves files of one pass only out and says so, and ignores rejected labels", () => {
    const rejected = personal("r", 4, { review_state: "rejected" });
    const out = comparePasses(
      [
        census([personal("x", 3), rejected]),
        census([personal("z", 3)], "b.ts"),
      ],
      [census([personal("x", 3)])],
    );
    expect(out.filesInOnePassOnly).toEqual([{ file: "b.ts", pass: "a" }]);
    expect(out.fields).toEqual({ paired: 1, onePassOnly: 0, union: 1 });
  });

  it("renders a report that does not say which pass said what", () => {
    const md = renderPassComparisonMarkdown(c);
    expect(md).toContain("| name_says_type (both personal) | 4 | 3 | 75.0% |");
    expect(md).toContain("a.ts T.who: differs on types, name_says_type");
    expect(md).toContain("a.ts T.onlyA: listed in one pass only");
    expect(md).not.toMatch(/model-(one|two)/);
  });
});

describe("buildAdjudication", () => {
  const passA = census([
    personal("email", 2),
    personal("who", 3, { type: "pd:Name", name_says_type: false }),
    personal("only", 4),
  ]);
  const passB = census([
    personal("email", 2),
    personal("who", 3, { type: "pd:City", name_says_type: false }),
  ]);
  const c = comparePasses([passA], [passB]);

  it("gives two labels per disputed field with no model, date, id or provenance, and keeps the pass in the key", () => {
    const { list, key } = buildAdjudication(c, { seed: "s1" });
    expect(list.disputes).toHaveLength(2);
    const text = YAML.stringify(list);
    for (const forbidden of [
      "model-one",
      "2026-12-22",
      "T.who",
      "review_state",
      "proposed",
    ])
      expect(text).not.toContain(forbidden);
    expect(Object.keys(list.disputes[0]!.labels)).toEqual(["A", "B"]);
    const who = list.disputes.find((d) => d.names.includes("who"))!;
    const keyed = key.disputes.find((d) => d.n === who.n)!;
    const labelA = who.labels.A as { type?: string };
    expect(labelA.type).toBe(keyed.A === "a" ? "pd:Name" : "pd:City");
    const only = list.disputes.find((d) => d.names.includes("only"))!;
    expect(
      Object.values(only.labels).some(
        (l) => (l as { absent?: boolean }).absent === true,
      ),
    ).toBe(true);
    expect(key.agreed).toEqual([
      { file: "a.ts", entity: "T", names: ["email"] },
    ]);
    expect(YAML.stringify(key)).not.toContain("rationale");
  });

  it("repeats with the same seed, and a one-pass field keeps its non_field reason for the adjudicator", () => {
    expect(buildAdjudication(c, { seed: "s1" })).toEqual(
      buildAdjudication(c, { seed: "s1" }),
    );
    const withNon = comparePasses(
      [census([personal("x", 3)])],
      [census([], "a.ts", [{ from: 1, to: 3, reason: "code_not_schema" }])],
    );
    const { list } = buildAdjudication(withNon);
    expect(JSON.stringify(list.disputes[0]!.labels)).toContain("not_a_field");
  });

  it("samples agreed fields for audit, seeded, at most the size asked", () => {
    const many = census(
      Array.from({ length: 30 }, (_, i) => personal(`f${i}`, 2 + i)),
    );
    const same = comparePasses([many], [many]);
    expect(buildAdjudication(same, { auditSize: 5 }).list.audit).toHaveLength(
      5,
    );
    expect(buildAdjudication(same).list.audit).toHaveLength(25);
    const x = buildAdjudication(same, {
      seed: "a",
      auditSize: 5,
    }).list.audit.map((i) => i.names[0]);
    const y = buildAdjudication(same, {
      seed: "b",
      auditSize: 5,
    }).list.audit.map((i) => i.names[0]);
    expect(x).not.toEqual(y);
  });

  it("has a seeded generator that repeats", () => {
    expect(seededRandom("k")()).toBe(seededRandom("k")());
    expect(seededRandom("k")()).not.toBe(seededRandom("j")());
  });
});

describe("the fixtures are valid censuses", () => {
  it("passes the structural validator", () => {
    expect(validateCensusStructure(census([personal("email", 2)]))).toEqual([]);
  });
});

const SCRIPT = path.join(
  __dirname,
  "../../dist/tests/benchmark/scripts/compare-stored-field-passes.js",
);
(fs.existsSync(SCRIPT) ? describe : describe.skip)(
  "compare-stored-field-passes command",
  () => {
    it("prints the comparison and writes the adjudication files", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-cmp-"));
      const write = (name: string, c: StoredFieldCensus) => {
        fs.mkdirSync(path.join(dir, path.dirname(name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), YAML.stringify(c));
      };
      write(
        "a/x.yaml",
        census([
          personal("email", 2),
          personal("who", 3, { type: "pd:Name", name_says_type: false }),
        ]),
      );
      write(
        "b/x.yaml",
        census([
          personal("email", 2),
          personal("who", 3, { type: "pd:City", name_says_type: false }),
        ]),
      );
      const run = spawnSync(
        "node",
        [
          SCRIPT,
          "--a",
          path.join(dir, "a"),
          "--b",
          path.join(dir, "b"),
          "--out-dir",
          path.join(dir, "out"),
        ],
        { encoding: "utf8" },
      );
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("a.ts T.who: differs on types");
      expect(
        fs.existsSync(path.join(dir, "out", "adjudication-key.yaml")),
      ).toBe(true);
      expect(
        fs.readFileSync(path.join(dir, "out", "adjudication.yaml"), "utf8"),
      ).not.toContain("model-one");
    });
  },
);
