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
import { buildStoredFieldReport, renderStoredFieldReportMarkdown, scanStoredFieldHits, scoreCensusesWithHits } from "./stored-field-report";
import { type ScannerFieldHit, normaliseFieldName, scoreStoredFields, scoreTypeList, typesRelated } from "./stored-field-score";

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

function label(overrides: Partial<FieldLabel> & Pick<FieldLabel, "id" | "name" | "line" | "state">): FieldLabel {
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
  const field = (id: string, name: string, state: FieldLabel["state"], extra: Partial<FieldLabel>): FieldLabel =>
    label({ id, name, state, entity: "Subscriber", line: at(`${name}:`), start_line: at(`${name}:`) - 1, ...extra });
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
      field("email", "email", "personal", { type: "pd:EmailAddress", evidence_class: "named_for_type" }),
      field("signed", "signedOffBy", "personal", { type: "pd:EmailAddress", evidence_class: "named_for_role" }),
      field("summary", "summary", "possible", { possible_types: ["pd:Name"], evidence_class: "free_text_or_json" }),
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
    evidence_class: "named_for_type",
    rationale: "Holds an address.",
    review_state: "proposed",
    proposed_by: "test",
    proposed_at: "2026-12-22",
    ...overrides,
  });

  it("reads a field, with the exposed mark and provenance", () => {
    const census = parseStoredFieldCensus(doc([raw({ exposed: true, provenance: { review_method: "full_read", reviewed_by: "x" } })]), "c.yaml");
    expect(census.fields[0]).toMatchObject({ id: "a", exposed: true, provenance: { review_method: "full_read" } });
  });

  it("fails on a missing required value", () => {
    for (const key of ["id", "entity", "name", "line", "state", "rationale", "review_state", "proposed_by", "proposed_at", "type", "evidence_class"]) {
      const field: Record<string, unknown> = raw();
      delete field[key];
      expect(() => parseStoredFieldCensus(doc([field]), "c.yaml")).toThrow(new RegExp(key));
    }
    expect(() => parseStoredFieldCensus({ ...doc([raw()]), completeness: undefined }, "c.yaml")).toThrow(/completeness/);
  });

  it("fails on unknown keys, a bad state and mixed state and type", () => {
    expect(() => parseStoredFieldCensus(doc([raw({ extra: 1 })]), "c.yaml")).toThrow(/unknown field 'extra'/);
    expect(() => parseStoredFieldCensus(doc([raw({ state: "maybe" })]), "c.yaml")).toThrow(/expected one of/);
    expect(() => parseStoredFieldCensus(doc([raw({ state: "not_personal" })]), "c.yaml")).toThrow(/has no type/);
    expect(() => parseStoredFieldCensus(doc([raw({ possible_types: ["pd:Name"] })]), "c.yaml")).toThrow(/only a possible field/);
    expect(() => parseStoredFieldCensus(doc([raw({ exposed: "yes" })]), "c.yaml")).toThrow(/true or false/);
    expect(() => parseStoredFieldCensus(doc([raw({ evidence_class: "guess" })]), "c.yaml")).toThrow(/expected one of/);
  });

  it("lets a field that is not personal leave out the evidence class, and takes file-level defaults", () => {
    const census = parseStoredFieldCensus(
      doc(
        [
          { id: "a", entity: "E", name: "id", line: 2, state: "not_personal", rationale: "Key." },
          { id: "b", entity: "E", name: "mail", line: 3, state: "possible", evidence_class: "free_text_or_json", rationale: "Text.", proposed_by: "other" },
        ],
        { defaults: { review_state: "proposed", proposed_by: "test", proposed_at: "2026-12-22" } },
      ),
      "c.yaml",
    );
    expect(census.fields.map((f) => [f.review_state, f.proposed_by, f.evidence_class])).toEqual([
      ["proposed", "test", undefined],
      ["proposed", "other", "free_text_or_json"],
    ]);
  });

  it("needs a note on a non_field range with reason other", () => {
    expect(() => parseStoredFieldCensus(doc([raw()], { non_field: [{ from: 1, to: 1, reason: "other" }] }), "c.yaml")).toThrow(/needs a note/);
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
    census.non_field.push({ from: census.fields[4]!.line, to: census.fields[4]!.line, reason: "other", note: "wrong" } as NonFieldRange);
    const problems = validateCensusStructure(census).join("\n");
    expect(problems).toMatch(/entity 'Other' is not listed/);
    expect(problems).toMatch(/line 1 is outside entity 'Subscriber'/);
    expect(problems).toMatch(/overlap the non_field range/);
  });

  it("needs partial_reason for a partial census and forbids it for a complete one", () => {
    const census = typeormCensus();
    census.completeness = "partial";
    expect(validateCensusStructure(census).join()).toMatch(/needs partial_reason/);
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
    expect(problems[0]).toContain(`${lineOf(TYPEORM, "summary:") - 1}-${lineOf(TYPEORM, "summary:")}`);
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
    partial.non_field = [{ from: partial.entities[0]!.from, to: partial.entities[0]!.from, reason: "syntax" }];
    // The import, the decorator and the closing brace lie outside or inside the entity; the closing brace is inside.
    expect(checkCensusAgainstText(partial, TYPEORM).join()).toMatch(/not accounted for/);
    partial.entities[0]!.to = partial.entities[0]!.to - 1;
    expect(checkCensusAgainstText(partial, TYPEORM)).toEqual([]);
    const complete = { ...partial, completeness: "complete" as const, partial_reason: undefined };
    expect(checkCensusAgainstText(complete, TYPEORM).join()).toMatch(/not accounted for/);
  });

  it("ignores blank lines and tolerates Windows line ends", () => {
    expect(checkCensusAgainstText(typeormCensus(), TYPEORM.replace(/\n/g, "\r\n"))).toEqual([]);
  });
});

