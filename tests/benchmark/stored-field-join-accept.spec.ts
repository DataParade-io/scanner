import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import YAML from "yaml";

import {
  acceptPasses,
  parseDecisions,
  type DecisionFile,
} from "./stored-field-accept";
import {
  type FieldLabel,
  type StoredFieldCensus,
  checkCensusAgainstText,
  parseStoredFieldCensus,
  validateCensusStructure,
} from "./stored-field-census";
import { buildAdjudication, comparePasses } from "./stored-field-compare";
import {
  censusFileName,
  censusToYaml,
  joinChunkCensuses,
} from "./stored-field-join";

const TEXT = [
  "import models", // 1
  "class A:", // 2
  "    email = models.EmailField()", // 3
  "    owner = models.CharField()", // 4
  "    status = models.CharField()", // 5
  "class B:", // 6
  "    token = models.CharField()", // 7
  "    note = models.TextField()", // 8
  "    def save(self): pass", // 9
  "",
].join("\n");

function label(
  name: string,
  line: number,
  entity: string,
  extra: Partial<FieldLabel> = {},
): FieldLabel {
  return {
    id: `${entity}.${name}`,
    entity,
    name,
    line,
    state: "not_personal",
    rationale: `About ${name}.`,
    review_state: "proposed",
    proposed_by: "model-one",
    proposed_at: "2026-12-22",
    ...extra,
  };
}
const personal = (
  name: string,
  line: number,
  entity: string,
  extra: Partial<FieldLabel> = {},
) =>
  label(name, line, entity, {
    state: "personal",
    type: "pd:EmailAddress",
    settled_by: "name",
    name_says_type: true,
    ...extra,
  });

const chunkA = (): StoredFieldCensus => ({
  version: "stored-field-census/1",
  file_path: "m.py",
  completeness: "partial",
  partial_reason: "lines 1-5",
  entities: [{ name: "A", from: 2, to: 5 }],
  non_field: [
    { from: 1, to: 1, reason: "syntax" },
    { from: 2, to: 2, reason: "syntax" },
  ],
  fields: [
    personal("email", 3, "A"),
    personal("owner", 4, "A", {
      type: "pd:UID",
      settled_by: "reference",
      name_says_type: false,
    }),
    label("status", 5, "A"),
  ],
});
const chunkB = (): StoredFieldCensus => ({
  version: "stored-field-census/1",
  file_path: "m.py",
  completeness: "partial",
  partial_reason: "lines 6-9",
  entities: [{ name: "B", from: 6, to: 9 }],
  non_field: [
    { from: 6, to: 6, reason: "syntax" },
    { from: 9, to: 9, reason: "code_not_schema" },
  ],
  fields: [
    personal("token", 7, "B", {
      type: "dpx:AccessToken",
      settled_by: "write_site",
      name_says_type: true,
    }),
    label("note", 8, "B", {
      state: "possible",
      settled_by: "nothing",
      possible_types: ["pd:Name"],
      shape: "free_text_or_json",
    }),
  ],
});

