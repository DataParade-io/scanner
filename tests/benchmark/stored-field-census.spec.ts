import fs from "fs";
import os from "os";
import path from "path";
import YAML from "yaml";

import { storedFieldMetrics } from "./history/record-run";
import {
  type FieldLabel,
  type NonFieldRange,
  type StoredFieldCensus,
  checkCensusAgainstText,
  checkCensusesAgainstClone,
  loadStoredFieldCensuses,
  parseStoredFieldCensus,
  validateCensusStructure,
} from "./stored-field-census";
import { buildStoredFieldMismatches } from "./stored-field-mismatches";
import {
  buildStoredFieldReport,
  renderStoredFieldReportMarkdown,
  ruleFiresOnName,
  scanStoredFields,
  scoreCensusesWithHits,
  toScannerFieldHits,
  unscorableCensusFiles,
  withoutTypeCensuses,
} from "./stored-field-report";
import {
  type ScannerFieldHit,
  hitNamesField,
  normaliseFieldName,
  scoreStoredFields,
  scoreTypeList,
  typesRelated,
} from "./stored-field-score";

// ---- small invented schemas ----

const TYPEORM = `import { Entity, Column, PrimaryGeneratedColumn } from "typeorm";

@Entity()
export class Subscriber {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  email: string;

  @Column()
  signedOffBy: string;

  @Column("text")
  summary: string;

  @Column()
  displayHandle: string;

  @Column({ type: "timestamp" })
  createdAt: Date;
}
`;

const DJANGO = `from django.db import models


class Profile(models.Model):
    user = models.ForeignKey("auth.User", on_delete=models.CASCADE)
    phone_number = models.CharField(max_length=32)
    assessor = models.CharField(max_length=120)
    remarks = models.TextField()
    status = models.CharField(max_length=10)

    def __str__(self):
        return self.status
`;

const SQL = `CREATE TABLE contacts (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  last_ip INET,
  first_name TEXT,
  last_name TEXT,
  label TEXT
);
`;

const JS_SCHEMA = `module.exports = {
  fields: {
    id: { type: "integer" },
    email: { type: "string" },
    city: { type: "string" },
    postal_code: { type: "string" },
    claimed_by: { type: "string" },
  },
};
`;

const FILES: Record<string, string> = {
  "src/subscriber.entity.ts": TYPEORM,
  "app/models.py": DJANGO,
  "db/schema.sql": SQL,
  "src/schema.js": JS_SCHEMA,
};

/** 1-based line of the first line that contains `needle`. */
function lineOf(text: string, needle: string): number {
  const index = text.split("\n").findIndex((l) => l.includes(needle));
  if (index < 0) throw new Error(`no line with '${needle}'`);
  return index + 1;
}

function label(
  overrides: Partial<FieldLabel> &
    Pick<FieldLabel, "id" | "name" | "line" | "state">,
): FieldLabel {
  return {
    entity: "E",
    rationale: "Read in the file.",
    review_state: "accepted",
    proposed_by: "test",
    proposed_at: "2026-12-22",
    ...overrides,
  };
}

/** A complete TypeORM census: every line accounted for. */
function typeormCensus(): StoredFieldCensus {
  const at = (needle: string) => lineOf(TYPEORM, needle);
  const total = TYPEORM.split("\n").length - 1;
  const field = (
    id: string,
    name: string,
    state: FieldLabel["state"],
    extra: Partial<FieldLabel>,
  ): FieldLabel =>
    label({
      id,
      name,
      state,
      entity: "Subscriber",
      line: at(`${name}:`),
      start_line: at(`${name}:`) - 1,
      ...extra,
    });
  return {
    version: "stored-field-census/1",
    file_path: "src/subscriber.entity.ts",
    completeness: "complete",
    entities: [{ name: "Subscriber", from: at("export class"), to: total }],
    non_field: [
      { from: 1, to: 1, reason: "syntax" },
      { from: at("@Entity"), to: at("export class"), reason: "syntax" },
      { from: total, to: total, reason: "syntax" },
    ],
    fields: [
      field("id", "id", "not_personal", {}),
      field("email", "email", "personal", {
        type: "pd:EmailAddress",
        settled_by: "name",
        name_says_type: true,
      }),
      field("signed", "signedOffBy", "personal", {
        type: "pd:EmailAddress",
        settled_by: "write_site",
        name_says_type: false,
      }),
      field("summary", "summary", "possible", {
        possible_types: ["pd:Name"],
        settled_by: "nothing",
        shape: "free_text_or_json",
      }),
      field("handle", "displayHandle", "not_personal", {}),
      field("created", "createdAt", "not_personal", {}),
    ],
  };
}

describe("parseStoredFieldCensus", () => {
  const doc = (fields: unknown[], extra: Record<string, unknown> = {}) => ({
    version: "stored-field-census/1",
    file_path: "a.ts",
    completeness: "complete",
    entities: [{ name: "E", from: 1, to: 9 }],
    fields,
    ...extra,
  });
  const raw = (overrides: Record<string, unknown> = {}) => ({
    id: "a",
    entity: "E",
    name: "email",
    line: 2,
    state: "personal",
    type: "pd:EmailAddress",
    settled_by: "name",
    name_says_type: true,
    rationale: "Holds an address.",
    review_state: "proposed",
    proposed_by: "test",
    proposed_at: "2026-12-22",
    ...overrides,
  });

  it("reads a field, with the exposed mark and provenance", () => {
    const census = parseStoredFieldCensus(
      doc([
        raw({
          exposed: true,
          provenance: { review_method: "full_read", reviewed_by: "x" },
        }),
      ]),
      "c.yaml",
    );
    expect(census.fields[0]).toMatchObject({
      id: "a",
      exposed: true,
      provenance: { review_method: "full_read" },
    });
  });

  it("fails on a missing required value", () => {
    for (const key of [
      "id",
      "entity",
      "name",
      "line",
      "state",
      "rationale",
      "review_state",
      "proposed_by",
      "proposed_at",
      "type",
      "settled_by",
      "name_says_type",
    ]) {
      const field: Record<string, unknown> = raw();
      delete field[key];
      expect(() => parseStoredFieldCensus(doc([field]), "c.yaml")).toThrow(
        new RegExp(key),
      );
    }
    expect(() =>
      parseStoredFieldCensus(
        { ...doc([raw()]), completeness: undefined },
        "c.yaml",
      ),
    ).toThrow(/completeness/);
  });

  it("fails on unknown keys, a bad state and mixed state and type", () => {
    expect(() =>
      parseStoredFieldCensus(doc([raw({ extra: 1 })]), "c.yaml"),
    ).toThrow(/unknown field 'extra'/);
    expect(() =>
      parseStoredFieldCensus(doc([raw({ state: "maybe" })]), "c.yaml"),
    ).toThrow(/expected one of/);
    expect(() =>
      parseStoredFieldCensus(doc([raw({ state: "not_personal" })]), "c.yaml"),
    ).toThrow(/has no type/);
    expect(() =>
      parseStoredFieldCensus(
        doc([raw({ possible_types: ["pd:Name"] })]),
        "c.yaml",
      ),
    ).toThrow(/only a possible field/);
    expect(() =>
      parseStoredFieldCensus(doc([raw({ exposed: "yes" })]), "c.yaml"),
    ).toThrow(/true or false/);
    expect(() =>
      parseStoredFieldCensus(doc([raw({ settled_by: "guess" })]), "c.yaml"),
    ).toThrow(/expected one of/);
  });

  it("lets a field that is not personal leave out the evidence class, and takes file-level defaults", () => {
    const census = parseStoredFieldCensus(
      doc(
        [
          {
            id: "a",
            entity: "E",
            name: "id",
            line: 2,
            state: "not_personal",
            rationale: "Key.",
          },
          {
            id: "b",
            entity: "E",
            name: "mail",
            line: 3,
            state: "possible",
            settled_by: "nothing",
            shape: "free_text_or_json",
            rationale: "Text.",
            proposed_by: "other",
          },
        ],
        {
          defaults: {
            review_state: "proposed",
            proposed_by: "test",
            proposed_at: "2026-12-22",
          },
        },
      ),
      "c.yaml",
    );
    expect(
      census.fields.map((f) => [f.review_state, f.proposed_by, f.shape]),
    ).toEqual([
      ["proposed", "test", undefined],
      ["proposed", "other", "free_text_or_json"],
    ]);
  });

  it("needs a note on a non_field range with reason other", () => {
    expect(() =>
      parseStoredFieldCensus(
        doc([raw()], { non_field: [{ from: 1, to: 1, reason: "other" }] }),
        "c.yaml",
      ),
    ).toThrow(/needs a note/);
  });
});