describe("loadStoredFieldCensuses", () => {
  const withDir = (files: Record<string, unknown>): string => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-packet-"));
    fs.mkdirSync(path.join(repoDir, "annotations", "stored-fields"), { recursive: true });
    for (const [name, doc] of Object.entries(files)) fs.writeFileSync(path.join(repoDir, "annotations", "stored-fields", name), YAML.stringify(doc));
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
    expect(checkCensusesAgainstClone(loaded, fs.mkdtempSync(path.join(os.tmpdir(), "sfc-empty-")))).toEqual(["src/subscriber.entity.ts: is not in the clone"]);
  });

  it("fails on a second census for one file and on a structural problem", () => {
    expect(() => loadStoredFieldCensuses(withDir({ "a.yaml": typeormCensus(), "b.yaml": typeormCensus() }))).toThrow(/a second census/);
    const bad = typeormCensus();
    bad.fields[1]!.type = "pd:Nope";
    expect(() => loadStoredFieldCensuses(withDir({ "a.yaml": bad }))).toThrow(/unknown type/);
  });

  it("returns nothing for a packet with no census", () => {
    expect(loadStoredFieldCensuses(fs.mkdtempSync(path.join(os.tmpdir(), "sfc-none-")))).toEqual([]);
  });
});

// ---- scoring ----

const FILE = "src/subscriber.entity.ts";
const hit = (line: number, type: string, names: string[] = [], endLine = line, filePath = FILE): ScannerFieldHit => ({ filePath, startLine: line, endLine, type, names });
const L = (needle: string) => lineOf(TYPEORM, needle);

describe("names and types", () => {
  it("normalises field names and relates a concept to its ancestors and descendants only", () => {
    expect(normaliseFieldName("entered_by")).toBe(normaliseFieldName("enteredBy"));
    expect(typesRelated("pd:Name", "pd:Name")).toBe(true);
    expect(typesRelated("pd:Name", "dpx:FirstName")).toBe(true);
    expect(typesRelated("dpx:FirstName", "pd:Name")).toBe(true);
    expect(typesRelated("pd:City", "pd:Name")).toBe(false);
  });
});

