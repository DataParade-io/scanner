import { annotationToEvalCase } from "../../benchmark/to-eval-cases";
import type { AnnotationRecord, BenchmarkLayer, LayerScopeRecord } from "../../benchmark/schema";
import { isUnread } from "../../eval/eligibility/ledger-access";

/** A data_flows scope reviewed out of precision keeps its files readable for recall (DATAP-1040). */
describe("recall scope of a reviewed-out data_flows scope", () => {
  const flow: AnnotationRecord = {
    id: "flow-1",
    layer: "data_flows",
    subject: { key: "flow:a->b" },
    evidence: { file_path: "etc/webapi.xml", start_line: 11, end_line: 11 },
    rationale: "r",
    expected: { status: "positive", labels: ["data_flow"] },
    provenance: { proposed_by: "t", proposed_at: "2026-12-14", review_state: "accepted" },
  };
  const scopes = (reviewState: "accepted" | "rejected", layer: BenchmarkLayer = "data_flows") =>
    new Map<BenchmarkLayer, LayerScopeRecord>([
      [layer, { exhaustive_scope_files: ["etc/webapi.xml"], provenance: { proposed_by: "t", proposed_at: "t", review_state: reviewState } }],
    ]);

  it("counts an accepted scope for precision and a rejected one for recall only", () => {
    const accepted = annotationToEvalCase(flow, "fx", { layerScopes: scopes("accepted") });
    expect(accepted?.exhaustiveScopeFiles).toEqual(["etc/webapi.xml"]);
    expect(accepted?.recallScopeFiles).toBeUndefined();

    const rejected = annotationToEvalCase(flow, "fx", { layerScopes: scopes("rejected") });
    expect(rejected?.exhaustiveScopeFiles).toBeUndefined();
    expect(rejected?.recallScopeFiles).toEqual(["etc/webapi.xml"]);
  });

  it("gives a rejected scope of another layer no recall files", () => {
    const occurrence: AnnotationRecord = { ...flow, layer: "occurrences", subject: { key: "occurrence:pd:EmailAddress" } };
    expect(annotationToEvalCase(occurrence, "fx", { layerScopes: scopes("rejected", "occurrences") })?.recallScopeFiles).toBeUndefined();
  });

  it("keeps a case in a recall-scope file read when the layer did not process the file", () => {
    const rejected = annotationToEvalCase(flow, "fx", { layerScopes: scopes("rejected") })!;
    const scan = { fixture: "fx", findings: [], scannedFiles: [] };
    expect(isUnread(rejected, scan)).toBe(false);
    expect(isUnread({ ...rejected, recallScopeFiles: undefined }, scan)).toBe(true);
  });
});