describe("validateCensusStructure", () => {
  it("accepts the complete TypeORM census", () => {
    expect(validateCensusStructure(typeormCensus())).toEqual([]);
  });

  it("fails on a duplicate id, a duplicate field and a field labelled twice on a line", () => {
    const census = typeormCensus();
    census.fields.push({ ...census.fields[1]!, id: "email" });
    census.fields.push({ ...census.fields[1]!, id: "email2", name: "EMAIL" });
    const problems = validateCensusStructure(census).join("\n");
    expect(problems).toMatch(/duplicate id/);
    expect(problems).toMatch(/duplicate field 'EMAIL'/);
  });

  it("fails on an unknown type", () => {
    const census = typeormCensus();
    census.fields[1]!.type = "pd:Emial";
    census.fields[3]!.possible_types = ["pd:Nope"];
    const problems = validateCensusStructure(census).join("\n");
    expect(problems).toMatch(/unknown type 'pd:Emial'/);
    expect(problems).toMatch(/unknown type 'pd:Nope' in possible_types/);
  });

  it("fails on an unlisted entity, a line outside its entity and a field inside a non_field range", () => {
    const census = typeormCensus();
    census.fields[1]!.entity = "Other";
    census.fields[2]!.line = 1;
    census.non_field.push({
      from: census.fields[4]!.line,
      to: census.fields[4]!.line,
      reason: "other",
      note: "wrong",
    } as NonFieldRange);
    const problems = validateCensusStructure(census).join("\n");
    expect(problems).toMatch(/entity 'Other' is not listed/);
    expect(problems).toMatch(/line 1 is outside entity 'Subscriber'/);
    expect(problems).toMatch(/overlap the non_field range/);
  });

  it("needs partial_reason for a partial census and forbids it for a complete one", () => {
    const census = typeormCensus();
    census.completeness = "partial";
    expect(validateCensusStructure(census).join()).toMatch(
      /needs partial_reason/,
    );
    census.completeness = "complete";
    census.partial_reason = "x";
    expect(validateCensusStructure(census).join()).toMatch(/no partial_reason/);
  });
});

describe("checkCensusAgainstText", () => {
  it("accepts a census that accounts for every line", () => {
    expect(checkCensusAgainstText(typeormCensus(), TYPEORM)).toEqual([]);
  });

  it("finds a missing field as a line nobody accounts for, by number and not by text", () => {
    const census = typeormCensus();
    census.fields = census.fields.filter((f) => f.id !== "summary");
    const problems = checkCensusAgainstText(census, TYPEORM);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      `${lineOf(TYPEORM, "summary:") - 1}-${lineOf(TYPEORM, "summary:")}`,
    );
    expect(problems[0]).not.toContain("summary: string");
  });

  it("fails when the name is not on its line, or a line is past the end", () => {
    const census = typeormCensus();
    census.fields[1]!.line = lineOf(TYPEORM, "summary:");
    census.fields[2]!.end_line = 400;
    const problems = checkCensusAgainstText(census, TYPEORM).join("\n");
    expect(problems).toMatch(/name 'email' is not on line/);
    expect(problems).toMatch(/past the end/);
  });

  it("tells a complete census from a partial one: a partial census accounts only for its entities", () => {
    const partial = typeormCensus();
    partial.completeness = "partial";
    partial.partial_reason = "Only the class body.";
    partial.non_field = [
      {
        from: partial.entities[0]!.from,
        to: partial.entities[0]!.from,
        reason: "syntax",
      },
    ];
    // The import, the decorator and the closing brace lie outside or inside the entity; the closing brace is inside.
    expect(checkCensusAgainstText(partial, TYPEORM).join()).toMatch(
      /not accounted for/,
    );
    partial.entities[0]!.to = partial.entities[0]!.to - 1;
    expect(checkCensusAgainstText(partial, TYPEORM)).toEqual([]);
    const complete = {
      ...partial,
      completeness: "complete" as const,
      partial_reason: undefined,
    };
    expect(checkCensusAgainstText(complete, TYPEORM).join()).toMatch(
      /not accounted for/,
    );
  });

  it("ignores blank lines and tolerates Windows line ends", () => {
    expect(
      checkCensusAgainstText(typeormCensus(), TYPEORM.replace(/\n/g, "\r\n")),
    ).toEqual([]);
  });
});