describe("scoreStoredFields", () => {
  it("shows a missed role-named field even when its type is found elsewhere in the file", () => {
    const hits = [hit(L("email:"), "pd:EmailAddress", ["email"]), hit(L("createdAt:") + 5, "pd:EmailAddress")];
    const score = scoreStoredFields([typeormCensus()], hits);
    expect(score.recall.named_for_type.withExposed).toMatchObject({ fields: 1, found: 1, recall: 1 });
    expect(score.recall.named_for_role.withExposed).toMatchObject({ fields: 1, found: 0, recall: 0 });
    expect(score.recall.all.withExposed).toMatchObject({ fields: 2, found: 1, recall: 0.5 });
    expect(score.hitsOutsideFields).toBe(1);
  });

  it("finds a field by a hit on its decorator line or anywhere in its lines", () => {
    const census = typeormCensus();
    const score = scoreStoredFields([census], [hit(L("signedOffBy:") - 1, "pd:EmailAddress")]);
    expect(score.outcomes.find((o) => o.id === "signed")?.result).toBe("exact");
  });

  it("counts a related type as found and an unrelated type only in the any-type recall", () => {
    const census = typeormCensus();
    census.fields[1]!.type = "pd:Name";
    census.fields[2]!.type = "pd:Name";
    const score = scoreStoredFields([census], [hit(L("email:"), "dpx:FirstName"), hit(L("signedOffBy:"), "pd:City")]);
    expect(score.outcomes.find((o) => o.id === "email")?.result).toBe("related");
    expect(score.outcomes.find((o) => o.id === "signed")?.result).toBe("other_type");
    expect(score.recall.all.withExposed).toMatchObject({ found: 1, foundAnyType: 2, recall: 0.5, recallAnyType: 1 });
  });

  it("reports recall with and without exposed labels", () => {
    const census = typeormCensus();
    census.fields[1]!.exposed = true;
    const score = scoreStoredFields([census], [hit(L("email:"), "pd:EmailAddress")]);
    expect(score.recall.named_for_type.withExposed).toMatchObject({ fields: 1, found: 1 });
    expect(score.recall.named_for_type.withoutExposed).toMatchObject({ fields: 0, found: 0, recall: null });
    expect(score.recall.all.withoutExposed).toMatchObject({ fields: 1, found: 0, recall: 0 });
  });

  it("scores precision on fields marked not personal, by class when it is given", () => {
    const census = typeormCensus();
    census.fields[4]!.evidence_class = "named_for_role";
    census.fields[4]!.exposed = true;
    const score = scoreStoredFields([census], [hit(L("displayHandle:"), "pd:Username")]);
    expect(score.notPersonal.withExposed).toEqual({ fields: 3, flagged: 1, precision: 2 / 3 });
    expect(score.notPersonal.withoutExposed).toEqual({ fields: 2, flagged: 0, precision: 1 });
    expect(score.notPersonal.byClass.named_for_role).toEqual({ fields: 1, flagged: 1, precision: 0 });
    expect(score.notPersonal.byClass.unclassed).toEqual({ fields: 2, flagged: 0, precision: 1 });
  });

  it("reports possible fields apart and never counts them as found", () => {
    const score = scoreStoredFields([typeormCensus()], [hit(L("summary:"), "pd:Name")]);
    expect(score.possible).toEqual({ fields: 1, classifiedByScanner: 1, byClass: { free_text_or_json: { fields: 1, classifiedByScanner: 1 } } });
    expect(score.recall.free_text_or_json.withExposed.fields).toBe(0);
    expect(score.recall.all.withExposed.fields).toBe(2);
    expect(score.notPersonal.withExposed.fields).toBe(3);
  });

  it("counts only the review states asked for, and ignores a rejected field when attributing", () => {
    const census = typeormCensus();
    census.fields[1]!.review_state = "proposed";
    census.fields[2]!.review_state = "rejected";
    const hits = [hit(L("email:"), "pd:EmailAddress")];
    expect(scoreStoredFields([census], hits).recall.all.withExposed.fields).toBe(1);
    expect(scoreStoredFields([census], hits, { reviewStates: ["accepted"] }).recall.all.withExposed.fields).toBe(0);
  });

  it("splits a hit that spans several fields by name, and counts it ambiguous when it names none", () => {
    const census = typeormCensus();
    const from = L("email:") - 1;
    const to = L("signedOffBy:");
    const named = scoreStoredFields([census], [hit(from, "pd:EmailAddress", ["signedoffby"], to)]);
    expect(named.outcomes.find((o) => o.id === "signed")?.result).toBe("exact");
    expect(named.outcomes.find((o) => o.id === "email")?.result).toBe("none");
    const unnamed = scoreStoredFields([census], [hit(from, "pd:EmailAddress", [], to)]);
    expect(unnamed.outcomes.find((o) => o.id === "signed")?.result).toBe("none");
    expect(unnamed.ambiguousHits).toBe(1);
  });

  it("ignores hits of other files and totals complete and partial censuses", () => {
    const partial = { ...typeormCensus(), file_path: "other.ts", completeness: "partial" as const, partial_reason: "x" };
    const score = scoreStoredFields([typeormCensus(), partial], [hit(L("email:"), "pd:EmailAddress")]);
    expect(score.censuses).toEqual({ complete: 1, partial: 1 });
    expect(score.recallCompleteOnly).toMatchObject({ fields: 2, found: 1 });
    expect(score.recall.all.withExposed).toMatchObject({ fields: 4, found: 1 });
  });
});

