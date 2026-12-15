import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * Components round 6: APIs. Each fixture under tests/fixtures/api-groups is a small project of one framework.
 */
async function apisOf(name: string): Promise<DetectedComponent[]> {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(path.join(__dirname, "..", "..", "fixtures", "api-groups", name), config);
  return scanResult.components.filter((c) => c.type === "asset" && c.subType === "api");
}

function lines(component: DetectedComponent): string[] {
  return component.sourceLocations.map((location) => `${path.basename(location.filePath)}:${location.startLine}`).sort();
}

function byName(apis: DetectedComponent[], name: string): DetectedComponent {
  const found = apis.find((c) => c.name === name);
  if (!found) throw new Error(`no API component named ${name}; have ${apis.map((c) => c.name).join(", ")}`);
  return found;
}

describe("APIs (components round 6)", () => {
  it("Laravel: two controllers with one short name in two namespaces are two APIs, named by the namespace", async () => {
    const apis = await apisOf("laravel-namespaces");
    expect(lines(byName(apis, "Client Servers Startup API"))).toEqual(["api-client.php:6", "api-client.php:7"]);
    expect(lines(byName(apis, "Admin Servers Startup API"))).toEqual(["api-admin.php:6"]);
    // A controller the file does not import keeps its short name.
    expect(lines(byName(apis, "Order API"))).toEqual(["api-admin.php:7"]);
  });

  it("Drupal: a REST resource plugin is one API, at its #[RestResource] attribute and its class", async () => {
    const apis = await apisOf("drupal-rest");
    expect(apis.map((c) => c.name)).toEqual(["Order Resource API"]);
    expect(lines(apis[0]!)).toEqual(["OrderResource.php:12", "OrderResource.php:19"]);
  });
});
