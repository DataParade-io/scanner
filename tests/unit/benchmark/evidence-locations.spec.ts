import path from "path";

import { evidenceLocationsOverlap } from "../../../src/eval/canonical/identity";
import { canonicalGoldFromEvalCase } from "../../eval/canonical/bridge";
import { loadAnnotations } from "../../benchmark/manifest";
import { annotationsToEvalCases } from "../../benchmark/to-eval-cases";

describe("multi-location component gold (evidence_locations)", () => {
  const repoDir = path.join(__dirname, "../../benchmark/repos/redmine");
  const annotations = loadAnnotations(repoDir, "components");
  const issues = annotations.find((row) => row.id === "redmine-issues-api");

  it("loads the route lines of an API component and keeps the first as evidence", () => {
    expect(issues).toBeDefined();
    expect(issues!.evidence_locations!.length).toBeGreaterThan(1);
    expect(issues!.evidence).toEqual(issues!.evidence_locations![0]);
  });

  it("reaches the canonical gold with every location, and a finding on any of them overlaps", () => {
    const [evalCase] = annotationsToEvalCases([issues!], "redmine");
    const gold = canonicalGoldFromEvalCase(evalCase!);
    expect(gold.evidenceLocations).toHaveLength(issues!.evidence_locations!.length);
    const last = issues!.evidence_locations![issues!.evidence_locations!.length - 1]!;
    expect(evidenceLocationsOverlap(gold.evidenceLocations, [last])).toBe(true);
    expect(
      evidenceLocationsOverlap(gold.evidenceLocations, [
        { file_path: last.file_path, start_line: 1, end_line: 1 },
      ]),
    ).toBe(false);
  });
});
