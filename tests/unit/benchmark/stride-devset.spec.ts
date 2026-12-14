import fs from "fs";
import path from "path";
import YAML from "yaml";

import { loadBenchmarkManifest } from "../../benchmark/manifest";
import { loadStrideLabels } from "../../benchmark/stride-labels";

const BENCHMARK = path.join(__dirname, "../../benchmark");
const ROOT = path.join(BENCHMARK, "heldout/stride");
const PACKETS = path.join(ROOT, "repos");
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const PERMISSIVE = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause"]);
const DISAGREEMENT_KINDS = new Set(["differs", "only_in_a", "only_in_b", "invalid_row"]);
const CATEGORIES_BY_KIND: Record<string, string[]> = {
  external_entity: ["S", "R"],
  process: ["S", "T", "R", "I", "D", "E"],
  data_store: ["T", "R", "I", "D"],
  data_flow: ["T", "I", "D"],
};

const keys = fs.existsSync(PACKETS)
  ? fs
      .readdirSync(PACKETS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  : [];

function repositoriesIn(root: string): string[] {
  const dir = path.join(BENCHMARK, root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, "manifest.yaml")))
    .map((entry) => loadBenchmarkManifest(path.join(dir, entry.name)).repository.toLowerCase());
}

describe("STRIDE development set (tests/benchmark/heldout/stride)", () => {
  it("has 6 to 8 packets", () => {
    expect(keys.length).toBeGreaterThanOrEqual(6);
    expect(keys.length).toBeLessThanOrEqual(8);
  });

  it("shares no repository with the main corpus, the STRIDE packets, the third-party set or the components set", () => {
    const others = ["repos", "stride-packets", "heldout/third-party/repos", "heldout/components/repos"].flatMap(repositoriesIn);
    for (const key of keys) {
      expect(others).not.toContain(loadBenchmarkManifest(path.join(PACKETS, key)).repository.toLowerCase());
    }
  });

  it("lists every open disagreement between the two drafts for a person to decide", () => {
    const doc = YAML.parse(fs.readFileSync(path.join(ROOT, "disagreements.yaml"), "utf8"));
    expect(doc.version).toBe("two-draft-disagreements/1");
    expect(doc.set).toBe("stride-dev");
    for (const entry of doc.disagreements) {
      expect(DISAGREEMENT_KINDS.has(entry.kind)).toBe(true);
      expect(keys).toContain(entry.packet);
      expect(entry.decision).toBeNull();
    }
  });

  describe.each(keys)("%s", (key) => {
    const repoDir = path.join(PACKETS, key);

    it("pins a full commit and a permissive licence", () => {
      const manifest = loadBenchmarkManifest(repoDir);
      expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(PERMISSIVE.has(manifest.license)).toBe(true);
    });

    it("has two-draft STRIDE labels, accepted or held back by the audit, whose category applies to the element kind", () => {
      const labels = loadStrideLabels(repoDir)!;
      expect(labels.labels.length).toBeGreaterThan(0);
      for (const label of labels.labels) {
        if (label.review_state === "needs_adjudication") {
          expect(label.rationale).toContain("Audit (seed 20261214");
        } else {
          expect(label.review_state).toBe("accepted");
        }
        expect(label.proposed_by).toMatch(/^two-draft agreement: /);
        expect(CATEGORIES_BY_KIND[label.element_kind]).toContain(label.category);
      }
    });

    it("contains no email address strings", () => {
      for (const file of ["manifest.yaml", "annotations/stride.yaml"]) {
        expect(fs.readFileSync(path.join(repoDir, file), "utf8")).not.toMatch(EMAIL);
      }
    });
  });

  it("marks the deliberately vulnerable app as an example app with public sources", () => {
    const labels = loadStrideLabels(path.join(PACKETS, "nodegoat"))!;
    expect(labels.example_app).toBe(true);
    for (const label of labels.labels) {
      expect(label.public_source?.url).toMatch(/^https:\/\/github\.com\/OWASP\/NodeGoat\/blob\/c5cb68a7084e4ae7dcc60e6a98768720a81841e8\//);
    }
  });
});
