import fs from "fs";
import path from "path";
import YAML from "yaml";

import { loadLinddunLabels } from "../../benchmark/linddun-labels";
import { listLinddunPackets } from "../../benchmark/linddun-report";
import { loadBenchmarkManifest } from "../../benchmark/manifest";

const BENCHMARK = path.join(__dirname, "../../benchmark");
const DEV_ROOT = path.join(BENCHMARK, "heldout/linddun");
const DEV_PACKETS = path.join(DEV_ROOT, "repos");
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const MODEL = /^(claude|gpt|grok|gemini|composer)-/;
const DISAGREEMENT_KINDS = new Set(["differs", "only_in_a", "only_in_b", "invalid_row"]);
const REVIEW_METHODS = new Set(["two_draft_agreement", "audit_sample", "mismatch_adjudication"]);

function packetDir(key: string, root: string = BENCHMARK): string {
  for (const folder of ["repos", "stride-packets"]) {
    const dir = path.join(root, folder, key);
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error(`no packet ${key}`);
}

function repositoriesIn(root: string): string[] {
  const dir = path.join(BENCHMARK, root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, "manifest.yaml")))
    .map((entry) => loadBenchmarkManifest(path.join(dir, entry.name)).repository.toLowerCase());
}

const mainKeys = listLinddunPackets();
const devKeys = listLinddunPackets(DEV_ROOT);

function checkLabels(repoDir: string) {
  const labels = loadLinddunLabels(repoDir)!;
  expect(labels.labels.length).toBeGreaterThan(0);
  expect(labels.scope_files.length).toBeGreaterThan(0);
  for (const label of labels.labels) {
    expect(["accepted", "needs_adjudication"]).toContain(label.review_state);
    expect(label.proposed_by).toMatch(/^two-draft agreement: /);
    expect(REVIEW_METHODS.has(label.provenance.review_method)).toBe(true);
    expect(label.provenance.reviewed_by).toMatch(MODEL);
    expect(label.provenance.adjudicated_in_run).toMatch(/^\d{8}T\d{6}Z-linddun-(benchmark|linddun-dev)-[0-9a-f]{8}\.json$/);
    if (label.provenance.review_method === "audit_sample") expect(label.provenance.audit_seed).toEqual(expect.any(Number));
    for (const loc of label.evidence) expect(labels.scope_files).toContain(loc.file_path);
  }
  expect(fs.readFileSync(path.join(repoDir, "annotations", "linddun.yaml"), "utf8")).not.toMatch(EMAIL);
}

function checkDisagreements(file: string, set: string, keys: string[]) {
  const doc = YAML.parse(fs.readFileSync(file, "utf8"));
  expect(doc.version).toBe("two-draft-disagreements/1");
  expect(doc.set).toBe(set);
  expect(Object.keys(doc.stats).sort()).toEqual([...keys].sort());
  for (const entry of doc.disagreements) {
    expect(DISAGREEMENT_KINDS.has(entry.kind)).toBe(true);
    expect(keys).toContain(entry.packet);
    expect(entry.decision).toBeNull();
  }
}

describe("LINDDUN main-set labels", () => {
  it("label the five STRIDE packets", () => {
    expect(mainKeys).toEqual(["chatwoot", "directus", "juice-shop", "marketmenow", "scanner-fixtures"]);
  });

  it.each(mainKeys)("%s: two-draft labels with model provenance, evidence in scope and no email strings", (key) => {
    checkLabels(packetDir(key));
  });

  it("lists every open disagreement between the two drafts for a person to decide", () => {
    checkDisagreements(path.join(BENCHMARK, "linddun/disagreements.yaml"), "benchmark", mainKeys);
  });
});

describe("LINDDUN development set (tests/benchmark/heldout/linddun)", () => {
  it("has the eight STRIDE development packets at the same pins", () => {
    expect(devKeys).toHaveLength(8);
    for (const key of devKeys) {
      const stride = loadBenchmarkManifest(path.join(BENCHMARK, "heldout/stride/repos", key));
      const linddun = loadBenchmarkManifest(path.join(DEV_PACKETS, key));
      expect(linddun.commit).toBe(stride.commit);
      expect(linddun.repository).toBe(stride.repository);
    }
  });

  it("shares no repository with the main corpus, the STRIDE packets, the third-party set or the components set", () => {
    const others = ["repos", "stride-packets", "heldout/third-party/repos", "heldout/components/repos"].flatMap(repositoriesIn);
    for (const key of devKeys) {
      expect(others).not.toContain(loadBenchmarkManifest(path.join(DEV_PACKETS, key)).repository.toLowerCase());
    }
  });

  it.each(devKeys)("%s: two-draft labels with model provenance, evidence in scope and no email strings", (key) => {
    checkLabels(path.join(DEV_PACKETS, key));
  });

  it("lists every open disagreement between the two drafts for a person to decide", () => {
    checkDisagreements(path.join(DEV_ROOT, "disagreements.yaml"), "linddun-dev", devKeys);
  });
});