describe("loadStoredFieldCensuses", () => {
  const withDir = (files: Record<string, unknown>): string => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-packet-"));
    fs.mkdirSync(path.join(repoDir, "annotations", "stored-fields"), {
      recursive: true,
    });
    for (const [name, doc] of Object.entries(files))
      fs.writeFileSync(
        path.join(repoDir, "annotations", "stored-fields", name),
        YAML.stringify(doc),
      );
    return repoDir;
  };

  it("loads every census file and checks them against the clone", () => {
    const clone = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-clone-"));
    fs.mkdirSync(path.join(clone, "src"), { recursive: true });
    fs.writeFileSync(path.join(clone, "src/subscriber.entity.ts"), TYPEORM);
    const repoDir = withDir({ "member.yaml": typeormCensus() });
    const loaded = loadStoredFieldCensuses(repoDir);
    expect(loaded).toHaveLength(1);
    expect(checkCensusesAgainstClone(loaded, clone)).toEqual([]);
    expect(
      checkCensusesAgainstClone(
        loaded,
        fs.mkdtempSync(path.join(os.tmpdir(), "sfc-empty-")),
      ),
    ).toEqual(["src/subscriber.entity.ts: is not in the clone"]);
  });

  it("fails on a second census for one file and on a structural problem", () => {
    expect(() =>
      loadStoredFieldCensuses(
        withDir({ "a.yaml": typeormCensus(), "b.yaml": typeormCensus() }),
      ),
    ).toThrow(/a second census/);
    const bad = typeormCensus();
    bad.fields[1]!.type = "pd:Nope";
    expect(() => loadStoredFieldCensuses(withDir({ "a.yaml": bad }))).toThrow(
      /unknown type/,
    );
  });

  it("returns nothing for a packet with no census", () => {
    expect(
      loadStoredFieldCensuses(
        fs.mkdtempSync(path.join(os.tmpdir(), "sfc-none-")),
      ),
    ).toEqual([]);
  });
});

// ---- scoring ----

const FILE = "src/subscriber.entity.ts";
/** A hit on `line` (to `endLine`). `names` and `token` say what the scanner matched; with neither the hit names no field. */
const hit = (
  line: number,
  type: string,
  names: string[] = [],
  endLine = line,
  filePath = FILE,
  token?: string,
): ScannerFieldHit => ({
  filePath,
  startLine: line,
  endLine,
  type,
  names,
  ...(token ? { token } : {}),
});
const L = (needle: string) => lineOf(TYPEORM, needle);

describe("names and types", () => {
  it("normalises field names and relates a concept to its ancestors and descendants only", () => {
    expect(normaliseFieldName("entered_by")).toBe(
      normaliseFieldName("enteredBy"),
    );
    expect(typesRelated("pd:Name", "pd:Name")).toBe(true);
    expect(typesRelated("pd:Name", "dpx:FirstName")).toBe(true);
    expect(typesRelated("dpx:FirstName", "pd:Name")).toBe(true);
    expect(typesRelated("pd:City", "pd:Name")).toBe(false);
  });
});

describe("a hit that names the field, and a hit elsewhere on its lines", () => {
  const field = label({
    id: "f",
    name: "handler",
    line: 5,
    state: "personal",
    type: "pd:EmailAddress",
  });

  it("names the field by a column or key the hit gives, by the word it matched, or by the rule firing on the name", () => {
    expect(hitNamesField(hit(5, "pd:EmailAddress", ["handler"]), field)).toBe(
      true,
    );
    expect(
      hitNamesField(hit(5, "pd:EmailAddress", [], 5, FILE, "handler"), field),
    ).toBe(true);
    const compound = label({
      id: "c",
      name: "user_email",
      line: 5,
      state: "personal",
      type: "pd:EmailAddress",
    });
    expect(
      hitNamesField(hit(5, "pd:EmailAddress", [], 5, FILE, "email"), compound),
    ).toBe(true);
    const camel = label({
      id: "c",
      name: "signedOffBy",
      line: 5,
      state: "personal",
      type: "pd:EmailAddress",
    });
    expect(
      hitNamesField(
        hit(5, "pd:EmailAddress", [], 5, FILE, "signedoffby"),
        camel,
      ),
    ).toBe(true);
    expect(
      hitNamesField(hit(5, "pd:EmailAddress", [], 5, FILE, "off_by"), camel),
    ).toBe(true);
    expect(hitNamesField(hit(5, "pd:EmailAddress"), field, () => true)).toBe(
      true,
    );
  });

  it("matches whole words of the field name: a word that only contains the name, or part of a word of it, does not name the field", () => {
    const plain = label({
      id: "n",
      name: "name",
      line: 5,
      state: "personal",
      type: "pd:Name",
    });
    expect(
      hitNamesField(hit(5, "pd:Name", [], 5, FILE, "display_name"), plain),
    ).toBe(false);
    expect(
      hitNamesField(hit(5, "pd:Name", [], 5, FILE, "displayName"), plain),
    ).toBe(false);
    expect(hitNamesField(hit(5, "pd:Name", [], 5, FILE, "name"), plain)).toBe(
      true,
    );
    const email = label({
      id: "e",
      name: "email",
      line: 5,
      state: "personal",
      type: "pd:EmailAddress",
    });
    expect(
      hitNamesField(
        hit(5, "pd:EmailAddress", [], 5, FILE, "email_address"),
        email,
      ),
    ).toBe(false);
    expect(
      hitNamesField(hit(5, "pd:EmailAddress", [], 5, FILE, "mail"), email),
    ).toBe(false);
    const display = label({
      id: "d",
      name: "display_name",
      line: 5,
      state: "personal",
      type: "pd:Name",
    });
    expect(hitNamesField(hit(5, "pd:Name", [], 5, FILE, "name"), display)).toBe(
      true,
    );
  });

  it("matches whole words of the field name: a word that only contains the name, or part of a word of it, does not name the field", () => {
    const plain = label({
      id: "n",
      name: "name",
      line: 5,
      state: "personal",
      type: "pd:Name",
    });
    expect(
      hitNamesField(hit(5, "pd:Name", [], 5, FILE, "display_name"), plain),
    ).toBe(false);
    expect(
      hitNamesField(hit(5, "pd:Name", [], 5, FILE, "displayName"), plain),
    ).toBe(false);
    expect(hitNamesField(hit(5, "pd:Name", [], 5, FILE, "name"), plain)).toBe(
      true,
    );
    const email = label({
      id: "e",
      name: "email",
      line: 5,
      state: "personal",
      type: "pd:EmailAddress",
    });
    expect(
      hitNamesField(
        hit(5, "pd:EmailAddress", [], 5, FILE, "email_address"),
        email,
      ),
    ).toBe(false);
    expect(
      hitNamesField(hit(5, "pd:EmailAddress", [], 5, FILE, "mail"), email),
    ).toBe(false);
    const display = label({
      id: "d",
      name: "display_name",
      line: 5,
      state: "personal",
      type: "pd:Name",
    });
    expect(hitNamesField(hit(5, "pd:Name", [], 5, FILE, "name"), display)).toBe(
      true,
    );
  });

  it("does not name the field for a word on the line that is not in its name", () => {
    expect(hitNamesField(hit(5, "pd:EmailAddress"), field)).toBe(false);
    expect(
      hitNamesField(
        hit(5, "pd:EmailAddress", [], 5, FILE, "validate_email"),
        field,
      ),
    ).toBe(false);
    expect(
      hitNamesField(hit(5, "pd:EmailAddress", [], 5, FILE, "id"), {
        ...field,
        name: "id",
      }),
    ).toBe(false);
    expect(ruleFiresOnName("pd:EmailAddress", "user_email")).toBe(true);
    expect(ruleFiresOnName("pd:EmailAddress", "handler")).toBe(false);
  });

  it.each([
    ["a help text", "pd:EmailAddress", undefined],
    ["a comment option", "pd:EmailAddress", undefined],
    ["a validator", "pd:EmailAddress", "validate_email"],
    ["a typed alias", "pd:EmailAddress", "EmailAddress"],
  ])(
    "does not count %s on a role-named field as found, and reports it apart",
    (_what, type, token) => {
      const census = typeormCensus();
      const line = L("signedOffBy:");
      const score = scoreStoredFields(
        [census],
        [hit(line - 1, type, [], line, FILE, token)],
      );
      const outcome = score.outcomes.find((o) => o.id === "signed")!;
      expect(outcome.result).toBe("elsewhere");
      expect(outcome.elsewhere_types).toEqual(["pd:EmailAddress"]);
      expect(outcome.elsewhere_matches).toBe(true);
      expect(score.recall.all.withExposed).toMatchObject({
        fields: 2,
        found: 0,
        foundElsewhere: 1,
        recall: 0,
        recallIncludingElsewhere: 0.5,
      });
      expect(score.recall["name_says_type.false"].withExposed).toMatchObject({
        fields: 1,
        found: 0,
        foundElsewhere: 1,
      });
    },
  );

  it("shows a wrong type that names the field, apart from a miss", () => {
    const score = scoreStoredFields(
      [typeormCensus()],
      [hit(L("email:"), "pd:City", ["email"])],
    );
    expect(score.outcomes.find((o) => o.id === "email")?.result).toBe(
      "other_type",
    );
    expect(score.recall.all.withExposed).toMatchObject({
      found: 0,
      wrongType: 1,
    });
  });

  it("does not flag a field marked not personal for a hit elsewhere on its lines, but reports it", () => {
    const score = scoreStoredFields(
      [typeormCensus()],
      [hit(L("displayHandle:"), "pd:Username")],
    );
    expect(score.notPersonal.withExposed).toMatchObject({
      fields: 3,
      flagged: 0,
      flaggedElsewhere: 1,
      precision: 1,
    });
    const named = scoreStoredFields(
      [typeormCensus()],
      [hit(L("displayHandle:"), "pd:Username", ["displayhandle"])],
    );
    expect(named.notPersonal.withExposed).toMatchObject({
      flagged: 1,
      flaggedElsewhere: 0,
      precision: 2 / 3,
    });
  });
});

