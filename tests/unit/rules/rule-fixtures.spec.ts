/**
 * Runs the fixtures of every rule in every rule pack under patterns/ (DATAP-1004).
 *
 * A positive fixture must match its rule with the stated outcome. A negative fixture must
 * not match its rule. A failure names the rule id. A rule without both kinds of fixture
 * does not load, so the engine rejects it before this test runs.
 */
import { ANY_LANGUAGE, getRuleEngine, type Rule } from "../../../src/rules";

const engine = getRuleEngine();

function languageOf(rule: Rule<unknown>, fixtureLanguage?: string): string | undefined {
  if (fixtureLanguage) return fixtureLanguage;
  return rule.languages[0] === ANY_LANGUAGE ? undefined : rule.languages[0];
}

function run(rule: Rule<unknown>, pack: (typeof engine.packs)[number], code: string, language?: string, frameworks?: string[]) {
  const lines = code.replace(/\n$/, "").split("\n");
  const file = { path: "fixture", lines };
  const opts = { language: languageOf(rule, language), frameworks: frameworks ?? (rule.frameworks.length > 0 ? [] : undefined), filter: (r: Rule<never>) => r.id === rule.id };
  const p = pack as unknown as {
    matchLines(f: typeof file, o: typeof opts): Array<{ outcome: Record<string, unknown>; evidence: { startLine: number; endLine: number } }>;
    matchSpan(f: typeof file, s: { startIndex: number; endIndex: number }, o: typeof opts): Array<{ outcome: Record<string, unknown>; evidence: { startLine: number; endLine: number } }>;
  };
  return rule.scope === "line" ? p.matchLines(file, opts) : p.matchSpan(file, { startIndex: 0, endIndex: lines.length - 1 }, opts);
}

describe("rule packs", () => {
  it("loads at least one pack", () => {
    expect(engine.packs.length).toBeGreaterThan(0);
  });

  for (const pack of engine.packs) {
    describe(pack.id, () => {
      for (const rule of pack.rules) {
        rule.fixtures.positive.forEach((fixture, n) => {
          it(`${rule.id}: positive fixture ${n + 1} matches`, () => {
            const matches = run(rule as Rule<unknown>, pack, fixture.code, fixture.language, fixture.frameworks);
            expect(matches.length).toBeGreaterThan(0);
            for (const [key, value] of Object.entries(fixture.outcome)) {
              expect(matches[0]!.outcome[key]).toEqual(value);
            }
            if (fixture.line !== undefined) expect(matches.map((m) => m.evidence.startLine)).toContain(fixture.line);
            if (fixture.end_line !== undefined) expect(matches.map((m) => m.evidence.endLine)).toContain(fixture.end_line);
          });
        });
        rule.fixtures.negative.forEach((fixture, n) => {
          it(`${rule.id}: negative fixture ${n + 1} does not match`, () => {
            expect(run(rule as Rule<unknown>, pack, fixture.code, fixture.language, fixture.frameworks)).toEqual([]);
          });
        });
      }
    });
  }
});
