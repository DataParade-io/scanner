import fs from "fs";
import path from "path";

import { loadAnnotations, loadBenchmarkManifest, loadLayerScopes } from "../../benchmark/manifest";

const BENCHMARK = path.join(__dirname, "../../benchmark");
const PACKETS = path.join(BENCHMARK, "heldout/components/repos");
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const PERMISSIVE = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause"]);

const keys = fs.existsSync(PACKETS)
  ? fs
      .readdirSync(PACKETS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  : [];

describe("components development set (tests/benchmark/heldout/components)", () => {
  it("has 6 to 8 packets", () => {
    expect(keys.length).toBeGreaterThanOrEqual(6);
    expect(keys.length).toBeLessThanOrEqual(8);
  });

  it("shares no repository with the main corpus or the third-party set", () => {
    const others: string[] = [];
    for (const root of ["repos", "heldout/third-party/repos"]) {
      const dir = path.join(BENCHMARK, root);
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const manifestPath = path.join(dir, entry.name, "manifest.yaml");
        if (entry.isDirectory() && fs.existsSync(manifestPath)) {
          others.push(loadBenchmarkManifest(path.join(dir, entry.name)).repository.toLowerCase());
        }
      }
    }
    for (const key of keys) {
      const manifest = loadBenchmarkManifest(path.join(PACKETS, key));
      expect(others).not.toContain(manifest.repository.toLowerCase());
    }
  });

  describe.each(keys)("%s", (key) => {
    const repoDir = path.join(PACKETS, key);

    it("pins a full commit and a permissive licence", () => {
      const manifest = loadBenchmarkManifest(repoDir);
      expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(PERMISSIVE.has(manifest.license)).toBe(true);
    });

    it("has agent-reviewed component labels with unique ids", () => {
      const records = loadAnnotations(repoDir, "components");
      expect(records.length).toBeGreaterThan(0);
      expect(new Set(records.map((record) => record.id)).size).toBe(records.length);
      for (const record of records) {
        expect(["accepted", "rejected"]).toContain(record.provenance.review_state);
        expect(String(record.provenance.reviewed_at)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        if (record.provenance.review_method === "agent_review") {
          expect(record.provenance.reviewed_by).toBe("claude-sonnet-5.5");
        } else {
          // Changed by the root-cause loop: the labeller is kept and the reviewer is a model.
          expect(["mismatch_adjudication", "audit_matched_sample"]).toContain(record.provenance.review_method);
          expect(record.provenance.prior_reviewed_by).toBe("claude-sonnet-5.5");
          expect(record.provenance.reviewed_by).toMatch(/^(claude|gpt|grok|gemini|composer)-/);
        }
        if (record.provenance.review_state === "rejected") {
          expect(record.expected.status).toBe("negative");
        }
        if (record.evidence_locations) {
          expect(record.evidence_locations[0]).toEqual(record.evidence);
        }
        if (record.uncertain) {
          expect(record.rationale).toMatch(/^Judgement call:/);
        }
      }
    });

    it("has a components layer scope", () => {
      const scope = loadLayerScopes(repoDir).get("components");
      expect(scope?.exhaustive_scope_files.length ?? 0).toBeGreaterThan(0);
    });

    it("contains no email address strings", () => {
      const files = [
        path.join(repoDir, "manifest.yaml"),
        path.join(repoDir, "layer-scopes.yaml"),
        path.join(repoDir, "annotations", "components.yaml"),
      ];
      for (const file of files) {
        expect(fs.readFileSync(file, "utf8")).not.toMatch(EMAIL);
      }
    });
  });
});
