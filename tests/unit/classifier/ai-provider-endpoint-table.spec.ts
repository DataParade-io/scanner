import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";

async function thirdPartyComponentsInScanOf(filesByRelativePath: Record<string, string>) {
  const temporaryRepositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-provider-table-"));
  try {
    for (const [relativePath, content] of Object.entries(filesByRelativePath)) {
      const absolutePath = path.join(temporaryRepositoryRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const { scanResult } = await runDeterministicScan(temporaryRepositoryRoot, configuration);
    return scanResult.components.filter((component) => component.type === "third_party");
  } finally {
    fs.rmSync(temporaryRepositoryRoot, { recursive: true, force: true });
  }
}

async function thirdPartyNamesInScanOf(filesByRelativePath: Record<string, string>): Promise<string[]> {
  return (await thirdPartyComponentsInScanOf(filesByRelativePath)).map((component) => component.name).sort();
}

describe("AI providers named by endpoint keys in a provider table (DATAP-967)", () => {
  it("detects each provider from its defaultEndpoint literal", async () => {
    const thirdPartyNames = await thirdPartyNamesInScanOf({
      "package.json": JSON.stringify({ name: "cli" }),
      "src/presets.ts": `export const PROVIDER_PRESETS = {
  openai: { family: "chat-completions", defaultEndpoint: "https://api.openai.com/v1/chat/completions" },
  anthropic: { family: "messages", defaultEndpoint: "https://api.anthropic.com/v1/messages" },
  openrouter: { family: "chat-completions", defaultEndpoint: "https://openrouter.ai/api/v1/chat/completions" },
  local: { family: "ollama-generate", defaultEndpoint: "http://localhost:11434/api/generate" },
};
`,
    });
    expect(thirdPartyNames).toEqual(["Anthropic", "Openai", "Openrouter"]);
  });

  it("does not read link fields such as docsUrl as integrations", async () => {
    const thirdPartyNames = await thirdPartyNamesInScanOf({
      "package.json": JSON.stringify({ name: "site" }),
      "src/links.ts": `export const FOOTER = { docsUrl: "https://readthedocs.example-vendor.io/start", avatarUrl: "https://images.example-cdn.net/a.png" };
`,
    });
    expect(thirdPartyNames).toEqual([]);
  });

  it("names the rule that read the endpoint in producedByRules", async () => {
    const components = await thirdPartyComponentsInScanOf({
      "package.json": JSON.stringify({ name: "cli" }),
      "src/presets.ts": `export const PRESET = { anthropic: { defaultEndpoint: "https://api.anthropic.com/v1/messages" } };
`,
    });
    const anthropic = components.find((component) => component.name === "Anthropic");
    expect(anthropic?.producedByRules).toContain("third-party-http-clients/object-url-literal-https");
  });
});
