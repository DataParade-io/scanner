import fs from "fs";
import path from "path";

import { parseBoundaryLabels, type PredictedBoundaries, scoreBoundaryLabels } from "./boundary-labels";
import { listBoundaryPackets } from "./boundary-report";
import { loadBoundaryLabels } from "./boundary-labels";
import { stridePacketDir } from "./stride-report";

function label(overrides: Record<string, unknown>) {
  return {
    id: "x",
    type: "element_boundary",
    subject_key: "third_party:stripe",
    element: "Stripe",
    expected_boundary_kind: "third_party",
    evidence: [{ file_path: "src/pay.ts", line: 3 }],
    rationale: "Vendor.",
    review_state: "proposed",
    proposed_by: "test",
    proposed_at: "2026-12-07",
    ...overrides,
  };
}

const file = (labels: unknown[]) => parseBoundaryLabels({ version: "boundary-labels/1", scope_note: "test", labels }, "boundaries.yaml");
const flowLabel = (id: string, key: string, crossing: boolean) =>
  label({ id, type: "flow_crossing", subject_key: key, expected_boundary_kind: undefined, expected_crossing: crossing });

describe("parseBoundaryLabels", () => {
  it("rejects unknown fields, mixed expectations and kind/key mismatches", () => {
    expect(() => file([label({ extra: 1 })])).toThrow(/unknown field 'extra'/);
    expect(() => file([label({ expected_boundary_kind: "moon" })])).toThrow(/expected one of/);
    expect(() => file([label({ expected_crossing: true })])).toThrow(/no expected_crossing/);
    expect(() => file([flowLabel("f", "flow:a->b", true), label({ id: "g", type: "flow_crossing" })])).toThrow();
    expect(() => file([label({ type: "flow_crossing", expected_boundary_kind: undefined, expected_crossing: true })])).toThrow(/needs a flow: key/);
    expect(() => file([label({ id: "a" }), label({ id: "b" })])).toThrow(/a second element_boundary label/);
  });
});

describe("scoreBoundaryLabels", () => {
  const predicted: PredictedBoundaries = {
    elements: new Map([
      ["third_party:stripe", ["third_party"]],
      ["asset:api", ["service", "browser"]],
    ]),
    flows: new Map([
      ["flow:asset:api->third_party:stripe", [true]],
      ["flow:asset:api->asset:service", [true]],
      ["flow:asset:api->asset:db", []],
    ]),
  };

  it("scores boundary assignment and crossing detection separately, with the cause of each miss", () => {
    const labels = file([
      label({ id: "hit" }),
      label({ id: "mixed", subject_key: "asset:api", expected_boundary_kind: "service" }),
      label({ id: "missing", subject_key: "third_party:paypal" }),
      flowLabel("crosses", "flow:asset:api->third_party:stripe", true),
      flowLabel("inside", "flow:asset:api->asset:service", false),
      flowLabel("unknown_end", "flow:asset:api->asset:db", true),
    ]);
    const score = scoreBoundaryLabels(labels, predicted);
    expect(score.elements).toMatchObject({ labels: 3, hits: 1 });
    expect(score.flows).toMatchObject({ labels: 3, hits: 1, truePositives: 1, falsePositives: 1, falseNegatives: 1 });
    expect(score.missesByCause).toEqual({ element_missing: 1, no_boundary: 1, wrong_kind: 1, wrong_crossing: 1 });
    expect(score.outcomes.find((o) => o.id === "mixed")?.predicted).toBe("browser+service");
  });

  it("counts only the chosen review states", () => {
    const labels = file([label({ id: "a" }), label({ id: "b", subject_key: "asset:api", expected_boundary_kind: "service", review_state: "rejected" })]);
    expect(scoreBoundaryLabels(labels, predicted).elements.labels).toBe(1);
  });
});

describe("committed boundary label files", () => {
  it("parse, and name only packets that also have STRIDE labels", () => {
    const packets = listBoundaryPackets();
    expect(packets.length).toBeGreaterThan(0);
    for (const key of packets) {
      const dir = stridePacketDir(key);
      expect(loadBoundaryLabels(dir)!.labels.length).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(dir, "annotations", "stride.yaml"))).toBe(true);
    }
  });
});
