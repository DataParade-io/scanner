import fs from "fs/promises";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";

async function scanSingleFileProject(fileName: string, fileContent: string) {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dp-datap-967-"));
  try {
    await fs.writeFile(path.join(projectRoot, fileName), fileContent);
    const { scanResult } = await scan(projectRoot, createDefaultScanConfiguration({ enableAiInference: false }));
    return scanResult.components.filter((component) => component.type === "third_party");
  } finally {
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
}

describe("DATAP-967: PostHog, GitLab and Amazon Cognito are detected", () => {
  it("detects PostHog from the posthog-js SDK as an analytics vendor", async () => {
    const thirdParties = await scanSingleFileProject(
      "analytics.ts",
      [
        "import posthog from 'posthog-js';",
        "export function startAnalytics(projectKey: string) {",
        "  posthog.init(projectKey, { api_host: 'https://eu.i.posthog.com' });",
        "}",
        "",
      ].join("\n"),
    );

    const posthogVendor = thirdParties.find((component) => component.name === "Posthog");
    expect(posthogVendor?.subType).toBe("analytics");
    expect(posthogVendor?.sourceLocations?.[0]?.filePath).toBe("analytics.ts");
  });

  it("detects Amazon Cognito from its AWS SDK client instead of folding it into AWS", async () => {
    const thirdParties = await scanSingleFileProject(
      "sign-in.js",
      [
        "const { CognitoIdentityProviderClient, AdminGetUserCommand } = require('@aws-sdk/client-cognito-identity-provider');",
        "const cognitoClient = new CognitoIdentityProviderClient({});",
        "exports.handler = async (event) => cognitoClient.send(new AdminGetUserCommand({ UserPoolId: event.pool, Username: event.user }));",
        "",
      ].join("\n"),
    );

    const cognitoVendor = thirdParties.find((component) => component.name === "Amazon Cognito");
    expect(cognitoVendor?.subType).toBe("auth_provider");
    expect(thirdParties.some((component) => component.name === "Aws")).toBe(false);
  });

  it("detects GitLab from a call to the gitlab.com API", async () => {
    const thirdParties = await scanSingleFileProject(
      "gitlab-client.ts",
      [
        "export async function listProjects(token: string) {",
        "  return fetch('https://gitlab.com/api/v4/projects', { headers: { Authorization: `Bearer ${token}` } });",
        "}",
        "",
      ].join("\n"),
    );

    const gitlabVendor = thirdParties.find((component) => component.name === "Gitlab");
    expect(gitlabVendor?.subType).toBe("saas_service");
  });
});
