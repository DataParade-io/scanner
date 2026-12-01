import fs from "fs";
import os from "os";
import path from "path";

import type { DetectedComponent } from "../../../src/core/types/component";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import { discoverServiceSections } from "../../../src/core/sectioning/discover-service-sections";
import { fillMainApplicationPropertiesFromSectionEvidence } from "../../../src/classifier/section-application-properties";
import { propagateFlowDataCategoriesToReceivingThirdParties } from "../../../src/data-flow/flow-data-categories";
import { enhanceComponent } from "../../../src/classifier/enhance";

function component(
  overrides: Partial<DetectedComponent> & Pick<DetectedComponent, "id" | "name" | "type">,
): DetectedComponent {
  return {
    confidence: 0.9,
    detectedFrom: [],
    sourceLocations: [],
    properties: {},
    ...overrides,
  };
}

describe("properties the repo states outright (DATAP-969)", () => {
  it("gives a section's main application the language of its source files and the version and repository in its package.json", async () => {
    const repositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-section-properties-"));
    try {
      fs.mkdirSync(path.join(repositoryRoot, "services", "billing"), { recursive: true });
      fs.writeFileSync(
        path.join(repositoryRoot, "services", "billing", "package.json"),
        ['{', '  "name": "billing",', '  "version": "2.3.1",', '  "repository": "github:acme/billing"', '}', ''].join("\n"),
      );
      const { sections } = await discoverServiceSections(repositoryRoot);
      const billingSection = sections.find((section) => section.packageName === "billing");
      expect(billingSection).toBeDefined();

      const filled = fillMainApplicationPropertiesFromSectionEvidence(
        [
          component({
            id: "app",
            name: "billing",
            type: "asset",
            subType: "application",
            properties: { section_id: billingSection!.id, isMainApplication: true },
          }),
          component({
            id: "api",
            name: "billing API",
            type: "asset",
            subType: "api",
            sourceLocations: [
              { filePath: "services/billing/src/routes.ts", startLine: 4, endLine: 4 },
              { filePath: "services/billing/src/invoices.ts", startLine: 9, endLine: 9 },
              { filePath: "services/billing/scripts/seed.py", startLine: 1, endLine: 1 },
            ],
            properties: { section_id: billingSection!.id },
          }),
        ],
        sections,
      );

      const application = filled.find((candidate) => candidate.id === "app")!;
      expect(application.properties.programming_language).toBe("TypeScript");
      expect(application.properties.version).toBe("2.3.1");
      expect(application.properties.repository_url).toBe("https://github.com/acme/billing");
      expect(application.properties.propertyEvidence).toMatchObject({
        version: [{ filePath: "services/billing/package.json", startLine: 3, endLine: 3 }],
        repository_url: [{ filePath: "services/billing/package.json", startLine: 4, endLine: 4 }],
      });
      expect(filled.find((candidate) => candidate.id === "api")!.properties.programming_language).toBeUndefined();
    } finally {
      fs.rmSync(repositoryRoot, { recursive: true, force: true });
    }
  });

  it("leaves the application's language unknown when its section has no source files", () => {
    const filled = fillMainApplicationPropertiesFromSectionEvidence(
      [component({ id: "app", name: "docs", type: "asset", subType: "application", properties: { section_id: "docs", isMainApplication: true } })],
      [],
    );
    expect(filled[0].properties.programming_language).toBeUndefined();
  });

  it("gives a vendor the data categories its inbound flows carry, citing the flow's lines", () => {
    const sendgrid = component({ id: "sendgrid", name: "Sendgrid", type: "third_party", properties: { data_categories_received: [] } });
    const sentry = component({ id: "sentry", name: "Sentry", type: "third_party", properties: { data_categories_received: [] } });
    const backend = component({ id: "backend", name: "backend", type: "asset", subType: "application" });
    const flows = [
      {
        id: "flow_mail",
        sourceComponentId: "backend",
        targetComponentId: "sendgrid",
        type: "api_call",
        confidence: 0.9,
        dataCategories: ["pd:EmailAddress", "dpx:FirstName"],
        sourceLocations: [{ filePath: "src/mail.ts", startLine: 12, endLine: 14 }],
      },
      {
        id: "flow_errors",
        sourceComponentId: "backend",
        targetComponentId: "sentry",
        type: "api_call",
        confidence: 0.9,
        sourceLocations: [{ filePath: "src/errors.ts", startLine: 3, endLine: 3 }],
      },
    ] as unknown as DetectedDataFlow[];

    propagateFlowDataCategoriesToReceivingThirdParties([sendgrid, sentry, backend], flows);

    expect(sendgrid.properties.data_categories_received).toEqual(["dpx:FirstName", "pd:EmailAddress"]);
    expect(sendgrid.properties.propertyEvidence).toMatchObject({
      data_categories_received: [{ filePath: "src/mail.ts", startLine: 12, endLine: 14 }],
    });
    expect(sentry.properties.data_categories_received).toEqual([]);
  });

  it("names the cloud of a store only one cloud sells, and no cloud for one that runs anywhere", () => {
    const dynamo = enhanceComponent(
      component({
        id: "dynamo",
        name: "Dynamo",
        type: "asset",
        subType: "database",
        sourceLocations: [{ filePath: "src/sessions.ts", startLine: 2, endLine: 2 }],
        properties: { client: "dynamodb", databaseType: "dynamodb" },
      }),
    );
    const postgres = enhanceComponent(
      component({
        id: "pg",
        name: "Pg",
        type: "asset",
        subType: "database",
        sourceLocations: [{ filePath: "src/db.ts", startLine: 2, endLine: 2 }],
        properties: { client: "pg", databaseType: "postgres" },
      }),
    );
    expect(dynamo.properties.cloud_provider).toBe("aws");
    expect(postgres.properties.cloud_provider).toBeNull();
  });
});
