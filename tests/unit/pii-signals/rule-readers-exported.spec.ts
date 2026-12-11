import { getRuleEngine, loadNonPiiSignalRules, loadPiiSignalRules } from "../../../src/index";

describe("rule-pack readers exported from the package (DATAP-1009)", () => {
  it("reads the pii-signals pack through the engine", () => {
    const rules = loadPiiSignalRules();
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.ruleId).toMatch(/^pii-signals\//);
      expect(rule.patterns.length).toBeGreaterThan(0);
    }
  });

  it("reads the non-pii-signals pack through the engine, with rule ids and outcomes", () => {
    const rules = loadNonPiiSignalRules();
    const auth = rules.find((r) => r.ruleId === "non-pii-signals/auth-token-artifacts");
    expect(auth).toBeDefined();
    expect(auth!.category).toBe("auth_artifacts");
    expect(auth!.labels).toContain("auth_token");
    expect(auth!.patterns.some((p) => p.test("Bearer token"))).toBe(true);
    expect(getRuleEngine().pack("non-pii-signals", "non_pii_signal").rules.length).toBe(rules.length);
  });
});
