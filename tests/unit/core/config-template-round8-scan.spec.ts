import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { FileInfo } from "../../../src/core/types/file";
import { buildPersonalDataInventoryFromIngest } from "../../../src/eval-layers/personal-data-inventory";
import { getFileLanguage } from "../../../src/ingest/file-system";

function yamlFile(filePath: string, content: string): FileInfo {
  return { path: filePath, name: path.basename(filePath), content, language: "yaml", size: content.length };
}

function codeHits(file: FileInfo): string[] {
  return buildPersonalDataInventoryFromIngest([file], [])
    .hits.filter((hit) => hit.location === "code")
    .map((hit) => `${hit.id}:${hit.evidence.startLine}`);
}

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

  it("a template's commented-out samples, comment prose, empty values and your-placeholders are not occurrences", () => {
    const content = [
      "production:",
      "  username: root",
      '  password: ""',
      "# Requires users to re-enter their password for sensitive actions",
      "#  password: 'postgres'",
      "cdn:",
      "  password: your api password",
      "  login: your login",
    ].join("\n");
    expect(codeHits(yamlFile("config/database.yml.example", content))).toEqual(["pd:Username:2"]);
  });

  it("a plain YAML file keeps its comment lines and its empty values as before", () => {
    const content = ["production:", "#  password: 'postgres'", '  password: ""'].join("\n");
    expect(codeHits(yamlFile("config/database.yml", content))).toEqual(["pd:Password:2", "pd:Password:3"]);
  });
});
