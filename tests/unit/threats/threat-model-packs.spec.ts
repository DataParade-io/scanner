import { BOUNDARY_KINDS, loadBoundaryRules } from "../../../src/boundaries/boundaries";
import { getRuleEngine } from "../../../src/rules";
import { loadCodeControlRules } from "../../../src/threats/component-controls";
import { loadStrideRules } from "../../../src/threats/stride";

/** The threat model packs (DATAP-1004 step 5). */

describe("threat model packs", () => {
  it("stride rule ids carry the table version", () => {
    const rules = loadStrideRules();
    expect(rules.pack.rules.length).toBeGreaterThan(0);
    for (const rule of rules.pack.rules) expect(rule.id.startsWith(`stride/v${rules.version}/`)).toBe(true);
  });

  it("every control id in the status rules is reported by a pack", () => {
    // loadStrideRules throws on an id that no pack reports; this lists what it checked.
    const rules = loadStrideRules();
    const named = new Set<string>();
    for (const byCategory of Object.values(rules.status_rules)) {
      for (const rule of Object.values(byCategory ?? {})) for (const id of [...rule.opened_by, ...rule.mitigated_by]) named.add(id);
    }
    expect(named.has("sql_string_built")).toBe(true);
    expect(named.has("tls")).toBe(true);
  });

  it("the boundary kinds in the pack are the BOUNDARY_KINDS of the code", () => {
    expect(loadBoundaryRules().boundary_kinds).toEqual([...BOUNDARY_KINDS]);
  });

  it("every pair_rule of a control names a rule of the pack, with the same languages", () => {
    const rules = loadCodeControlRules();
    for (const rule of rules.pack.rules) {
      if (rule.outcome.role !== "control" || rule.outcome.mode !== "line_pair") continue;
      const pair = rules.pack.rule(rule.outcome.pair_rule ?? "");
      expect(pair?.outcome.role).toBe("pair_line");
      expect([...(pair?.languages ?? [])].sort()).toEqual([...rule.languages].sort());
    }
  });

  it("the old threat model files are rules/v1 packs, none is left in the legacy format", () => {
    const legacy = getRuleEngine().legacyFiles;
    for (const file of ["stride.rules.yaml", "stride-code-controls.rules.yaml", "boundaries.rules.yaml", "dfd3.rules.yaml"]) {
      expect(legacy).not.toContain(file);
    }
  });
});