describe("joinChunkCensuses", () => {
  it("joins two chunks of one file into one complete census that passes both validators", () => {
    const result = joinChunkCensuses([chunkB(), chunkA()], { text: TEXT });
    expect(result.problems).toEqual([]);
    const census = result.census!;
    expect(census.completeness).toBe("complete");
    expect(census.entities.map((e) => e.name)).toEqual(["A", "B"]);
    expect(census.fields.map((f) => f.id)).toEqual([
      "A.email",
      "A.owner",
      "A.status",
      "B.token",
      "B.note",
    ]);
    expect(validateCensusStructure(census)).toEqual([]);
    expect(checkCensusAgainstText(census, TEXT)).toEqual([]);
  });

  it("fails on a gap, naming the lines, when the text is given", () => {
    const b = chunkB();
    b.entities = [{ name: "B", from: 6, to: 8 }];
    b.non_field = [{ from: 6, to: 6, reason: "syntax" }];
    const result = joinChunkCensuses([chunkA(), b], { text: TEXT });
    expect(result.census).toBeUndefined();
    expect(result.problems.join("\n")).toMatch(
      /not accounted for by any chunk \(a gap\)/,
    );
    expect(result.problems.join("\n")).toContain("9");
  });

  it("fails on chunks that overlap", () => {
    const b = chunkB();
    b.entities = [{ name: "B", from: 5, to: 9 }];
    const result = joinChunkCensuses([chunkA(), b], { text: TEXT });
    expect(result.problems.join("\n")).toMatch(
      /chunk 1 \(entity 'A', lines 2-5\) and chunk 2 \(entity 'B', lines 5-9\) overlap on lines 5-5/,
    );
    expect(result.census).toBeUndefined();
  });

  it("fails when a non_field range of one chunk lies inside the entity of another", () => {
    const a = chunkA();
    a.non_field.push({ from: 7, to: 7, reason: "comment" });
    const result = joinChunkCensuses([a, chunkB()]);
    expect(result.problems.join("\n")).toMatch(
      /non_field range \(comment\), lines 7-7\) and chunk 2 \(entity 'B'/,
    );
  });

  it("fails on a duplicate id, on the same field twice, and on chunks of different files", () => {
    const b = chunkB();
    b.fields[0]!.id = "A.email";
    expect(joinChunkCensuses([chunkA(), b]).problems.join("\n")).toContain(
      "field id 'A.email' is in chunk 1 and in chunk 2",
    );
    const c = chunkB();
    c.fields.push(label("email", 8, "A"));
    expect(joinChunkCensuses([chunkA(), c]).problems.join("\n")).toContain(
      "field 'A.email' is in chunk 1 and in chunk 2",
    );
    const d = chunkB();
    d.file_path = "other.py";
    expect(joinChunkCensuses([chunkA(), d]).problems[0]).toContain(
      "different files",
    );
  });

  it("writes YAML that parses back to the same census", () => {
    const census = joinChunkCensuses([chunkA(), chunkB()], {
      text: TEXT,
    }).census!;
    const back = parseStoredFieldCensus(
      YAML.parse(censusToYaml(census)),
      "m.yaml",
    );
    expect(back).toEqual(census);
  });
});

describe("a placeholder census", () => {
  const placeholder = {
    version: "stored-field-census/1",
    file_path: "m.py",
    completeness: "partial",
    partial_reason: "Not labelled yet.",
    entities: [],
    non_field: [],
    fields: [],
  };
  it("is a partial census with no entities and no fields, and passes the validator", () => {
    const census = parseStoredFieldCensus(placeholder, "p.yaml");
    expect(validateCensusStructure(census)).toEqual([]);
    expect(checkCensusAgainstText(census, TEXT)).toEqual([]);
  });
  it("is refused for a complete census, and with fields", () => {
    expect(() =>
      parseStoredFieldCensus(
        { ...placeholder, completeness: "complete" },
        "p.yaml",
      ),
    ).toThrow(/non-empty list/);
    expect(() =>
      parseStoredFieldCensus(
        { ...placeholder, non_field: [{ from: 1, to: 1, reason: "syntax" }] },
        "p.yaml",
      ),
    ).toThrow(/cannot hold fields/);
  });
});