describe("scoreStoredFields", () => {
  it("shows a missed role-named field even when its type is found elsewhere in the file", () => {
    const hits = [
      hit(L("email:"), "pd:EmailAddress", ["email"]),
      hit(L("createdAt:") + 5, "pd:EmailAddress"),
    ];
    const score = scoreStoredFields([typeormCensus()], hits);
    expect(score.recall["name_says_type.true"].withExposed).toMatchObject({
      fields: 1,
      found: 1,
      recall: 1,
    });
    expect(score.recall["name_says_type.false"].withExposed).toMatchObject({
      fields: 1,
      found: 0,
      recall: 0,
    });
    expect(score.recall.all.withExposed).toMatchObject({
      fields: 2,
      found: 1,
      recall: 0.5,
    });
    expect(score.hitsOutsideFields).toBe(1);
  });

  it("reports recall by what settled the label, apart from whether the name says the type", () => {
    const census = typeormCensus();
    census.fields[1]!.settled_by = "reference";
    census.fields[2]!.settled_by = "reference";
    const score = scoreStoredFields(
      [census],
      [hit(L("email:"), "pd:EmailAddress", ["email"])],
    );
    expect(score.recall["settled_by.reference"].withExposed).toMatchObject({
      fields: 2,
      found: 1,
    });
    expect(score.recall["name_says_type.true"].withExposed).toMatchObject({
      fields: 1,
      found: 1,
    });
    expect(score.recall["name_says_type.false"].withExposed).toMatchObject({
      fields: 1,
      found: 0,
    });
    expect(score.recall["settled_by.name"].withExposed.fields).toBe(0);
  });

  it("credits a hit on a multi-line declaration only when it overlaps the line that holds the field's name", () => {
    const line = L("signedOffBy:");
    const onDecorator = scoreStoredFields(
      [typeormCensus()],
      [hit(line - 1, "pd:EmailAddress", ["signedoffby"])],
    );
    const outcome = onDecorator.outcomes.find((o) => o.id === "signed")!;
    expect(outcome.result).toBe("elsewhere");
    expect(outcome.elsewhere_types).toEqual(["pd:EmailAddress"]);
    const acrossName = scoreStoredFields(
      [typeormCensus()],
      [hit(line - 1, "pd:EmailAddress", ["signedoffby"], line)],
    );
    expect(acrossName.outcomes.find((o) => o.id === "signed")?.result).toBe(
      "exact",
    );
  });

  it("counts a related type as found, and an unrelated type as a wrong type", () => {
    const census = typeormCensus();
    census.fields[1]!.type = "pd:Name";
    census.fields[2]!.type = "pd:Name";
    const score = scoreStoredFields(
      [census],
      [
        hit(L("email:"), "dpx:FirstName", ["email"]),
        hit(L("signedOffBy:"), "pd:City", ["signedoffby"]),
      ],
    );
    expect(score.outcomes.find((o) => o.id === "email")?.result).toBe(
      "related",
    );
    expect(score.outcomes.find((o) => o.id === "signed")?.result).toBe(
      "other_type",
    );
    expect(score.recall.all.withExposed).toMatchObject({
      found: 1,
      wrongType: 1,
      recall: 0.5,
    });
  });

  it("reports a field with several known types as partly found when the hits give some of them, and found when they give all", () => {
    const census = typeormCensus();
    delete census.fields[1]!.type;
    census.fields[1]!.types = ["pd:EmailAddress", "pd:TelephoneNumber"];
    const some = scoreStoredFields(
      [census],
      [hit(L("email:"), "pd:EmailAddress", ["email"])],
    );
    expect(some.outcomes.find((o) => o.id === "email")?.result).toBe("partial");
    expect(some.recall.all.withExposed).toMatchObject({ found: 0, partial: 1 });
    expect(some.recall.multi_type.withExposed).toMatchObject({
      fields: 1,
      found: 0,
      partial: 1,
    });
    const all = scoreStoredFields(
      [census],
      [
        hit(L("email:"), "pd:EmailAddress", ["email"]),
        hit(L("email:"), "pd:TelephoneNumber", ["email"]),
      ],
    );
    expect(all.outcomes.find((o) => o.id === "email")?.result).toBe("exact");
    expect(all.recall.multi_type.withExposed).toMatchObject({
      found: 1,
      partial: 0,
    });
  });

  it("reports mixed fields and fields declared in a comment apart", () => {
    const census = typeormCensus();
    census.fields[2]!.mixed = true;
    census.fields[1]!.in_comment = true;
    const score = scoreStoredFields(
      [census],
      [hit(L("signedOffBy:"), "pd:EmailAddress", ["signedoffby"])],
    );
    expect(score.recall.mixed.withExposed).toMatchObject({
      fields: 1,
      found: 1,
    });
    expect(score.recall.in_comment.withExposed).toMatchObject({
      fields: 1,
      found: 0,
    });
  });

  it("ties a relation property to its column through also: a hit on the property lines belongs to the column", () => {
    const census = typeormCensus();
    const line = L("createdAt:");
    census.fields[2]!.also = [{ name: "signedProperty", line: line + 3 }];
    const score = scoreStoredFields(
      [census],
      [hit(line + 3, "pd:EmailAddress", [], line + 3, FILE, "signedProperty")],
    );
    expect(score.outcomes.find((o) => o.id === "signed")?.result).toBe("exact");
  });

  it("reports recall with and without exposed labels", () => {
    const census = typeormCensus();
    census.fields[1]!.exposed = true;
    const score = scoreStoredFields(
      [census],
      [hit(L("email:"), "pd:EmailAddress", ["email"])],
    );
    expect(score.recall["name_says_type.true"].withExposed).toMatchObject({
      fields: 1,
      found: 1,
    });
    expect(score.recall["name_says_type.true"].withoutExposed).toMatchObject({
      fields: 0,
      found: 0,
      recall: null,
    });
    expect(score.recall.all.withoutExposed).toMatchObject({
      fields: 1,
      found: 0,
      recall: 0,
    });
  });

  it("scores precision on fields marked not personal and counts person attributes apart", () => {
    const census = typeormCensus();
    census.fields[4]!.person_attribute = true;
    census.fields[4]!.settled_by = "name";
    census.fields[4]!.exposed = true;
    const score = scoreStoredFields(
      [census],
      [hit(L("displayHandle:"), "pd:Username", ["displayhandle"])],
    );
    expect(score.notPersonal.withExposed).toMatchObject({
      fields: 3,
      flagged: 1,
      precision: 2 / 3,
    });
    expect(score.notPersonal.withoutExposed).toMatchObject({
      fields: 2,
      flagged: 0,
      precision: 1,
    });
    expect(score.notPersonal.by.person_attribute).toMatchObject({
      fields: 1,
      flagged: 1,
      precision: 0,
    });
    expect(score.notPersonal.by["settled_by.name"]).toMatchObject({
      fields: 1,
      flagged: 1,
    });
  });

  it("reports possible fields apart and never counts them as found", () => {
    const score = scoreStoredFields(
      [typeormCensus()],
      [hit(L("summary:"), "pd:Name", ["summary"])],
    );
    expect(score.possible).toMatchObject({
      fields: 1,
      classifiedByScanner: 1,
      elsewhereOnly: 0,
    });
    expect(score.possible.by["shape.free_text_or_json"]).toEqual({
      fields: 1,
      classifiedByScanner: 1,
    });
    expect(score.recall["shape.free_text_or_json"].withExposed.fields).toBe(0);
    expect(score.recall.all.withExposed.fields).toBe(2);
    expect(score.notPersonal.withExposed.fields).toBe(3);
  });

  it("counts only the review states asked for, and ignores a rejected field when attributing", () => {
    const census = typeormCensus();
    census.fields[1]!.review_state = "proposed";
    census.fields[2]!.review_state = "rejected";
    const hits = [hit(L("email:"), "pd:EmailAddress", ["email"])];
    expect(
      scoreStoredFields([census], hits).recall.all.withExposed.fields,
    ).toBe(1);
    expect(
      scoreStoredFields([census], hits, { reviewStates: ["accepted"] }).recall
        .all.withExposed.fields,
    ).toBe(0);
  });

  it("splits a hit that spans several fields by name, and counts it ambiguous when it names none", () => {
    const census = typeormCensus();
    const from = L("email:") - 1;
    const to = L("signedOffBy:");
    const named = scoreStoredFields(
      [census],
      [hit(from, "pd:EmailAddress", ["signedoffby"], to)],
    );
    expect(named.outcomes.find((o) => o.id === "signed")?.result).toBe("exact");
    expect(named.outcomes.find((o) => o.id === "email")?.result).toBe("none");
    const unnamed = scoreStoredFields(
      [census],
      [hit(from, "pd:EmailAddress", [], to)],
    );
    expect(unnamed.outcomes.find((o) => o.id === "signed")?.result).toBe(
      "none",
    );
    expect(unnamed.ambiguousHits).toBe(1);
  });

  it("ignores hits of other files and totals complete and partial censuses", () => {
    const partial = {
      ...typeormCensus(),
      file_path: "other.ts",
      completeness: "partial" as const,
      partial_reason: "x",
    };
    const score = scoreStoredFields(
      [typeormCensus(), partial],
      [hit(L("email:"), "pd:EmailAddress", ["email"])],
    );
    expect(score.censuses).toEqual({ complete: 1, partial: 1 });
    expect(score.recallCompleteOnly).toMatchObject({ fields: 2, found: 1 });
    expect(score.recall.all.withExposed).toMatchObject({ fields: 4, found: 1 });
  });
});

