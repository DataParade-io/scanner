import fs from "fs";
import os from "os";
import path from "path";

import {
  isPythonRequirementsFile,
  parsePythonDependencyManifests,
} from "../../../../src/analyzers/python/dependency-manifests";
import { extractPackagesFromPyprojectToml } from "../../../../src/analyzers/python/manifest-parsers";
import { manifestSpanNames } from "../../../../src/analyzers/shared/manifest-span";

describe("Python manifests other than requirements*.txt (round 5)", () => {
  it.each([
    ["requirements.txt", true],
    ["requirements-dev.txt", true],
    ["dev-requirements.txt", true],
    ["requirements.in", true],
    ["requirements/deploy.txt", true],
    ["requirements/base.in", true],
    ["reqs/prod.txt", true],
    ["requirements/constraints.txt", false],
    ["requirements.lock.txt", false],
    ["docs/notes.txt", false],
    ["src/deploy.txt", false],
    ["robots.txt", false],
  ])("%s -> %s", (file, expected) => {
    expect(isPythonRequirementsFile(file)).toBe(expected);
  });

  it("reads optional extras, dependency groups and uv dev dependencies of pyproject.toml", () => {
    const toml = [
      "[project]",
      'dependencies = ["requests>=2"]',
      "[project.optional-dependencies]",
      "mail = [",
      '  "sendgrid>=6",  # mail',
      '  "celery[redis]>=5",',
      "]",
      'ai = ["openai"]',
      "[dependency-groups]",
      "dev = [",
      '  "pytest",',
      '  { include-group = "lint" },',
      "]",
      "lint = []",
      "[tool.uv]",
      'dev-dependencies = ["stripe"]',
      "[tool.other]",
      'dependencies = ["not-a-dependency"]',
    ].join("\n");
    expect(manifestSpanNames(extractPackagesFromPyprojectToml(toml)).sort()).toEqual([
      "celery",
      "openai",
      "pytest",
      "requests",
      "sendgrid",
      "stripe",
    ]);
  });

  it("finds manifests in a requirements folder and pip-tools input files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "py-manifests-"));
    try {
      fs.mkdirSync(path.join(root, "requirements"));
      fs.writeFileSync(path.join(root, "requirements", "deploy.txt"), "-r base.txt\nboto3==1.0\n");
      fs.writeFileSync(path.join(root, "requirements", "constraints.txt"), "urllib3==2\n");
      fs.writeFileSync(path.join(root, "requirements.in"), "sentry-sdk\n");
      const found = await parsePythonDependencyManifests(root);
      const byFile = Object.fromEntries(found.map((m) => [m.manifestRelativePath, manifestSpanNames(m.packages)]));
      expect(byFile).toEqual({
        "requirements/deploy.txt": ["boto3"],
        "requirements.in": ["sentry-sdk"],
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