describe("acceptPasses", () => {
  const complete = (
    fields: FieldLabel[],
    proposer: string,
  ): StoredFieldCensus => ({
    version: "stored-field-census/1",
    file_path: "m.py",
    completeness: "complete",
    entities: [
      { name: "A", from: 2, to: 5 },
      { name: "B", from: 6, to: 9 },
    ],
    non_field: [
      { from: 1, to: 2, reason: "syntax" },
      { from: 6, to: 6, reason: "syntax" },
      { from: 9, to: 9, reason: "code_not_schema" },
    ],
    fields: fields.map((f) => ({ ...f, proposed_by: proposer })),
  });
  const base = () => [
    personal("email", 3, "A"),
    personal("owner", 4, "A", {
      type: "pd:UID",
      settled_by: "reference",
      name_says_type: false,
    }),
    label("status", 5, "A"),
    personal("token", 7, "B", {
      type: "dpx:AccessToken",
      settled_by: "write_site",
      name_says_type: true,
    }),
    label("note", 8, "B", {
      state: "possible",
      settled_by: "nothing",
      possible_types: ["pd:Name"],
    }),
  ];
  const passA = complete(base(), "model-one");
  const bFields = base();
  bFields[1] = { ...bFields[1]!, settled_by: "validator_or_type" }; // differs on settled_by only: agreed
  bFields[3] = { ...bFields[3]!, type: "pd:UID", name_says_type: false }; // dispute
  const passB = complete(bFields, "model-two");
  const comparison = comparePasses([passA], [passB]);
  const { key } = buildAdjudication(comparison, { seed: "t" });
  const decisions = (extra: DecisionFile["decisions"]): DecisionFile => ({
    version: "stored-field-decisions/1",
    run: "run-1",
    adjudicated_by: "model-judge",
    date: "2026-12-23",
    decisions: extra,
  });
  const text = (file: string) => (file === "m.py" ? TEXT : undefined);

  it("accepts agreed fields with both model names, and applies a decision to the disputed one", () => {
    const result = acceptPasses(
      [passA],
      [passB],
      comparison,
      key,
      decisions([
        {
          file: "m.py",
          entity: "B",
          name: "token",
          choose: "custom",
          label: { type: "dpx:AccessToken", name_says_type: true },
          note: "The write site generates the token.",
        },
        {
          file: "m.py",
          entity: "A",
          name: "owner",
          label: { settled_by: "reference" },
          note: "Picked by the adjudicator.",
        },
      ]),
      { sourceText: text },
    );
    expect(result.problems).toEqual([]);
    expect(result.summary).toMatchObject({
      files: 1,
      agreed: 3,
      adjudicated: 2,
      open: 0,
    });
    const fields = new Map(result.censuses[0]!.fields.map((f) => [f.name, f]));
    expect(fields.get("email")).toMatchObject({
      review_state: "accepted",
      provenance: {
        review_method: "two_pass_agreement",
        reviewed_by: "model-one, model-two",
        adjudicated_in_run: "run-1",
        reviewed_at: "2026-12-23",
      },
    });
    expect(fields.get("token")).toMatchObject({
      type: "dpx:AccessToken",
      provenance: {
        review_method: "two_pass_adjudication",
        reviewed_by: "model-judge",
        adjudication_note: "The write site generates the token.",
      },
    });
    expect(fields.get("owner")?.settled_by).toBe("reference");
    expect(result.censuses[0]!.completeness).toBe("complete");
  });

  it("keeps a field open as proposed, with the question in its rationale", () => {
    const result = acceptPasses(
      [passA],
      [passB],
      comparison,
      key,
      decisions([
        {
          file: "m.py",
          entity: "B",
          name: "token",
          choose: "open",
          question: "Does the guide cover a token of a service?",
        },
      ]),
    );
    expect(result.problems).toEqual([]);
    const token = result.censuses[0]!.fields.find((f) => f.name === "token")!;
    expect(token.review_state).toBe("proposed");
    expect(token.rationale).toBe(
      "Open question: Does the guide cover a token of a service?",
    );
    expect(token.provenance).toMatchObject({ outcome: "open" });
    expect(result.summary.open).toBe(1);
  });

  it("takes label A or B through the key, so the choice does not depend on which pass wrote which", () => {
    const side = key.disputes.find((d) => d.names.includes("token"))!.A;
    const labelA = side === "a" ? passA.fields[3]! : passB.fields[3]!;
    const result = acceptPasses(
      [passA],
      [passB],
      comparison,
      key,
      decisions([{ file: "m.py", name: "token", choose: "A" }]),
    );
    expect(
      result.censuses[0]!.fields.find((f) => f.name === "token")?.type,
    ).toBe(labelA.type);
  });

  it("reports a disputed field with no decision, and a decision that matches nothing", () => {
    const result = acceptPasses(
      [passA],
      [passB],
      comparison,
      key,
      decisions([{ file: "m.py", name: "nothing", choose: "custom" }]),
    );
    expect(result.problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          "no decision for 'B.token' (differs on types, name_says_type)",
        ),
        expect.stringContaining("decision for 'nothing' matches no field"),
      ]),
    );
  });

  it("adds a stored field that neither pass listed, taking its lines out of non_field", () => {
    const a = complete(
      base().filter((f) => f.name !== "status"),
      "model-one",
    );
    a.non_field.push({ from: 5, to: 5, reason: "no_stored_column" });
    const b = complete(
      base().filter((f) => f.name !== "status"),
      "model-two",
    );
    b.non_field.push({ from: 5, to: 5, reason: "no_stored_column" });
    b.fields[3] = {
      ...b.fields[3]!,
      type: "dpx:AccessToken",
      name_says_type: true,
    };
    const cmp = comparePasses([a], [b]);
    const result = acceptPasses(
      [a],
      [b],
      cmp,
      buildAdjudication(cmp).key,
      decisions([
        {
          file: "m.py",
          entity: "A",
          name: "status",
          choose: "add",
          label: {
            entity: "A",
            line: 5,
            state: "not_personal",
            rationale: "Choice list.",
          } as Partial<FieldLabel>,
        },
      ]),
      { sourceText: text },
    );
    expect(result.problems).toEqual([]);
    expect(result.summary.added).toBe(1);
    expect(
      result.censuses[0]!.non_field.some((r) => r.from <= 5 && r.to >= 5),
    ).toBe(false);
    expect(
      result.censuses[0]!.fields.find((f) => f.name === "status")?.provenance,
    ).toMatchObject({ outcome: "added" });
  });

  it("refuses a decisions file with an unknown choice or no question", () => {
    expect(() =>
      parseDecisions({
        version: "stored-field-decisions/1",
        run: "r",
        adjudicated_by: "m",
        date: "d",
        decisions: [{ file: "a", name: "b", choose: "maybe" }],
      }),
    ).toThrow(/choose must be one of/);
    expect(() =>
      parseDecisions({
        version: "stored-field-decisions/1",
        run: "r",
        adjudicated_by: "m",
        date: "d",
        decisions: [{ file: "a", name: "b", choose: "open" }],
      }),
    ).toThrow(/needs a question/);
  });
});