describe("scoreTypeList", () => {
  it("counts a listed type as held, undetermined (only a possible field could hold it) or not held", () => {
    const fields = typeormCensus().fields;
    const score = scoreTypeList(["pd:EmailAddress", "pd:EmailAddress", "pd:Name", "pd:City"], fields);
    expect(score.listed).toEqual(["pd:City", "pd:EmailAddress", "pd:Name"]);
    expect(score.held).toEqual(["pd:EmailAddress"]);
    expect(score.undetermined).toEqual(["pd:Name"]);
    expect(score.notHeld).toEqual(["pd:City"]);
    expect(score.precision).toBeCloseTo(1 / 3);
    expect(score.precisionExcludingUndetermined).toBe(0.5);
    expect(scoreTypeList([], fields).precision).toBeNull();
  });
});

describe("report, metrics and mismatches", () => {
  const hits = [hit(L("email:"), "pd:EmailAddress", ["email"]), hit(L("displayHandle:"), "pd:Username"), hit(L("summary:"), "pd:Name")];
  const scoring = scoreCensusesWithHits([typeormCensus()], hits);
  const row = { repoKey: "demo", commit: "c", ...scoring };
  const report = buildStoredFieldReport([row, { ...row, repoKey: "demo2" }], ["proposed", "accepted"]);

  it("totals the packets and renders a table per evidence class", () => {
    expect(report.totals.recall.all.withExposed).toMatchObject({ fields: 4, found: 2, recall: 0.5 });
    expect(report.totals.censuses).toEqual({ complete: 2, partial: 0 });
    expect(report.totals.typeList.listed).toBe(6);
    const markdown = renderStoredFieldReportMarkdown(report);
    expect(markdown).toContain("| named_for_role | 2 | 0 | 0.0% |");
    expect(markdown).toContain("never counted as found");
  });

  it("writes flat numeric run metrics", () => {
    const metrics = storedFieldMetrics(report);
    expect(metrics).toMatchObject({
      census_files: 2,
      personal_fields: 4,
      personal_found: 2,
      recall: 0.5,
      named_for_role_recall: 0,
      named_for_type_without_exposed_recall: 1,
      not_personal_fields: 6,
      not_personal_flagged: 2,
      possible_fields: 2,
      possible_classified: 2,
    });
    expect(Object.values(metrics).every((v) => typeof v === "number" && Number.isFinite(v))).toBe(true);
  });

  it("lists the missed personal field, the flagged not-personal field and the possible field for root-cause work", () => {
    const file = buildStoredFieldMismatches([{ repoKey: "demo", outcomes: scoring.score.outcomes, hits, typeList: scoring.typeList, score: scoring.score }]);
    expect(file.matched.map((m) => m.name)).toEqual(["email"]);
    expect(file.misses).toHaveLength(1);
    expect(file.misses[0]).toMatchObject({ name: "signedOffBy", cause: "no_scanner_type", expected: "pd:EmailAddress", root_cause: "", action: "" });
    expect(file.misses[0]!.same_type_elsewhere_in_file).toEqual([`${L("email:")}`]);
    expect(file.false_positives.map((f) => [f.name, f.scanner_types])).toEqual([["displayHandle", ["pd:Username"]]]);
    expect(file.possible_classified.map((p) => p.name)).toEqual(["summary"]);
    expect(file.types_not_held).toEqual([{ packet: "demo", types: ["pd:Username"], undetermined: ["pd:Name"] }]);
  });
});

// ---- the scanner on four invented schemas (TypeORM, Django, plain SQL, JavaScript schema object) ----

