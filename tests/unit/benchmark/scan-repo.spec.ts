import fs from "fs";
import os from "os";
import path from "path";

import * as fileSystem from "../../../src/ingest/file-system";
import * as personalDataInventory from "../../../src/eval-layers/personal-data-inventory";
import * as matchPiiSignals from "../../../src/pii-signals/match-pii-signals";
import { scanRepoByManifestLayers } from "../../benchmark/scan-repo";

describe("benchmark/scanRepoByManifestLayers personal-data inventory", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "scanner-scan-repo-"));
    fs.writeFileSync(path.join(tempDir, "a.yml"), "username: app\n");
    fs.writeFileSync(path.join(tempDir, "b.yml"), "password: secret\n");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it("matches personal-data signals once and projects all requested layers", async () => {
    const inventorySpy = jest.spyOn(personalDataInventory, "buildPersonalDataInventory");
    const matchSpy = jest.spyOn(matchPiiSignals, "matchPiiSignalsInFile");

    const result = await scanRepoByManifestLayers("fixture", tempDir, [
      "occurrences",
      "raw_hits",
      "data_items",
    ]);

    expect(inventorySpy).toHaveBeenCalledTimes(1);
    // Once per file, not once per layer; YAML has no comment-stripped second pass.
    expect(matchSpy).toHaveBeenCalledTimes(2);

    const occurrences = result.findings.filter((finding) => finding.layer === "occurrences");
    const rawHits = result.findings.filter((finding) => finding.layer === "raw-hits");
    const dataItems = result.findings.filter((finding) => finding.layer === "data-items");

    expect(occurrences.length).toBeGreaterThan(0);
    expect(rawHits.length).toBeGreaterThan(0);
    expect(dataItems.length).toBeGreaterThan(0);

    const usernameItem = dataItems.find((finding) => finding.key === "data_item:pd:Username");
    expect(usernameItem?.sourceLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file_path: "a.yml", start_line: 1, end_line: 1 }),
      ]),
    );
  });

  it("reuses orchestrator ingest when structural and personal-data layers run together", async () => {
    fs.writeFileSync(
      path.join(tempDir, "app.ts"),
      "export const userEmail = 'user@example.com';\n",
    );
    const ingestSpy = jest.spyOn(fileSystem, "ingestFileSystemWithOutcomes");
    const inventorySpy = jest.spyOn(personalDataInventory, "buildPersonalDataInventory");

    await scanRepoByManifestLayers("fixture", tempDir, ["components", "occurrences"]);

    expect(ingestSpy).toHaveBeenCalledTimes(1);
    expect(inventorySpy).not.toHaveBeenCalled();
  });
});