describe("accept: file names, omitted files, partial output", () => {
  const make = (file: string, proposer: string): StoredFieldCensus => ({
    version: "stored-field-census/1",
    file_path: file,
    completeness: "complete",
    entities: [{ name: "A", from: 2, to: 5 }],
    non_field: [{ from: 1, to: 2, reason: "syntax" }],
    fields: [
      { ...personal("email", 3, "A"), proposed_by: proposer },
      { ...label("status", 4, "A"), proposed_by: proposer },
    ],
  });
  const files = ["a/models.py", "b/models.py", "c/user.rb"];
  const passA = files.map((f) => make(f, "model-one"));
  const passB = files.map((f) => make(f, "model-two"));
  const comparison = comparePasses(passA, passB);
  const key = buildAdjudication(comparison).key;
  const file = (extra: DecisionFile["decisions"]): DecisionFile => ({
    version: "stored-field-decisions/1",
    run: "r",
    adjudicated_by: "judge",
    date: "2026-12-23",
    decisions: extra,
  });

  it("names a census file by the whole path of the source file, so equal base names stay apart", () => {
    expect(censusFileName("a/models.py")).toBe("a__models.py.yaml");
    expect(censusFileName("b/models.py")).toBe("b__models.py.yaml");
    expect(new Set(files.map(censusFileName)).size).toBe(3);
  });

  it("leaves a whole file out for a stated reason, with the decisions about its fields", () => {
    const result = acceptPasses(
      passA,
      passB,
      comparison,
      key,
      file([
        {
          file: "c/user.rb",
          omit_file: "The same table is labelled in a/models.py.",
          name: "",
        },
        {
          file: "c/user.rb",
          name: "email",
          label: { settled_by: "reference" },
        },
      ]),
    );
    expect(result.problems).toEqual([]);
    expect(result.censuses.map((c) => c.file_path)).toEqual([
      "a/models.py",
      "b/models.py",
    ]);
    expect(result.summary.omitted).toEqual([
      {
        file: "c/user.rb",
        reason: "The same table is labelled in a/models.py.",
      },
    ]);
  });

  it("parses an omit decision without a field name, and refuses one without a reason", () => {
    expect(() =>
      parseDecisions({
        version: "stored-field-decisions/1",
        run: "r",
        adjudicated_by: "m",
        date: "d",
        decisions: [{ file: "x.rb", omit_file: "Owned elsewhere." }],
      }),
    ).not.toThrow();
    expect(() =>
      parseDecisions({
        version: "stored-field-decisions/1",
        run: "r",
        adjudicated_by: "m",
        date: "d",
        decisions: [{ file: "x.rb", omit_file: "" }],
      }),
    ).toThrow(/needs a reason/);
  });

  it("writes every census as partial for a stated reason", () => {
    const result = acceptPasses(passA, passB, comparison, key, file([]), {
      partialReason: "Migrations are not in the clone.",
    });
    expect(result.problems).toEqual([]);
    expect(
      result.censuses.every(
        (c) =>
          c.completeness === "partial" &&
          c.partial_reason === "Migrations are not in the clone.",
      ),
    ).toBe(true);
  });
});

