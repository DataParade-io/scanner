import type { DetectedComponent } from "../../src/core/types/component";
import type { DetectedDataFlow } from "../../src/core/types/data-flow";
import { linddunMetrics } from "./history/record-run";
import { parseLinddunLabels, type PredictedLinddunElement, scoreLinddunLabels } from "./linddun-labels";
import { linddunMismatches, validateLinddunMismatchFile } from "./linddun-mismatches";
import { buildLinddunReport, predictedLinddunElements, renderLinddunReportMarkdown } from "./linddun-report";

const flowKey = "flow:asset:api->third_party:sendgrid";

function label(overrides: Record<string, unknown>) {
  return {
    id: "x",
    subject_key: flowKey,
    element_kind: "data_flow",
    element: "Mail sent through SendGrid",
    category: "I",
    expected: "applies",
    data_categories: ["pd:EmailAddress"],
    evidence: [{ file_path: "src/mail.ts", line: 3 }],
    rationale: "The recipient address goes to the SendGrid API.",
    review_state: "accepted",
    proposed_by: "test",
    proposed_at: "2026-12-14",
    provenance: { review_method: "two_draft_agreement", adjudicated_in_run: null, reviewed_by: "test-model", reviewed_at: "2026-12-14" },
    ...overrides,
  };
}

function file(labels: unknown[]) {
  return parseLinddunLabels({ version: "linddun-labels/1", scope_note: "test", labels }, "linddun.yaml");
}

function element(key: string, kind: PredictedLinddunElement["kind"], categories: string[]): PredictedLinddunElement {
  return { key, kind, categories };
}

describe("parseLinddunLabels", () => {
  it("rejects unknown fields, duplicate pairs and keys that do not fit the element kind", () => {
    expect(() => file([label({ extra: 1 })])).toThrow(/unknown field 'extra'/);
    expect(() => file([label({ id: "a" }), label({ id: "b" })])).toThrow(/a second label/);
    expect(() => file([label({ element_kind: "process" })])).toThrow(/does not fit the key/);
    expect(() => file([label({ subject_key: "diagram", element_kind: "diagram" })])).toThrow(/I is not labelled on diagram/);
  });

  it("allows each category only on the element kinds of the #241 table", () => {
    expect(() => file([label({ subject_key: "asset:api", element_kind: "process", category: "Dd" })])).toThrow(/Dd is not labelled on process/);
    expect(() => file([label({ subject_key: "actor:customer", element_kind: "external_entity", category: "L" })])).toThrow(/third parties only/);
    expect(file([label({ subject_key: "third_party:sendgrid", element_kind: "external_entity", category: "L" })]).labels).toHaveLength(1);
    expect(file([label({ subject_key: "diagram", element_kind: "diagram", category: "Nc" })]).labels[0]!.category).toBe("Nc");
  });

  it("requires provenance with adjudicated_in_run present (a run name or null)", () => {
    expect(() => file([label({ provenance: undefined })])).toThrow(/provenance: expected a mapping/);
    expect(() => file([label({ provenance: { review_method: "m", reviewed_by: "r", reviewed_at: "d" } })])).toThrow(/adjudicated_in_run/);
    const parsed = file([label({ provenance: { review_method: "m", adjudicated_in_run: "run.json", reviewed_by: "r", reviewed_at: "d", audit_seed: 7 } })]);
    expect(parsed.labels[0]!.provenance).toMatchObject({ adjudicated_in_run: "run.json", audit_seed: 7 });
  });
});

