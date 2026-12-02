import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";

async function thirdPartyNamesInScanOf(filesByRelativePath: Record<string, string>): Promise<string[]> {
  const temporaryRepositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-own-domain-"));
  try {
    for (const [relativePath, content] of Object.entries(filesByRelativePath)) {
      const absolutePath = path.join(temporaryRepositoryRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const result = await runDeterministicScan(temporaryRepositoryRoot, configuration);
    return result.scanResult.components.filter((component) => component.type === "third_party").map((component) => component.name);
  } finally {
    fs.rmSync(temporaryRepositoryRoot, { recursive: true, force: true });
  }
}

const pageMetadataNamingTheCompanySite = `export const metadata = {
  openGraph: { type: "website", url: "https://acmewidgets.io" },
};
`;

describe("a TypeScript URL on the repository's own domain (DATAP-968)", () => {
  it("is not a vendor named after the company when package.json declares the domain", async () => {
    const thirdPartyNames = await thirdPartyNamesInScanOf({
      "package.json": JSON.stringify({ name: "shop", homepage: "https://acmewidgets.io" }),
      "app/layout.tsx": pageMetadataNamingTheCompanySite,
    });
    expect(thirdPartyNames.map((name) => name.toLowerCase())).not.toContainEqual(expect.stringContaining("acmewidgets"));
  });

  it("is still a vendor when nothing in the repository declares the domain", async () => {
    const thirdPartyNames = await thirdPartyNamesInScanOf({
      "package.json": JSON.stringify({ name: "shop" }),
      "app/layout.tsx": pageMetadataNamingTheCompanySite,
    });
    expect(thirdPartyNames.map((name) => name.toLowerCase())).toContainEqual(expect.stringContaining("acmewidgets"));
  });
});
