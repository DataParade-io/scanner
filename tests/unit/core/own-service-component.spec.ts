import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { buildDiagramGraphFromScanResult } from "../../../src/core/pipeline/graph-mapping";
import { detectedComponentSchema } from "../../../src/core/schema/scan-result.schema";

function repo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "own-service-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.writeFileSync(path.join(root, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/widgetco/widgetco.git\n');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

describe("a service that the maintainers of the project run (ownService)", () => {
  const files = {
    // The project declares its own domain: its hosts are first-party, except the services of the maintainers.
    "package.json": JSON.stringify({ name: "widgetco", homepage: "https://widgetco.com" }),
    "lib/hub.rb": [
      "class WidgetHub",
      "  DEFAULT_BASE_URL = 'https://hub.widgetco.com'.freeze",
      "  def self.ping",
      "    RestClient.post(\"#{DEFAULT_BASE_URL}/ping\", {}.to_json)",
      "  end",
      "end",
    ].join("\n"),
    "lib/sender.ts": [
      "export async function send(widgetco: any, params: any) {",
      "  const analyticsUrl = env('WIDGETCO_ANALYTICS_URL', 'https://analytics.widgetco.com');",
      "  return widgetco.fetch(`${analyticsUrl}/api/v2/track`, params);",
      "}",
    ].join("\n"),
    "lib/stripe.rb": ["class Pay", "  def self.run", "    HTTParty.get('https://api.stripe.com/v1/charges')", "  end", "end"].join("\n"),
  };

  it("marks the hub of the project with ownService, and leaves the host of the operator and other vendors alone", async () => {
    const root = repo(files);
    try {
      const { scanResult } = await scan(root, createDefaultScanConfiguration({ enableAiInference: false }));
      const thirdParties = scanResult.components.filter((c) => c.type === "third_party");
      const byName = new Map(thirdParties.map((c) => [String(c.properties.serviceName), c] as const));
      expect([...byName.keys()].sort()).toEqual(["stripe", "widgetco", "widgetco_hub"]);
      expect(byName.get("widgetco")!.ownService).toBe(true);
      expect(byName.get("widgetco_hub")!.ownService).toBe(true);
      expect("ownService" in byName.get("stripe")!).toBe(false);
      for (const component of scanResult.components) expect(detectedComponentSchema.safeParse(component).success).toBe(true);
      const graph = buildDiagramGraphFromScanResult(scanResult);
      expect((graph.nodes.find((n) => n.id === byName.get("widgetco_hub")!.id)!.data as Record<string, unknown>).ownService).toBe(true);
      expect("ownService" in (graph.nodes.find((n) => n.id === byName.get("stripe")!.id)!.data as Record<string, unknown>)).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
