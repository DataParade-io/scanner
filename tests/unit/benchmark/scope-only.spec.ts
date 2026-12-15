import { scopeOnlyEvalCase } from "../../benchmark/to-eval-cases";
import type { BenchmarkLayer, LayerScopeRecord } from "../../benchmark/schema";
import { evaluateCanonical } from "../../eval/canonical/evaluate-fixture";
import { CONTRACT_FIXTURE, finding, scanResult } from "../../eval/contract/harness";
import type { EvalCase } from "../../eval/types";

/** A fully labelled data_flows scope with no gold still counts its predictions for precision (DATAP-1040). */
describe("scope-only case of a zero-gold data_flows scope", () => {
  const scopes = (reviewState: "accepted" | "rejected", layer: BenchmarkLayer = "data_flows") =>
    new Map<BenchmarkLayer, LayerScopeRecord>([
      [layer, { exhaustive_scope_files: ["src/app.yml"], provenance: { proposed_by: "t", proposed_at: "t", review_state: reviewState } }],
    ]);
  const gold: EvalCase = {
    id: "flow-1",
    fixture: CONTRACT_FIXTURE,
    layer: "data-flows",
    subject: { key: "flow:a->b" },
    evidence: { file_path: "src/app.yml", start_line: 1, end_line: 1 },
    expected: { status: "positive", labels: ["data_flow"] },
    rationale: "r",
  };

  it("is built only for an accepted data_flows scope with no case", () => {
    const scopeCase = scopeOnlyEvalCase("data_flows", CONTRACT_FIXTURE, [], scopes("accepted"));
    expect(scopeCase).toMatchObject({ scopeOnly: true, layer: "data-flows", exhaustiveScopeFiles: ["src/app.yml"] });
    expect(scopeOnlyEvalCase("data_flows", CONTRACT_FIXTURE, [gold], scopes("accepted"))).toBeNull();
    expect(scopeOnlyEvalCase("data_flows", CONTRACT_FIXTURE, [], scopes("rejected"))).toBeNull();
    expect(scopeOnlyEvalCase("components", CONTRACT_FIXTURE, [], scopes("accepted", "components"))).toBeNull();
  });

  it("counts a prediction in the scope as a false positive and adds no case", () => {
    const scopeCase = scopeOnlyEvalCase("data_flows", CONTRACT_FIXTURE, [], scopes("accepted"))!;
    const scan = scanResult([finding("flow:x->y", "src/app.yml", 2, 2, ["data_flow"], "data-flows")], "data-flows");
    const report = evaluateCanonical([scopeCase], [scan]);
    expect(report.caseResults).toHaveLength(0);
    expect(report.scores.precision).toBe(0);
    expect(report.scores.recall).toBeNull();
  });
});
