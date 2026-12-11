import { dedupeDataFlows } from "../../../src/data-flow/dedupe";
import { mergeOneAssignment } from "../../../src/data-actions/merge-assignments";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import type { DataActionAssignment } from "../../../src/core/types/data-action";
import {
  addRuleIds,
  buildRuleCatalog,
  collectRuleIds,
  describeRule,
  getRuleEngine,
  mergeRuleIds,
  ruleIdField,
  traceRules,
} from "../../../src/rules";
import { recordRuleMatch } from "../../../src/rules/trace";

describe("rule id helpers", () => {
  it("unions ids sorted and without duplicates", () => {
    expect(mergeRuleIds(["b/x", "a/y"], "a/y", { producedByRules: ["c/z"] }, { ruleId: "a/a" })).toEqual([
      "a/a",
      "a/y",
      "b/x",
      "c/z",
    ]);
  });

  it("returns undefined when there are no ids, so the field stays off", () => {
    expect(mergeRuleIds(undefined, [], {})).toBeUndefined();
    expect(ruleIdField(undefined)).toEqual({});
    const fact: { producedByRules?: string[] } = { producedByRules: [] };
    addRuleIds(fact);
    expect("producedByRules" in fact).toBe(false);
  });

  it("reads the id of an engine match", () => {
    const pack = getRuleEngine().pack("flow-controls", "flow_control");
    const match = pack.matchString("https://example.com/x")[0]!;
    expect(mergeRuleIds(match)).toEqual([match.rule.id]);
  });

  it("addRuleIds keeps the ids the fact already has", () => {
    const fact = { producedByRules: ["b/x"] };
    expect(addRuleIds(fact, ["a/y"]).producedByRules).toEqual(["a/y", "b/x"]);
  });

  it("describes a rule with its reason, pack and pack version", () => {
    const ref = describeRule("flow-controls/tls");
    expect(ref).toEqual({
      id: "flow-controls/tls",
      reason: expect.any(String),
      pack: "flow-controls",
      packVersion: "v1",
    });
    expect(ref!.reason.length).toBeGreaterThan(0);
    expect(describeRule("stride/v5/process")).toBeUndefined();
  });

  it("builds a catalog with each rule once and reports unknown ids", () => {
    const { rules, unresolved } = buildRuleCatalog(["flow-controls/tls", "flow-controls/tls", "nope/none"]);
    expect(rules.map((r) => r.id)).toEqual(["flow-controls/tls"]);
    expect(unresolved).toEqual(["nope/none"]);
  });

  it("collects ids at any depth", () => {
    const tree = { a: [{ producedByRules: ["x/1"] }], properties: { dataActions: [{ producedByRules: ["x/2", "x/1"] }] } };
    expect([...collectRuleIds(tree)].sort()).toEqual(["x/1", "x/2"]);
  });
});

describe("traceRules", () => {
  it("returns the sorted rules that matched while it was open", () => {
    const pack = getRuleEngine().pack("flow-controls", "flow_control");
    const { value, ruleIds } = traceRules(() => pack.matchString("https://example.com/x").length);
    expect(value).toBeGreaterThan(0);
    expect(ruleIds).toContain("flow-controls/tls");
    expect(ruleIds).toEqual([...ruleIds!].sort());
  });

  it("is empty outside a trace and nests into the outer trace", () => {
    recordRuleMatch("flow-controls/tls");
    const outer = traceRules(() => {
      const inner = traceRules(() => recordRuleMatch("flow-controls/timeout"));
      expect(inner.ruleIds).toEqual(["flow-controls/timeout"]);
      recordRuleMatch("flow-authentication/bearer");
    });
    expect(outer.ruleIds).toEqual(["flow-authentication/bearer", "flow-controls/timeout"]);
  });

  it("skips rules that only filter lines", () => {
    const { ruleIds } = traceRules(() => recordRuleMatch("data-flow-lines/comment-line"));
    expect(ruleIds).toBeUndefined();
  });
});

describe("merges take the union of rule ids", () => {
  const flow = (id: string, rules?: string[]): DetectedDataFlow => ({
    id,
    sourceComponentId: "a",
    targetComponentId: "b",
    type: "api_call",
    confidence: 0.8,
    ...(rules ? { producedByRules: rules } : {}),
  });

  it("dedupeDataFlows", () => {
    const [merged] = dedupeDataFlows([flow("f1", ["x/2"]), flow("f2", ["x/1", "x/2"]), flow("f3")]);
    expect(merged!.producedByRules).toEqual(["x/1", "x/2"]);
  });

  it("dedupeDataFlows leaves the field off when no flow has rules", () => {
    const [merged] = dedupeDataFlows([flow("f1"), flow("f2")]);
    expect("producedByRules" in merged!).toBe(false);
  });

  it("mergeOneAssignment", () => {
    const assignment = (confidence: number, rules: string[]): DataActionAssignment => ({
      action: "log",
      source: "deterministic",
      confidence,
      evidence: [{ filePath: "a.ts", startLine: 1, endLine: 1 }],
      producedByRules: rules,
    });
    const merged = mergeOneAssignment([assignment(0.5, ["data-action/b"])], assignment(1, ["data-action/a"]));
    expect(merged).toHaveLength(1);
    expect(merged[0]!.producedByRules).toEqual(["data-action/a", "data-action/b"]);
  });
});
