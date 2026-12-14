import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * Components round 7: where a framework configures its stores.
 */
async function storesOf(name: string): Promise<DetectedComponent[]> {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(path.join(__dirname, "..", "..", "fixtures", "instances", name), config);
  return scanResult.components.filter((c) => c.type === "asset" && (c.subType === "database" || c.subType === "cache"));
}

function lines(component: DetectedComponent): string[] {
  return component.sourceLocations.map((location) => `${path.basename(location.filePath)}:${location.startLine}`).sort();
}

describe("datastore configuration (components round 7)", () => {
  it("Django: the DATABASES and CACHES settings are where the project's database and caches are configured", async () => {
    const stores = await storesOf("datastore-config");
    const database = stores.find((c) => c.subType === "database" && c.sourceLocations.some((l) => l.filePath.endsWith("settings.py")));
    const cache = stores.find((c) => c.subType === "cache");
    expect(database && lines(database).filter((l) => l.startsWith("settings.py"))).toEqual(["settings.py:7"]);
    // Both branches of the if: the settings module assigns CACHES in either.
    expect(cache && lines(cache)).toEqual(["settings.py:12", "settings.py:14"]);
  });

  it("ClickHouse: createClient of @clickhouse/client opens the database", async () => {
    const stores = await storesOf("datastore-config");
    const clickhouse = stores.find((c) => c.properties.databaseType === "clickhouse");
    expect(clickhouse && lines(clickhouse)).toContain("clickhouse.js:3");
  });

  it("Prisma: the datasource block names the database engine; a generator block is no database", async () => {
    const stores = await storesOf("datastore-config");
    const mysql = stores.find((c) => c.properties.databaseType === "mysql");
    expect(mysql && lines(mysql)).toEqual(["schema.prisma:5"]);
    expect(mysql?.sourceLocations[0]?.endLine).toBe(6);
  });
});
