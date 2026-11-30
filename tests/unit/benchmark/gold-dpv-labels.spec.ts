import fs from "fs";
import path from "path";

import { loadAnnotations } from "../../benchmark/manifest";
import { listBenchmarkRepoKeys } from "../../benchmark/run-benchmark";
import { isPersonalDataConcept, personalDataAncestry } from "../../../src/pii-signals/personal-data-taxonomy";

/**
 * Ground truth names personal data with taxonomy concepts (DATAP-947). `legacy-key:` labels
 * record where a row came from and are not types.
 */

const BENCHMARK_ROOT = path.join(__dirname, "..", "..", "benchmark");

describe("corpus gold uses DPV concepts", () => {
  const repos = listBenchmarkRepoKeys(BENCHMARK_ROOT);

  it("labels occurrences and data items, and keys occurrences, with taxonomy concepts", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const repo of repos) {
      const repoDir = path.join(BENCHMARK_ROOT, "repos", repo);
      for (const layer of ["occurrences", "data_items"]) {
        if (!fs.existsSync(path.join(repoDir, "annotations", `${layer}.yaml`))) continue;
        for (const annotation of loadAnnotations(repoDir, layer)) {
          for (const label of annotation.expected.labels) {
            if (label.startsWith("legacy-key:")) continue;
            checked += 1;
            if (!isPersonalDataConcept(label)) problems.push(`${repo}/${annotation.id}: label '${label}'`);
          }
          if (layer === "occurrences") {
            const type = annotation.subject.key.replace(/^occurrence:/, "");
            if (!isPersonalDataConcept(type)) problems.push(`${repo}/${annotation.id}: key '${annotation.subject.key}'`);
          }
          const candidate = annotation.candidate?.kind === "data_item" ? annotation.candidate : undefined;
          if (candidate?.proposed_concept_leaf) {
            const leaf = candidate.proposed_concept_leaf;
            if (!isPersonalDataConcept(leaf)) {
              problems.push(`${repo}/${annotation.id}: leaf '${leaf}'`);
            } else if (JSON.stringify(candidate.proposed_ancestry) !== JSON.stringify(personalDataAncestry(leaf))) {
              problems.push(`${repo}/${annotation.id}: ancestry ${candidate.proposed_ancestry.join(" > ")} is not the taxonomy's`);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(problems).toEqual([]);
  });
});