describe("files the scanner cannot hit", () => {
  const sqlCensus = (): StoredFieldCensus => ({
    version: "stored-field-census/1",
    file_path: "db/schema.sql",
    completeness: "complete",
    entities: [{ name: "contacts", from: 1, to: 8 }],
    non_field: [
      { from: 1, to: 1, reason: "syntax" },
      { from: 8, to: 8, reason: "syntax" },
    ],
    fields: [
      label({
        id: "id",
        name: "id",
        entity: "contacts",
        line: 2,
        state: "not_personal",
      }),
      label({
        id: "email",
        name: "email",
        entity: "contacts",
        line: 3,
        state: "personal",
        type: "pd:EmailAddress",
        settled_by: "name",
        name_says_type: true,
      }),
      label({
        id: "ip",
        name: "last_ip",
        entity: "contacts",
        line: 4,
        state: "personal",
        type: "pd:IPAddress",
        settled_by: "validator_or_type",
        name_says_type: true,
      }),
    ],
  });

  it("reports a census of an .sql file, a file outside the scope and a file not ingested as not scored, with the reason, never as zero recall", () => {
    const outside = { ...typeormCensus(), file_path: "vendor/x.ts" };
    const missing = { ...typeormCensus(), file_path: "src/skipped.ts" };
    const censuses = [typeormCensus(), sqlCensus(), outside, missing];
    const ingested = new Set([
      "src/subscriber.entity.ts",
      "db/schema.sql",
      "vendor/x.ts",
    ]);
    const reasons = unscorableCensusFiles(
      censuses,
      { ingested },
      (file) => !file.startsWith("vendor/"),
    );
    expect([...reasons]).toEqual([
      ["db/schema.sql", "sql_catalog_only"],
      ["vendor/x.ts", "outside_manifest_scope"],
      ["src/skipped.ts", "not_ingested"],
    ]);
    const score = scoreStoredFields(
      censuses,
      [hit(L("email:"), "pd:EmailAddress", ["email"])],
      { notScored: reasons },
    );
    expect(score.recall.all.withExposed).toMatchObject({
      fields: 2,
      found: 1,
      recall: 0.5,
    });
    expect(score.notScored).toEqual({
      fields: 3 + 6 + 6,
      files: 3,
      byReason: {
        sql_catalog_only: { files: 1, fields: 3 },
        outside_manifest_scope: { files: 1, fields: 6 },
        not_ingested: { files: 1, fields: 6 },
      },
    });
    const sqlOutcomes = score.outcomes.filter(
      (o) => o.census === "db/schema.sql",
    );
    expect(sqlOutcomes).toHaveLength(3);
    expect(
      sqlOutcomes.every(
        (o) => !o.scored && o.not_scored_reason === "sql_catalog_only",
      ),
    ).toBe(true);
    expect(score.notPersonal.withExposed.fields).toBe(3);
    const markdown = renderStoredFieldReportMarkdown(
      buildStoredFieldReport(
        [
          {
            repoKey: "d",
            commit: "c",
            ...scoreCensusesWithHits(censuses, [], { notScored: reasons }),
          },
        ],
        ["proposed"],
      ),
    );
    expect(markdown).toContain("sql_catalog_only: 1 files, 3 fields");
    expect(markdown).toContain("not scored (sql_catalog_only)");
  });
});

