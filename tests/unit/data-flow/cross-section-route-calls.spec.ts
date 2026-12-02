import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import type { DetectedComponent } from "../../../src/core/types/component";

interface ScannedGraph {
  components: DetectedComponent[];
  dataFlows: DetectedDataFlow[];
}

async function scanTemporaryRepository(filesByRelativePath: Record<string, string>): Promise<ScannedGraph> {
  const temporaryRepositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-cross-section-"));
  try {
    for (const [relativePath, content] of Object.entries(filesByRelativePath)) {
      const absolutePath = path.join(temporaryRepositoryRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const { scanResult } = await runDeterministicScan(temporaryRepositoryRoot, configuration);
    return { components: scanResult.components, dataFlows: scanResult.dataFlows };
  } finally {
    fs.rmSync(temporaryRepositoryRoot, { recursive: true, force: true });
  }
}

function sectionEdges(graph: ScannedGraph): string[] {
  const componentsById = new Map(graph.components.map((component) => [component.id, component]));
  return graph.dataFlows
    .map((flow) => [componentsById.get(flow.sourceComponentId), componentsById.get(flow.targetComponentId)] as const)
    .filter(([source, target]) => source?.properties?.section_id !== target?.properties?.section_id)
    .map(([source, target]) => `${source?.properties?.section_id} -> ${target?.properties?.section_id}`);
}

const nestBackend = {
  "backend/package.json": JSON.stringify({ name: "backend", dependencies: { "@nestjs/core": "10.0.0", "@nestjs/common": "10.0.0", pg: "8.11.0" } }),
  "backend/src/database.ts": `import { Client } from "pg";
export const databaseClient = new Client({ connectionString: process.env.DATABASE_URL });
`,
  "backend/src/main.ts": `import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api");
  await app.listen(3000);
}
bootstrap();
`,
  "backend/src/orders/orders.controller.ts": `import { Controller, Get, Post, Param, Body } from "@nestjs/common";
@Controller("orders")
export class OrdersController {
  @Get(":id")
  findOne(@Param("id") id: string) { return { id }; }
  @Post()
  create(@Body() body: unknown) { return body; }
}
`,
};

const frontendCallingOrders = `const ORDERS_PATH = "/api/orders";
export async function loadOrder(orderId: string) {
  const response = await fetch(\`\${getApiUrl()}\${ORDERS_PATH}/\${orderId}\`);
  return response.json();
}
export async function placeOrder(order: unknown) {
  return fetch(\`\${getApiUrl()}/api/orders\`, { method: "POST", body: JSON.stringify(order) });
}
function getApiUrl() { return process.env.NEXT_PUBLIC_API_URL ?? ""; }
`;

describe("calls between workspace sections matched by route (DATAP-968)", () => {
  it("draws one frontend -> backend edge when the frontend calls a route the backend declares", async () => {
    const graph = await scanTemporaryRepository({
      ...nestBackend,
      "frontend/package.json": JSON.stringify({ name: "frontend", dependencies: { next: "15.0.0", react: "19.0.0" } }),
      "frontend/lib/orders.ts": frontendCallingOrders,
    });
    expect(sectionEdges(graph)).toEqual(["frontend -> backend"]);
    const edge = graph.dataFlows.find((flow) => flow.targetScopeReason === "cross-section-route-match")!;
    expect(edge.targetScope).toBe("cross_section_internal");
    const database = graph.components.find((component) => component.subType === "database")!;
    expect(graph.dataFlows.some((flow) => flow.sourceComponentId === edge.targetComponentId && flow.targetComponentId === database.id)).toBe(true);
    expect(edge.description).toBe("Calls 2 routes on backend: /api/orders, /api/orders/:param");
    expect(edge.sourceLocations?.map((location) => `${location.filePath}:${location.startLine}`)).toEqual([
      "frontend/lib/orders.ts:3",
      "frontend/lib/orders.ts:7",
    ]);
  });

  it("draws nothing when the backend declares no matching route", async () => {
    const graph = await scanTemporaryRepository({
      ...nestBackend,
      "frontend/package.json": JSON.stringify({ name: "frontend", dependencies: { next: "15.0.0", react: "19.0.0" } }),
      "frontend/lib/invoices.ts": frontendCallingOrders.split("/api/orders").join("/api/invoices"),
    });
    expect(sectionEdges(graph)).toEqual([]);
  });

  it("ignores templates whose base is not a URL, such as file paths", async () => {
    const graph = await scanTemporaryRepository({
      ...nestBackend,
      "tools/package.json": JSON.stringify({ name: "tools" }),
      "tools/src/copy.ts": `import fs from "fs";
export function copyFixture(rootDirectory: string) {
  return fs.readFileSync(\`\${rootDirectory}/api/orders\`, "utf8");
}
`,
    });
    expect(sectionEdges(graph)).toEqual([]);
  });
});
