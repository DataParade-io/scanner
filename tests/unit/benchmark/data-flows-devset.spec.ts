import fs from "fs";
import path from "path";
import YAML from "yaml";

import { loadAnnotations, loadBenchmarkManifest, loadLayerScopes } from "../../benchmark/manifest";

const BENCHMARK = path.join(__dirname, "../../benchmark");
const ROOT = path.join(BENCHMARK, "heldout/data-flows");
const PACKETS = path.join(ROOT, "repos");
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const PERMISSIVE = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause"]);
const DISAGREEMENT_KINDS = new Set(["differs", "only_in_a", "only_in_b", "invalid_row", "categories_differ"]);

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

describe("data-flows development set (tests/benchmark/heldout/data-flows)", () => {
  it("has 6 to 8 packets", () => {
    expect(keys.length).toBeGreaterThanOrEqual(6);
    expect(keys.length).toBeLessThanOrEqual(8);
  });

  it("shares no repository with the main corpus, the third-party set or the components set", () => {
    const others = ["repos", "heldout/third-party/repos", "heldout/components/repos"].flatMap(repositoriesIn);
    for (const key of keys) {
      expect(others).not.toContain(loadBenchmarkManifest(path.join(PACKETS, key)).repository.toLowerCase());
    }
  });

  it("lists every open disagreement between the two drafts for a person to decide", () => {
    const doc = YAML.parse(fs.readFileSync(path.join(ROOT, "disagreements.yaml"), "utf8"));
    expect(doc.version).toBe("two-draft-disagreements/1");
    expect(doc.set).toBe("data-flows-dev");
    const ids = new Set<string>();
    for (const entry of doc.disagreements) {
      expect(DISAGREEMENT_KINDS.has(entry.kind)).toBe(true);
      expect(keys).toContain(entry.packet);
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
      expect(entry.draft_a ?? entry.draft_b).toBeDefined();
    }
  });

  describe.each(keys)("%s", (key) => {
    const repoDir = path.join(PACKETS, key);

    it("pins a full commit and a permissive licence", () => {
      const manifest = loadBenchmarkManifest(repoDir);
      expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(PERMISSIVE.has(manifest.license)).toBe(true);
      expect(manifest.coverage.layers).toEqual(["data_flows"]);
    });

    it("has accepted two-draft flow labels with typed endpoints and unique ids", () => {
      const records = loadAnnotations(repoDir, "data_flows");
      expect(records.length).toBeGreaterThan(0);
      expect(new Set(records.map((record) => record.id)).size).toBe(records.length);
      for (const record of records) {
        // Data flows label pass 3 (2026-12-15) read the records in full: a record it changed or confirmed
        // carries `full_read` (reviewer claude-sonnet-5.5, the two-draft reviewer kept in prior_reviewed_by),
        // and a record the code showed to be no flow is rejected.
        if (record.provenance.review_method === "full_read") {
          expect(["accepted", "rejected"]).toContain(record.provenance.review_state);
          expect(record.provenance.reviewed_by).toBe("claude-sonnet-5.5");
          expect(String(record.provenance.reviewed_at)).toContain("2026-12-15");
        } else {
          expect(record.provenance.review_state).toBe("accepted");
          expect(record.provenance.review_method).toBe("two_draft_agreement");
          expect(record.provenance.reviewed_by).toBe("claude-opus-5.5");
          expect(String(record.provenance.reviewed_at)).toContain("2026-12-14");
        }
        const canonical = record.flow_canonical!;
        const { source, target } = canonical.endpoints;
        expect(canonical.identity_key).toBe(
          `flow:${source.component_type}:${source.component_subtype}->${target.component_type}:${target.component_subtype}`,
        );
        expect(record.subject.key).toBe(canonical.identity_key);
        expect(record.evidence.start_line).toBeLessThanOrEqual(record.evidence.end_line);
      }
    });

    it("scores precision only in files whose flows both drafts agree on", () => {
      const scope = loadLayerScopes(repoDir).get("data_flows");
      expect(scope).toBeDefined();
      const doc = YAML.parse(fs.readFileSync(path.join(ROOT, "disagreements.yaml"), "utf8"));
      const disputed = new Set<string>(
        doc.disagreements
          .filter((entry: { packet: string; kind: string }) => entry.packet === key && entry.kind !== "categories_differ")
          .flatMap((entry: { draft_a?: { file?: string }; draft_b?: { file?: string } }) => [entry.draft_a?.file, entry.draft_b?.file])
          .filter(Boolean),
      );
      for (const file of scope!.exhaustive_scope_files) {
        expect(disputed.has(file)).toBe(false);
      }
    });

    it("contains no email address strings", () => {
      for (const file of ["manifest.yaml", "layer-scopes.yaml", "annotations/data_flows.yaml"]) {
        expect(fs.readFileSync(path.join(repoDir, file), "utf8")).not.toMatch(EMAIL);
      }
    });
  });
});