const JOIN = path.join(
  __dirname,
  "../../dist/tests/benchmark/scripts/join-stored-field-chunks.js",
);
const ACCEPT = path.join(
  __dirname,
  "../../dist/tests/benchmark/scripts/accept-stored-field-passes.js",
);
(fs.existsSync(JOIN) && fs.existsSync(ACCEPT) ? describe : describe.skip)(
  "the join and accept commands",
  () => {
    it("joins chunk files from a folder and fails on an overlap", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-join-"));
      fs.mkdirSync(path.join(dir, "src"));
      fs.writeFileSync(path.join(dir, "src/m.py"), TEXT);
      fs.mkdirSync(path.join(dir, "chunks"));
      fs.writeFileSync(path.join(dir, "chunks/1.yaml"), censusToYaml(chunkA()));
      fs.writeFileSync(path.join(dir, "chunks/2.yaml"), censusToYaml(chunkB()));
      const ok = spawnSync(
        "node",
        [
          JOIN,
          "--chunks",
          path.join(dir, "chunks"),
          "--out-dir",
          path.join(dir, "out"),
          "--source",
          path.join(dir, "src"),
        ],
        { encoding: "utf8" },
      );
      expect(ok.status).toBe(0);
      expect(ok.stdout).toContain("2 chunk(s), 5 fields");
      expect(fs.existsSync(path.join(dir, "out/m.py.yaml"))).toBe(true);
      const bad = chunkB();
      bad.entities = [{ name: "B", from: 5, to: 9 }];
      fs.writeFileSync(path.join(dir, "chunks/2.yaml"), censusToYaml(bad));
      const failed = spawnSync(
        "node",
        [
          JOIN,
          "--chunks",
          path.join(dir, "chunks"),
          "--out-dir",
          path.join(dir, "out2"),
        ],
        { encoding: "utf8" },
      );
      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain("overlap on lines 5-5");
      expect(fs.existsSync(path.join(dir, "out2/m.py.yaml"))).toBe(false);
    });
  },
);