describe("the labeller's name_says_type beside the scanner's rule", () => {
  it("records whether the rule fires on the name of each personal field and counts the agreement", () => {
    const fires = (type: string, name: string) =>
      type === "pd:EmailAddress" && name === "email";
    const score = scoreStoredFields([typeormCensus()], [], {
      nameFires: fires,
    });
    const byId = (id: string) => score.outcomes.find((o) => o.id === id)!;
    expect(byId("email").rule_fires_on_name).toBe(true);
    expect(byId("signed").rule_fires_on_name).toBe(false);
    expect(byId("handle").rule_fires_on_name).toBeUndefined();
    expect(score.nameSays).toEqual({
      fields: 2,
      bothTrue: 1,
      bothFalse: 1,
      labellerOnly: 0,
      ruleOnly: 0,
      agreement: 1,
    });
    const disagree = scoreStoredFields([typeormCensus()], [], {
      nameFires: () => true,
    });
    expect(disagree.nameSays).toMatchObject({
      fields: 2,
      bothTrue: 1,
      ruleOnly: 1,
      agreement: 0.5,
    });
    expect(scoreStoredFields([typeormCensus()], []).nameSays).toMatchObject({
      fields: 0,
      agreement: null,
    });
  });

  it("appears in the report and in the run metrics", () => {
    const rows = [
      {
        repoKey: "d",
        commit: "c",
        ...scoreCensusesWithHits([typeormCensus()], [], {
          nameFires: () => false,
        }),
      },
    ];
    const report = buildStoredFieldReport(rows, ["proposed"]);
    expect(report.totals.nameSays).toMatchObject({
      fields: 2,
      labellerOnly: 1,
    });
    expect(renderStoredFieldReportMarkdown(report)).toContain(
      "Labeller yes, scanner rule does not fire on the name: 1",
    );
    expect(storedFieldMetrics(report)).toMatchObject({
      name_says_type_rule_accuracy: 0.5,
      name_says_type_labeller_only: 1,
    });
  });
});

describe("scoreTypeList", () => {
  it("counts a listed type as held, undetermined (only a possible field could hold it) or not held", () => {
    const fields = typeormCensus().fields;
    const score = scoreTypeList(
      ["pd:EmailAddress", "pd:EmailAddress", "pd:Name", "pd:City"],
      fields,
    );
    expect(score.listed).toEqual(["pd:City", "pd:EmailAddress", "pd:Name"]);
    expect(score.held).toEqual(["pd:EmailAddress"]);
    expect(score.undetermined).toEqual(["pd:Name"]);
    expect(score.notHeld).toEqual(["pd:City"]);
    expect(score.precision).toBeCloseTo(1 / 3);
    expect(score.precisionExcludingUndetermined).toBe(0.5);
    expect(scoreTypeList([], fields).precision).toBeNull();
  });

  it("holds every type of a field with several types", () => {
    const fields = [
      label({
        id: "j",
        name: "j",
        line: 1,
        state: "personal",
        types: ["pd:EmailAddress", "pd:City"],
      }),
    ];
    expect(scoreTypeList(["pd:City", "pd:Name"], fields).held).toEqual([
      "pd:City",
    ]);
  });
});

