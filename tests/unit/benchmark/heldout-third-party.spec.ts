import fs from "fs";
import path from "path";

import { loadBenchmarkManifest } from "../../benchmark/manifest";
import { loadThirdPartyLabels } from "../../benchmark/third-party-labels";

const BENCHMARK = path.join(__dirname, "../../benchmark");
const HELDOUT_REPOS = path.join(BENCHMARK, "heldout", "third-party", "repos");
const CORPUS_REPOS = path.join(BENCHMARK, "repos");

const keys = fs
  .readdirSync(HELDOUT_REPOS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe("held-out third-party set", () => {
  it("has packets", () => {
    expect(keys.length).toBeGreaterThanOrEqual(6);
  });

  it("shares no packet key or repository with the scored corpus", () => {
    const corpusKeys = new Set(fs.readdirSync(CORPUS_REPOS));
    const corpusRepositories = new Set(
      [...corpusKeys]
        .filter((key) => fs.existsSync(path.join(CORPUS_REPOS, key, "manifest.yaml")))
        .map((key) => loadBenchmarkManifest(path.join(CORPUS_REPOS, key)).repository.toLowerCase()),
    );
    for (const key of keys) {
      expect(corpusKeys.has(key)).toBe(false);
      const { repository } = loadBenchmarkManifest(path.join(HELDOUT_REPOS, key));
      expect(corpusRepositories.has(repository.toLowerCase())).toBe(false);
    }
  });

  it.each(keys)("%s has a valid manifest and accepted vendor labels with evidence", (key) => {
    const repoDir = path.join(HELDOUT_REPOS, key);
    const manifest = loadBenchmarkManifest(repoDir);
    expect(manifest.license).not.toMatch(/GPL|AGPL|proprietary/i);
    const labels = loadThirdPartyLabels(repoDir);
    expect(labels).not.toBeNull();
    expect(labels!.vendors.length).toBeGreaterThan(0);
    for (const vendor of labels!.vendors) {
      expect(vendor.review_state).toBe("accepted");
      expect(vendor.reviewed_by).toBeTruthy();
      const { manifest: entries, imports, call_sites } = vendor.provenance;
      expect(entries.length + imports.length + call_sites.length).toBeGreaterThan(0);
    }
  });
});
