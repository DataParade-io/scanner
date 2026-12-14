import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * Components round 3. Each fixture under tests/fixtures/api-groups is a small project of one framework.
 */
function fixturePath(...parts: string[]): string {
  return path.join(__dirname, "..", "..", "fixtures", ...parts);
}

async function scanFixture(dir: string) {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(dir, config);
  return scanResult;
}

function apisOf(components: DetectedComponent[]): DetectedComponent[] {
  return components.filter((c) => c.type === "asset" && c.subType === "api");
}

function lines(component: DetectedComponent): string[] {
  return component.sourceLocations
    .map((location) => `${path.basename(location.filePath)}:${location.startLine}${location.endLine && location.endLine !== location.startLine ? `-${location.endLine}` : ""}`)
    .sort();
}

function byName(components: DetectedComponent[], name: string): DetectedComponent {
  const found = components.find((c) => c.name === name);
  if (!found) throw new Error(`no component named ${name}; have ${components.map((c) => c.name).join(", ")}`);
  return found;
}

describe("Go routes registered through a wrapper type (components round 3)", () => {
  it("reads the routes of a file whose package imports the framework in another file", async () => {
    const apis = apisOf((await scanFixture(fixturePath("api-groups", "go-wrapper"))).components);
    expect(apis.map((c) => c.name).sort()).toEqual([
      "Admin Audit API",
      "Admin Users API",
      "Health API",
      "Recover API",
      "Scim API",
      "User API",
    ]);
    // The block that names the resource is a location of its API; the nested /{user_id} block is not.
    expect(lines(byName(apis, "User API"))).toEqual(["api.go:12", "api.go:13", "api.go:14"]);
    expect(lines(byName(apis, "Admin Users API"))).toEqual(["api.go:19", "api.go:20", "api.go:22"]);
    expect(lines(byName(apis, "Admin Audit API"))).toEqual(["api.go:25", "api.go:26"]);
    // A method chain broken after a dot is one statement that starts on the first line.
    expect(lines(byName(apis, "Recover API"))).toEqual(["api.go:16-17"]);
    // A block mounted at a constant of another package is that package's resource.
    expect(lines(byName(apis, "Scim API"))).toEqual(["api.go:29", "api.go:30", "api.go:31"]);
  });

  it("finds no route in a package where no file imports a router, nor in a _test.go file", async () => {
    const apis = apisOf((await scanFixture(fixturePath("api-groups", "go-wrapper"))).components);
    const locations = apis.flatMap((c) => c.sourceLocations.map((l) => path.basename(l.filePath)));
    expect(locations).not.toContain("client.go");
    expect(locations).not.toContain("router.go");
    expect(locations).not.toContain("api_test.go");
  });
});