describe("report, metrics and mismatches", () => {
  const hits = [
    hit(L("email:"), "pd:EmailAddress", ["email"]),
    hit(L("displayHandle:"), "pd:Username", ["displayhandle"]),
    hit(L("summary:"), "pd:Name", ["summary"]),
    hit(L("signedOffBy:"), "pd:EmailAddress"),
  ];
  const scoring = scoreCensusesWithHits([typeormCensus()], hits, {
    nameFires: () => false,
  });
  const row = { repoKey: "demo", commit: "c", ...scoring };
  const report = buildStoredFieldReport(
    [row, { ...row, repoKey: "demo2" }],
    ["proposed", "accepted"],
  );

  it("totals the packets and renders a table per group", () => {
    expect(report.totals.recall.all.withExposed).toMatchObject({
      fields: 4,
      found: 2,
      foundElsewhere: 2,
      recall: 0.5,
      recallIncludingElsewhere: 1,
    });
    expect(report.totals.censuses).toEqual({ complete: 2, partial: 0 });
    expect(report.totals.typeList.listed).toBe(6);
    const markdown = renderStoredFieldReportMarkdown(report);
    expect(markdown).toContain(
      "| the name does not say the type | 2 | 0 | 0.0% | 0 | 0 | 2 | 100.0% |",
    );
    expect(markdown).toContain("never counted as found");
    expect(markdown).toContain("None.");
  });

  it("writes flat numeric run metrics", () => {
    const metrics = storedFieldMetrics(report);
    expect(metrics).toMatchObject({
      census_files: 2,
      personal_fields: 4,
      personal_found: 2,
      recall: 0.5,
      including_elsewhere_recall: 1,
      name_says_type_false_recall: 0,
      name_says_type_true_without_exposed_recall: 1,
      not_personal_fields: 6,
      not_personal_flagged: 2,
      possible_fields: 2,
      possible_classified: 2,
      not_scored_fields: 0,
    });
    expect(
      Object.values(metrics).every(
        (v) => typeof v === "number" && Number.isFinite(v),
      ),
    ).toBe(true);
  });

  it("lists the missed personal field, the flagged not-personal field and the possible field for root-cause work", () => {
    const file = buildStoredFieldMismatches([
      {
        repoKey: "demo",
        outcomes: scoring.score.outcomes,
        hits,
        typeList: scoring.typeList,
        score: scoring.score,
      },
    ]);
    expect(file.matched.map((m) => m.name)).toEqual(["email"]);
    expect(file.misses).toHaveLength(1);
    expect(file.misses[0]).toMatchObject({
      name: "signedOffBy",
      cause: "elsewhere_only",
      expected: ["pd:EmailAddress"],
      name_says_type: false,
      elsewhere_types: ["pd:EmailAddress"],
      root_cause: "",
      action: "",
    });
    expect(file.false_positives.map((f) => [f.name, f.scanner_types])).toEqual([
      ["displayHandle", ["pd:Username"]],
    ]);
    expect(file.possible_classified.map((p) => p.name)).toEqual(["summary"]);
    expect(file.types_not_held).toEqual([
      { packet: "demo", types: ["pd:Username"], undetermined: ["pd:Name"] },
    ]);
    expect(file.not_scored).toEqual([]);
  });
});

describe("packets reported apart, and a type left out", () => {
  const hits = [hit(L("email:"), "pd:EmailAddress", ["email"])];
  const row = (repoKey: string) => ({
    repoKey,
    commit: "c",
    ...scoreCensusesWithHits([typeormCensus()], hits, {
      nameFires: () => false,
    }),
  });
  const report = buildStoredFieldReport(
    [row("one"), row("two")],
    ["proposed"],
    { apart: ["two"] },
  );

  it("keeps an apart packet out of the totals and reports it with its own totals", () => {
    expect(report.totals.recall.all.withExposed.fields).toBe(2);
    expect(report.apart?.packets).toEqual(["two"]);
    expect(report.apart?.totals.recall.all.withExposed).toMatchObject({
      fields: 2,
      found: 1,
    });
    const markdown = renderStoredFieldReportMarkdown(report);
    expect(markdown).toContain("## Reported apart: two");
    expect(markdown).toContain("| two (apart) | 2 | 1 | 3 | 0 | 1/2 | 50.0% |");
    expect(storedFieldMetrics(report)).toMatchObject({
      personal_fields: 2,
      apart_personal_fields: 2,
      apart_personal_found: 1,
      apart_recall: 0.5,
    });
  });

  it("leaves out the personal fields labelled with one type alone, and keeps fields with several types", () => {
    const census = typeormCensus();
    census.fields[1]!.type = "pd:UID";
    census.fields[2]!.type = undefined;
    census.fields[2]!.types = ["pd:UID", "pd:EmailAddress"];
    const kept = withoutTypeCensuses([census], "pd:UID")[0]!.fields.map(
      (f) => f.id,
    );
    expect(kept).toEqual(["id", "signed", "summary", "handle", "created"]);
    expect(withoutTypeCensuses([census], undefined)).toEqual([census]);
  });
});

// ---- the scanner on invented schemas (TypeORM, Django, plain SQL, JavaScript schema object) ----

const TICKETS_PY = `from django.db import models
from django.core.validators import validate_email


class Ticket(models.Model):
    email = models.EmailField()
    handler = models.CharField(max_length=80, help_text="Contact email of the handler")
    escalate_to = models.CharField(max_length=80, validators=[validate_email])
    queue_owner = models.CharField(max_length=80, db_comment="email of the owner")
    reply_to = models.CharField(max_length=80)  # email to answer
    forwarded: EmailAddress = models.CharField(max_length=80)
    status = models.CharField(max_length=10)
`;

const SCAN_FILES: Record<string, string> = {
  ...FILES,
  "app/tickets.py": TICKETS_PY,
};

function scanRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-e2e-"));
  for (const [file, text] of Object.entries(SCAN_FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

describe("census of invented schemas, scored on the scanner's present output", () => {
  const census = (
    file: string,
    entity: string,
    rows: Array<[string, FieldLabel["state"], Partial<FieldLabel>]>,
    nonField: NonFieldRange[],
    entityNeedle: string,
  ): StoredFieldCensus => {
    const text = SCAN_FILES[file]!;
    const total = text.split("\n").length - 1;
    return {
      version: "stored-field-census/1",
      file_path: file,
      completeness: "complete",
      entities: [{ name: entity, from: lineOf(text, entityNeedle), to: total }],
      non_field: nonField,
      fields: rows.map(([name, state, extra]) =>
        label({
          id: name,
          name,
          state,
          entity,
          line: lineOf(text, name),
          ...extra,
        }),
      ),
    };
  };
  const personal = (
    type: string,
    settled_by: FieldLabel["settled_by"],
    name_says_type: boolean,
  ): Partial<FieldLabel> => ({ type, settled_by, name_says_type });

  const djangoLines = DJANGO.split("\n").length - 1;
  const censuses: StoredFieldCensus[] = [
    typeormCensus(),
    census(
      "app/models.py",
      "Profile",
      [
        ["user", "personal", personal("pd:UID", "reference", false)],
        [
          "phone_number",
          "personal",
          personal("pd:TelephoneNumber", "name", true),
        ],
        [
          "assessor",
          "possible",
          {
            possible_types: ["pd:Name", "pd:EmailAddress"],
            settled_by: "nothing",
          },
        ],
        [
          "remarks",
          "possible",
          {
            possible_types: ["pd:Name"],
            settled_by: "nothing",
            shape: "free_text_or_json",
          },
        ],
        ["status", "not_personal", {}],
      ],
      [
        { from: 1, to: 1, reason: "syntax" },
        {
          from: lineOf(DJANGO, "class Profile"),
          to: lineOf(DJANGO, "class Profile"),
          reason: "syntax",
        },
        {
          from: lineOf(DJANGO, "def __str__"),
          to: djangoLines,
          reason: "code_not_schema",
        },
      ],
      "class Profile",
    ),
    census(
      "db/schema.sql",
      "contacts",
      [
        ["id", "not_personal", {}],
        ["email", "personal", personal("pd:EmailAddress", "name", true)],
        [
          "last_ip",
          "personal",
          personal("pd:IPAddress", "validator_or_type", true),
        ],
        ["first_name", "personal", personal("dpx:FirstName", "name", true)],
        ["last_name", "personal", personal("dpx:LastName", "name", true)],
        ["label", "not_personal", {}],
      ],
      [
        { from: 1, to: 1, reason: "syntax" },
        { from: 8, to: 8, reason: "syntax" },
      ],
      "CREATE TABLE",
    ),
    census(
      "src/schema.js",
      "fields",
      [
        ["id", "not_personal", {}],
        ["email", "personal", personal("pd:EmailAddress", "name", true)],
        ["city", "personal", personal("pd:City", "name", true)],
        ["postal_code", "personal", personal("pd:PostalCode", "name", true)],
        ["claimed_by", "not_personal", { settled_by: "write_site" }],
      ],
      [
        { from: 1, to: 2, reason: "syntax" },
        { from: 8, to: 9, reason: "syntax" },
      ],
      "fields:",
    ),
    census(
      "app/tickets.py",
      "Ticket",
      [
        [
          "email",
          "personal",
          {
            ...personal("pd:EmailAddress", "name", true),
            line: lineOf(TICKETS_PY, "email = "),
          },
        ],
        ["handler", "personal", personal("pd:EmailAddress", "comment", false)],
        [
          "escalate_to",
          "personal",
          personal("pd:EmailAddress", "validator_or_type", false),
        ],
        [
          "queue_owner",
          "personal",
          personal("pd:EmailAddress", "comment", false),
        ],
        ["reply_to", "personal", personal("pd:EmailAddress", "comment", false)],
        [
          "forwarded",
          "personal",
          personal("pd:EmailAddress", "validator_or_type", false),
        ],
        ["status", "not_personal", {}],
      ],
      [
        { from: 1, to: 2, reason: "syntax" },
        {
          from: lineOf(TICKETS_PY, "class Ticket"),
          to: lineOf(TICKETS_PY, "class Ticket"),
          reason: "syntax",
        },
      ],
      "class Ticket",
    ),
  ];

  it("validates each census against its file", () => {
    for (const c of censuses) {
      expect(validateCensusStructure(c)).toEqual([]);
      expect(checkCensusAgainstText(c, SCAN_FILES[c.file_path]!)).toEqual([]);
    }
  });

  it("scores every field once, with the numbers adding up, and leaves the SQL census out of every rate", async () => {
    const scan = await scanStoredFields(scanRoot());
    const notScored = unscorableCensusFiles(censuses, scan);
    expect(notScored.get("db/schema.sql")).toBe("sql_catalog_only");
    expect(notScored.size).toBe(1);
    const { score } = scoreCensusesWithHits(censuses, scan.hits, { notScored });
    const fieldCount = censuses.reduce((n, c) => n + c.fields.length, 0);
    expect(score.outcomes).toHaveLength(fieldCount);
    const sql = score.outcomes.filter((o) => o.census === "db/schema.sql");
    expect(sql).toHaveLength(6);
    expect(
      sql.every((o) => !o.scored && o.not_scored_reason === "sql_catalog_only"),
    ).toBe(true);
    expect(score.notScored).toMatchObject({
      fields: 6,
      files: 1,
      byReason: { sql_catalog_only: { files: 1, fields: 6 } },
    });
    const scoredFields = fieldCount - 6;
    expect(
      score.recall.all.withExposed.fields +
        score.possible.fields +
        score.notPersonal.withExposed.fields,
    ).toBe(scoredFields);
    expect(score.recall["shape.free_text_or_json"].withExposed.fields).toBe(0);
    expect(score.possible.fields).toBe(3);
  }, 120000);

  it("finds columns named for their type in Django, TypeORM and a JavaScript schema object", async () => {
    const scan = await scanStoredFields(scanRoot());
    const { score } = scoreCensusesWithHits(censuses, scan.hits, {
      notScored: unscorableCensusFiles(censuses, scan),
    });
    const result = (file: string, id: string) =>
      score.outcomes.find((o) => o.census === file && o.id === id)?.result;
    expect(result("app/models.py", "phone_number")).toBe("exact");
    expect(result("src/subscriber.entity.ts", "email")).toBe("exact");
    expect(result("src/schema.js", "city")).toBe("exact");
    expect(result("app/tickets.py", "email")).toBe("exact");
  }, 120000);

  it("does not count the word email in a help text, a comment option, a validator or a typed alias as finding a role-named column", async () => {
    const scan = await scanStoredFields(scanRoot());
    const { score } = scoreCensusesWithHits(censuses, scan.hits, {
      notScored: unscorableCensusFiles(censuses, scan),
    });
    for (const id of [
      "handler",
      "escalate_to",
      "queue_owner",
      "reply_to",
      "forwarded",
    ]) {
      const outcome = score.outcomes.find(
        (o) => o.census === "app/tickets.py" && o.id === id,
      )!;
      expect(["exact", "related"]).not.toContain(outcome.result);
    }
    // One name that does not say its type is found: `Profile.user`, by the table its foreign key points at.
    expect(score.recall["name_says_type.false"].withExposed.found).toBe(1);
    expect(
      score.outcomes.find((o) => o.census === "app/models.py" && o.id === "user"),
    ).toMatchObject({ result: "exact", scanner_types: ["pd:UID"] });
    expect(toScannerFieldHits).toBeDefined();
  }, 120000);
});

describe("labelling guide", () => {
  const guide = fs.readFileSync(
    path.join(__dirname, "stored-fields", "labelling-guide.md"),
    "utf8",
  );

  it("has a format example that parses and passes the structural validator", () => {
    const block = /```yaml\n([\s\S]*?)```/.exec(guide);
    expect(block).not.toBeNull();
    const census = parseStoredFieldCensus(YAML.parse(block![1]!), "guide.yaml");
    expect(validateCensusStructure(census)).toEqual([]);
    expect(census.fields.map((f) => f.state)).toContain("personal");
  });

  it("stands on its own: it names no file outside the labeller's work folder and no scanner tool", () => {
    for (const forbidden of [
      "patterns/",
      "tests/benchmark",
      "README",
      "dist/",
      "pnpm",
      "scanner output",
    ]) {
      expect(guide).not.toContain(forbidden);
    }
    expect(guide).toContain("taxonomy.yaml");
    expect(guide).toMatch(/bare source tree/);
  });

  it("rules on hashed addresses and on session, reset and invitation tokens", () => {
    expect(guide).toMatch(/hashes, salts or shortens/);
    expect(guide).toContain("dpx:SessionToken");
    expect(guide).toMatch(/reset token/);
    expect(guide).toMatch(/hash of any token is `not_personal`/);
  });
});