describe("census of four invented schemas, scored on the scanner's present output", () => {
  const census = (file: string, entity: string, rows: Array<[string, FieldLabel["state"], Partial<FieldLabel>]>, extraNonField: NonFieldRange[], entityNeedle: string): StoredFieldCensus => {
    const text = FILES[file]!;
    const total = text.split("\n").length - 1;
    return {
      version: "stored-field-census/1",
      file_path: file,
      completeness: "complete",
      entities: [{ name: entity, from: lineOf(text, entityNeedle), to: total }],
      non_field: extraNonField,
      fields: rows.map(([name, state, extra]) => label({ id: name, name, state, entity, line: lineOf(text, name), ...extra })),
    };
  };

  const djangoLines = DJANGO.split("\n").length - 1;
  const censuses: StoredFieldCensus[] = [
    typeormCensus(),
    census(
      "app/models.py",
      "Profile",
      [
        ["user", "personal", { type: "pd:UID", evidence_class: "settled_by_reference" }],
        ["phone_number", "personal", { type: "pd:TelephoneNumber", evidence_class: "named_for_type" }],
        ["assessor", "possible", { possible_types: ["pd:Name", "pd:EmailAddress"], evidence_class: "named_for_role" }],
        ["remarks", "possible", { possible_types: ["pd:Name"], evidence_class: "free_text_or_json" }],
        ["status", "not_personal", {}],
      ],
      [
        { from: 1, to: 1, reason: "syntax" },
        { from: lineOf(DJANGO, "class Profile"), to: lineOf(DJANGO, "class Profile"), reason: "syntax" },
        { from: lineOf(DJANGO, "def __str__"), to: djangoLines, reason: "code_not_schema" },
      ],
      "class Profile",
    ),
    census(
      "db/schema.sql",
      "contacts",
      [
        ["id", "not_personal", {}],
        ["email", "personal", { type: "pd:EmailAddress", evidence_class: "named_for_type" }],
        ["last_ip", "personal", { type: "pd:IPAddress", evidence_class: "settled_by_reference" }],
        ["first_name", "personal", { type: "dpx:FirstName", evidence_class: "named_for_type" }],
        ["last_name", "personal", { type: "dpx:LastName", evidence_class: "named_for_type" }],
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
        ["email", "personal", { type: "pd:EmailAddress", evidence_class: "named_for_type" }],
        ["city", "personal", { type: "pd:City", evidence_class: "named_for_type" }],
        ["postal_code", "personal", { type: "pd:PostalCode", evidence_class: "named_for_type" }],
        ["claimed_by", "not_personal", { evidence_class: "named_for_role" }],
      ],
      [
        { from: 1, to: 2, reason: "syntax" },
        { from: 8, to: 9, reason: "syntax" },
      ],
      "fields:",
    ),
  ];

  it("validates each census against its file", () => {
    for (const c of censuses) {
      expect(validateCensusStructure(c)).toEqual([]);
      expect(checkCensusAgainstText(c, FILES[c.file_path]!)).toEqual([]);
    }
  });

  it("scores every field once, with the numbers adding up, whatever the scanner finds", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "sfc-e2e-"));
    for (const [file, text] of Object.entries(FILES)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    const hits = await scanStoredFieldHits(root);
    const { score } = scoreCensusesWithHits(censuses, hits);
    const fieldCount = censuses.reduce((n, c) => n + c.fields.length, 0);
    expect(score.outcomes).toHaveLength(fieldCount);
    const perClass = (["named_for_type", "named_for_role", "settled_by_reference", "free_text_or_json", "stored_outside_database"] as const).reduce(
      (n, cls) => n + score.recall[cls].withExposed.fields,
      0,
    );
    expect(perClass).toBe(score.recall.all.withExposed.fields);
    expect(score.recall.all.withExposed.fields + score.possible.fields + score.notPersonal.withExposed.fields).toBe(fieldCount);
    // A column named for its type, in a plain Django model, a TypeORM entity and a JavaScript schema object.
    const result = (file: string, id: string) => score.outcomes.find((o) => o.census === file && o.id === id)?.result;
    expect(result("app/models.py", "phone_number")).toBe("exact");
    expect(result("src/subscriber.entity.ts", "email")).toBe("exact");
    expect(result("src/schema.js", "city")).toBe("exact");
    // Fields the census marks possible are never found, whatever the scanner does.
    expect(score.recall.free_text_or_json.withExposed.fields).toBe(0);
    expect(score.possible.fields).toBe(3);
  }, 120000);
});

describe("labelling guide", () => {
  it("has a format example that parses and passes the structural validator", () => {
    const guide = fs.readFileSync(path.join(__dirname, "stored-fields", "labelling-guide.md"), "utf8");
    const block = /```yaml\n([\s\S]*?)```/.exec(guide);
    expect(block).not.toBeNull();
    const census = parseStoredFieldCensus(YAML.parse(block![1]!), "guide.yaml");
    expect(validateCensusStructure(census)).toEqual([]);
    expect(census.fields.map((f) => f.state)).toEqual(["personal", "possible", "not_personal"]);
  });
});
