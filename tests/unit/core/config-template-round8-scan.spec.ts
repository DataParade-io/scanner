import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { getFileLanguage } from "../../../src/ingest/file-system";

/**
 * Components round 8: a YAML config shipped as a template is read as YAML.
 */
describe("YAML config templates (components round 8)", () => {
  it("reads .example, .sample and .dist copies of a YAML file as yaml, and nothing else", () => {
    expect(getFileLanguage("config/database.yml.example")).toBe("yaml");
    expect(getFileLanguage("config/cdn.yml.sample")).toBe("yaml");
    expect(getFileLanguage("config/app.yaml.dist")).toBe("yaml");
    expect(getFileLanguage("config/settings.yml.bak")).toBeUndefined();
    expect(getFileLanguage("config/app.php.dist")).toBeUndefined();
    expect(getFileLanguage("README.example")).toBeUndefined();
  });

  it("Rails: config/database.yml.example declares the database", async () => {
    const config = createDefaultScanConfiguration({ enableAiInference: false });
    const { scanResult } = await scan(path.join(__dirname, "..", "..", "fixtures", "instances", "config-template"), config);
    const databases = scanResult.components.filter((c) => c.type === "asset" && c.subType === "database");
    expect(databases.map((c) => c.sourceLocations.map((l) => `${path.basename(l.filePath)}:${l.startLine}`))).toEqual([
      ["database.yml.example:2"],
    ]);
  });
});
