import type { StoredField } from "../../src/core/types/stored-field";
import { scoreListing, sumListings } from "./stored-field-listing";
import type { FieldLabel, StoredFieldCensus } from "./stored-field-census";

// Invented census and list.

function label(partial: Partial<FieldLabel> & Pick<FieldLabel, "id" | "name" | "line">): FieldLabel {
  return {
    entity: "Thing",
    state: "not_personal",
    rationale: "invented",
    review_state: "accepted",
    proposed_by: "test",
    proposed_at: "2026-12-22",
    ...partial,
  } as FieldLabel;
}

function field(name: string, line: number, state: StoredField["state"] = "unknown", file = "app/thing.py"): StoredField {
  return {
    id: `stored_field:thing.${name}`,
    store: "thing",
    name,
    file,
    line,
    locations: [{ file, line }],
    source: "django-model",
    docComment: false,
    state,
    types: [],
    possibleTypes: [],
    reasons: [],
    decidedBy: "scanner",
  };
}

const census = (fields: FieldLabel[]): StoredFieldCensus =>
  ({ version: "stored-field-census/1", file_path: "app/thing.py", completeness: "complete", entities: [], fields, non_field: [] }) as unknown as StoredFieldCensus;

describe("stored-field listing score", () => {
  it("counts labelled fields the list has, the ones it lacks, and listed fields no label knows", () => {
    const score = scoreListing(
      [census([label({ id: "a", name: "email", line: 3 }), label({ id: "b", name: "note", line: 5 }), label({ id: "c", name: "phone", line: 7 })])],
      [field("email", 3, "personal"), field("note", 5), field("extra", 9)],
    );
    expect(score).toMatchObject({ labelled: 3, listed: 2, unlabelled: 1 });
    expect(score.missing.map((m) => m.name)).toEqual(["phone"]);
    expect(score.unlabelledIds).toEqual(["stored_field:thing.extra"]);
  });

  it("counts the state the list gives by the state of the label, over all packets", () => {
    const score = scoreListing(
      [census([label({ id: "a", name: "notes", line: 3, state: "possible" }), label({ id: "b", name: "memo", line: 4, state: "possible" }), label({ id: "c", name: "title", line: 5 })])],
      [field("notes", 3, "possible"), field("memo", 4), field("title", 5, "possible")],
    );
    expect(score.states).toEqual({ possible: { possible: 1, unknown: 1 }, not_personal: { possible: 1 } });
    expect(sumListings([score, score]).states).toEqual({ possible: { possible: 2, unknown: 2 }, not_personal: { possible: 2 } });
  });

  it("matches two fields of one name by their lines, one label to one declaration", () => {
    const score = scoreListing(
      [census([label({ id: "a", name: "created_at", line: 3 }), label({ id: "b", name: "created_at", line: 20 })])],
      [field("created_at", 3), field("created_at", 20)],
    );
    expect(score).toMatchObject({ labelled: 2, listed: 2, unlabelled: 0 });
    // One listed declaration cannot answer two labels.
    expect(scoreListing([census([label({ id: "a", name: "created_at", line: 3 }), label({ id: "b", name: "created_at", line: 5 })])], [field("created_at", 3)]).listed).toBe(1);
  });

  it("matches a label named by a property to the mapped column through the label's lines", () => {
    const score = scoreListing([census([label({ id: "a", name: "id", line: 4, start_line: 4, end_line: 4 })])], [field("user_id", 4)]);
    expect(score.listed).toBe(1);
  });

  it("compares the list's state with the scorer's own found for personal fields", () => {
    const labels = [
      label({ id: "a", name: "email", line: 3, state: "personal", type: "pd:EmailAddress" }),
      label({ id: "b", name: "phone", line: 4, state: "personal", type: "pd:TelephoneNumber" }),
      label({ id: "c", name: "secret", line: 5, state: "personal", type: "pd:SecretText" }),
    ];
    const outcome = (id: string, result: string) => ({ census: "app/thing.py", id, state: "personal", scored: true, result }) as never;
    const score = scoreListing([census(labels)], [field("email", 3, "personal"), field("phone", 4), field("secret", 5, "personal")], {
      outcomes: [outcome("a", "exact"), outcome("b", "exact"), outcome("c", "other_type")],
    });
    expect(score.personal).toEqual({ listed: 3, foundAndClassified: 1, foundNotClassified: 1, classifiedNotFound: 1 });
  });

  it("sums packets and gives a share", () => {
    const one = scoreListing([census([label({ id: "a", name: "x", line: 1 })])], [field("x", 1)]);
    const two = scoreListing([census([label({ id: "a", name: "y", line: 1 })])], []);
    expect(sumListings([one, two])).toMatchObject({ labelled: 2, listed: 1, share: 0.5 });
  });
});