describe("scoreLinddunLabels", () => {
  const labels = file([
    label({ id: "hit" }),
    label({ id: "not-applied", category: "D" }),
    label({ id: "missing", subject_key: "flow:asset:api->asset:database", category: "Dd" }),
    label({ id: "fp", category: "Dd", expected: "not_applicable", data_categories: [] }),
    label({ id: "tn", category: "L", expected: "not_applicable", data_categories: [] }),
    label({ id: "u", subject_key: "actor:customer", element_kind: "external_entity", category: "U" }),
    label({ id: "proposed", subject_key: "diagram", element_kind: "diagram", category: "Nc", review_state: "proposed" }),
  ]);
  const predicted = [
    element(flowKey, "data_flow", ["I"]),
    element(flowKey, "data_flow", ["Dd"]),
    element("actor:customer", "external_entity", ["U"]),
    element("asset:database", "data_store", ["L", "Nr"]),
    element("diagram", "diagram", ["Nc"]),
  ];

  it("scores recall over applies labels and precision over labelled pairs the scanner applies, across elements sharing a key", () => {
    const score = scoreLinddunLabels(labels, predicted, { reviewStates: ["accepted"] });
    expect(score.labels).toBe(6);
    expect(Object.fromEntries(score.outcomes.map((o) => [o.id, o.outcome]))).toEqual({
      hit: "hit",
      "not-applied": "category_not_applied",
      missing: "element_missing",
      fp: "wrong_applied",
      tn: "correct_abstain",
      u: "hit",
    });
    expect(score).toMatchObject({ positives: 4, hits: 2, negatives: 2, falsePositives: 1, recall: 0.5, precision: 2 / 3, negativePassRate: 0.5 });
    expect(score.missesByCause).toEqual({ element_missing: 1, category_not_applied: 1, wrong_applied: 1 });
    expect(score.byCategory.Dd).toEqual({ positives: 1, hits: 0, negatives: 1, falsePositives: 1, hitsEvidenced: 0, falsePositivesEvidenced: 1 });
  });

  it("lists the scanner categories on unlabelled pairs without scoring them", () => {
    const score = scoreLinddunLabels(labels, predicted, { reviewStates: ["accepted"] });
    expect(score.unlabeledDecisions).toEqual([
      { key: "asset:database", category: "L" },
      { key: "asset:database", category: "Nr" },
      { key: "diagram", category: "Nc" },
    ]);
  });

  it("builds per-category history metrics and a mismatch file whose totals add up", () => {
    const score = scoreLinddunLabels(labels, predicted, { reviewStates: ["accepted"] });
    const report = buildLinddunReport([{ repoKey: "p", commit: "c", score, scoreWithUncertain: score }], ["accepted"]);
    const metrics = linddunMetrics(report);
    expect(metrics).toMatchObject({ labels: 6, hits: 2, recall: 0.5, unlabeled_decisions: 3, i_recall: 1, dd_precision: 0, l_false_positives: 0 });
    expect(metrics.dd_recall).toBe(0);
    expect(metrics).not.toHaveProperty("nc_recall");
    const { totals, mismatches, matched } = linddunMismatches(report);
    expect(totals).toEqual({ labels: 6, hits: 2, correct_abstains: 1, misses: 2, false_positives: 1, unlabeled_decisions: 3 });
    expect(matched).toHaveLength(3);
    expect(mismatches.map((m) => m.kind).sort()).toEqual(["false_positive", "miss", "miss", "unlabeled_decision", "unlabeled_decision", "unlabeled_decision"]);
    expect(validateLinddunMismatchFile({ schema: "linddun-mismatches/1", mismatches })).toEqual([]);
    expect(renderLinddunReportMarkdown(report)).toContain("| Dd | 1 | 0 | 0.0% | 1 | 1 | 0.0% | 0.0% |");
  });
});

describe("uncertain labels and interview-question hits", () => {
  const labels = file([
    label({ id: "sure" }),
    label({ id: "unsure", category: "D", uncertain: true }),
    label({ id: "asked", subject_key: "actor:customer", element_kind: "external_entity", category: "U" }),
  ]);
  const predicted: PredictedLinddunElement[] = [
    { key: flowKey, kind: "data_flow", categories: ["I", "D"] },
    { key: "actor:customer", kind: "external_entity", categories: ["U"], interviewCategories: ["U"] },
  ];

  it("leaves uncertain labels out of the headline and counts them on request", () => {
    expect(scoreLinddunLabels(labels, predicted, { reviewStates: ["accepted"] })).toMatchObject({ labels: 2, positives: 2, hits: 2 });
    expect(scoreLinddunLabels(labels, predicted, { reviewStates: ["accepted"], includeUncertain: true })).toMatchObject({ labels: 3, positives: 3, hits: 3 });
  });

  it("keeps the evidenced hits apart from the hits that rest on an interview question", () => {
    const score = scoreLinddunLabels(labels, predicted, { reviewStates: ["accepted"] });
    expect(score).toMatchObject({ hits: 2, hitsEvidenced: 1, recall: 1, recallEvidenced: 0.5 });
    expect(score.byCategory.U).toMatchObject({ hits: 1, hitsEvidenced: 0 });
  });
});

describe("predictedLinddunElements", () => {
  const component = (id: string, type: string, name: string, subType?: string) => ({ id, type, name, subType }) as unknown as DetectedComponent;
  const flow = (id: string, source: string, target: string, dataCategories: string[]) =>
    ({ id, sourceComponentId: source, targetComponentId: target, dataCategories }) as unknown as DetectedDataFlow;

  it("keys components and flows like the boundary labels and adds the diagram", () => {
    const components = [
      component("api", "asset", "API", "api"),
      component("db", "asset", "Postgres", "database"),
      component("mail", "third_party", "SendGrid", "email_provider"),
    ];
    const flows = [flow("f1", "api", "mail", ["pd:EmailAddress"]), flow("f2", "api", "db", ["pd:EmailAddress"])];
    const elements = predictedLinddunElements(components, flows);
    const byKey = new Map(elements.map((e) => [e.key, e.categories]));
    expect(byKey.get("flow:asset:api->third_party:sendgrid")).toEqual(expect.arrayContaining(["L", "I", "Dd"]));
    expect(byKey.get("third_party:sendgrid")).toEqual(expect.arrayContaining(["L", "U"]));
    expect(byKey.get("diagram")).toEqual(["Nc"]);
  });
});
