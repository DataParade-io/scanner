import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * Components round 4: datastores. Each fixture under tests/fixtures/instances is a small project.
 */
function fixturePath(name: string): string {
  return path.join(__dirname, "..", "..", "fixtures", "instances", name);
}

async function storesOf(name: string): Promise<DetectedComponent[]> {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(fixturePath(name), config);
  return scanResult.components.filter((c) => c.type === "asset" && (c.subType === "database" || c.subType === "cache"));
}

function lines(component: DetectedComponent): string[] {
  return component.sourceLocations
    .map((location) => `${path.basename(location.filePath)}:${location.startLine}${location.endLine && location.endLine !== location.startLine ? `-${location.endLine}` : ""}`)
    .sort();
}

describe("datastores (components round 4)", () => {
  it("Spring: an @EnableCaching configuration class and its createCache calls are the cache", async () => {
    const stores = await storesOf("spring-cache");
    expect(stores.map((c) => `${c.subType}:${c.name}`)).toEqual(["cache:Spring Cache"]);
    expect(lines(stores[0]!)).toEqual(["CacheConfiguration.java:14", "CacheConfiguration.java:8-10"]);
  });

  it("Redis is a cache in TypeScript as in Ruby", async () => {
    const stores = await storesOf("redis-ts");
    expect(stores.map((c) => `${c.subType}:${c.name}`)).toEqual(["cache:Redis"]);
  });

  it("C#: a global using is evidence only in the file that declares it", async () => {
    const stores = await storesOf("global-usings");
    expect(stores).toHaveLength(1);
    // BasketItem.cs uses nothing of Redis: the global using of GlobalUsings.cs:2 is not a location there.
    expect(lines(stores[0]!)).toEqual(["BasketStore.cs:5", "GlobalUsings.cs:2", "Shop.csproj:3"]);
  });

  it(".NET Aspire: each named connection of one engine is its own store, located at its registration", async () => {
    const stores = await storesOf("aspire");
    expect(stores.map((c) => `${c.subType}:${c.name}`).sort()).toEqual(["cache:Redis", "database:Catalog", "database:Identity"]);
    const byName = new Map(stores.map((c) => [c.name, c]));
    expect(lines(byName.get("Catalog")!)).toEqual(["Program.cs:3"]);
    expect(lines(byName.get("Identity")!)).toEqual(["Program.cs:4"]);
    expect(byName.get("Catalog")!.properties.connectionName).toBe("catalogdb");
  });
});
