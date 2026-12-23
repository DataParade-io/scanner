import type { FieldLabel, StoredFieldCensus } from "./stored-field-census";
import {
  matchOverlapsName,
  scoreCensusesWithHits,
  type DeclarationPattern,
} from "./stored-field-report";
import { type ScannerFieldHit, scoreStoredFields } from "./stored-field-score";

/** A hit is credited at a field only when the rule's own match on the declaration covers the field's name. */

const pattern = (source: string, flags = "i"): DeclarationPattern => ({
  source,
  flags,
});

describe("matchOverlapsName", () => {
  it("credits a declared-shape rule that needs its context, though the bare name would not fire", () => {
    const declared = [pattern(String.raw`\bstring\s+login\s*;`)];
    expect(
      matchOverlapsName(declared, "login", [
        { line: 7, text: "    private String login;" },
      ]),
    ).toBe(true);
    // The same rule on the bare word, out of its line, matches nothing.
    expect(
      matchOverlapsName(declared, "login", [{ line: 7, text: "login" }]),
    ).toBe(false);
  });

  it("does not credit a hit on a neighbour's name on the same line", () => {
    const email = [pattern(String.raw`\bemail\b`)];
    const line = [{ line: 3, text: "  email VARCHAR(80), chat VARCHAR(40)," }];
    expect(matchOverlapsName(email, "email", line)).toBe(true);
    expect(matchOverlapsName(email, "chat", line)).toBe(false);
  });

  it("does not credit a hit in a trailing comment that does not touch the name", () => {
    const email = [pattern(String.raw`\bemail\b`)];
    const line = [{ line: 4, text: "  phone: string; // the user's email" }];
    expect(matchOverlapsName(email, "phone", line)).toBe(false);
  });

  it("does not credit a hit on a type or a validator that does not touch the name", () => {
    const rule = [pattern(String.raw`@IsEmail\(\)`)];
    const lines = [
      { line: 5, text: "  @IsEmail()" },
      { line: 6, text: "  contact: string;" },
    ];
    expect(matchOverlapsName(rule, "contact", lines)).toBe(false);
  });

  it("credits the column name that differs from the property name", () => {
    const rule = [pattern(String.raw`\bemail_address\b`)];
    const lines = [
      { line: 8, text: '  @Column({ name: "email_address" })' },
      { line: 9, text: "  mail: string;" },
    ];
    expect(matchOverlapsName(rule, "email_address", lines)).toBe(true);
    expect(matchOverlapsName(rule, "mail", lines)).toBe(false);
  });

  it("credits a match on any line of a multi-line declaration", () => {
    const rule = [pattern(String.raw`name\s*=\s*"login"`)];
    const lines = [
      { line: 38, text: "    @NotNull" },
      { line: 41, text: '    @Column(name = "login", length = 50)' },
      { line: 42, text: "    private String login;" },
    ];
    expect(matchOverlapsName(rule, "login", lines)).toBe(true);
  });

  it("reads a name written in another case or with other separators as the same name", () => {
    const rule = [pattern(String.raw`\buserEmail\b`)];
    expect(
      matchOverlapsName(rule, "user_email", [
        { line: 1, text: "  userEmail: string;" },
      ]),
    ).toBe(true);
  });

  it("does not read a name inside a longer snake-case word as the name", () => {
    const rule = [pattern(String.raw`\buser_id\b`)];
    const line = [{ line: 2, text: '  id String @id @map("user_id")' }];
    expect(matchOverlapsName(rule, "id", line)).toBe(false);
    expect(matchOverlapsName(rule, "user_id", line)).toBe(true);
  });

  it("is not fooled by a name that is only part of a longer word", () => {
    const rule = [pattern(String.raw`\bmail\b`)];
    expect(
      matchOverlapsName(rule, "email", [{ line: 1, text: "  email mail" }]),
    ).toBe(false);
  });
});

const SOURCE = [
  "model User {", // 1
  "  login  String", // 2
  "  chat   String // login chat", // 3
  "  email  String", // 4
  "}", // 5
];

function census(): StoredFieldCensus {
  const base = {
    entity: "User",
    review_state: "accepted",
    proposed_by: "t",
    proposed_at: "2026-12-22",
  } as const;
  const f = (
    id: string,
    line: number,
    state: FieldLabel["state"],
    extra: Partial<FieldLabel>,
  ): FieldLabel =>
    ({ ...base, id, name: id, line, state, ...extra }) as FieldLabel;
  return {
    version: "stored-field-census/1",
    file_path: "a.prisma",
    completeness: "complete",
    entities: [{ name: "User", from: 1, to: 5 }],
    non_field: [
      { from: 1, to: 1, reason: "syntax" },
      { from: 5, to: 5, reason: "syntax" },
    ],
    fields: [
      f("login", 2, "personal", {
        type: "pd:Username",
        settled_by: "name",
        name_says_type: true,
      }),
      f("chat", 3, "not_personal", {}),
      f("email", 4, "personal", {
        type: "pd:EmailAddress",
        settled_by: "name",
        name_says_type: true,
      }),
    ],
  } as StoredFieldCensus;
}

const hit = (
  type: string,
  startLine: number,
  endLine = startLine,
): ScannerFieldHit => ({
  filePath: "a.prisma",
  startLine,
  endLine,
  type,
  names: [],
});

describe("the scorer credits a field through the match position", () => {
  const rules = {
    "pd:Username": [pattern(String.raw`\blogin\s+string\b`)],
    "pd:EmailAddress": [pattern(String.raw`\bemail\b`)],
  } as Record<string, DeclarationPattern[]>;
  const matchesName = (
    h: ScannerFieldHit,
    field: FieldLabel,
    name: string,
  ): boolean =>
    matchOverlapsName(
      rules[h.type] ?? [],
      name,
      SOURCE.map((text, i) => ({ line: i + 1, text }))
        .filter((l) => l.line >= h.startLine && l.line <= h.endLine)
        .filter((l) => l.line >= (field.start_line ?? field.line)),
    );

  it("finds a field whose rule needs the declaration, and flags no field for a hit in a neighbour's comment", () => {
    const score = scoreStoredFields(
      [census()],
      [hit("pd:Username", 2), hit("pd:Username", 3), hit("pd:EmailAddress", 4)],
      { matchesName },
    );
    const by = (id: string) => score.outcomes.find((o) => o.id === id)!;
    expect(by("login").result).toBe("exact");
    expect(by("email").result).toBe("exact");
    // `login` in the comment of the `chat` line is a hit elsewhere on that line, and chat is not personal.
    expect(score.notPersonal.withExposed.flagged).toBe(0);
    expect(score.notPersonal.withExposed.flaggedElsewhere).toBe(1);
  });

  it("does not credit the field without the match position", () => {
    const score = scoreStoredFields([census()], [hit("pd:Username", 2)], {});
    expect(score.outcomes.find((o) => o.id === "login")!.result).toBe(
      "elsewhere",
    );
  });

  it("scoreCensusesWithHits takes the same option", () => {
    const scoring = scoreCensusesWithHits([census()], [hit("pd:Username", 2)], {
      matchesName,
    });
    expect(scoring.score.recall.all.withExposed.found).toBe(1);
  });
});
