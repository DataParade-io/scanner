import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * One API component per controller or resource (components round 1). Each fixture under
 * tests/fixtures/api-groups is a small project of one framework.
 */
function fixturePath(name: string): string {
  return path.join(__dirname, "..", "..", "fixtures", "api-groups", name);
}

async function scanFixture(name: string) {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(fixturePath(name), config);
  const apis = scanResult.components.filter((c) => c.type === "asset" && c.subType === "api");
  return { scanResult, apis };
}

function lines(component: DetectedComponent): number[] {
  return component.sourceLocations.map((location) => location.startLine).sort((a, b) => a - b);
}

function byName(apis: DetectedComponent[], name: string): DetectedComponent {
  const found = apis.find((c) => c.name === name);
  if (!found) throw new Error(`no API component named ${name}; have ${apis.map((c) => c.name).join(", ")}`);
  return found;
}

describe("one API component per controller or resource", () => {
  it("Rails: groups routes.rb by controller, with the route lines as locations", async () => {
    const { scanResult, apis } = await scanFixture("rails");

    expect(apis.map((c) => c.name).sort()).toEqual([
      "Account API",
      "Admin Search API",
      "Admin Users API",
      "Issue Notes API",
      "Issues API",
      "Welcome API",
    ]);
    expect(lines(byName(apis, "Account API"))).toEqual([4, 5, 6]);
    // resources, the collection block, the inline member block and the nested route all belong to Issues.
    expect(lines(byName(apis, "Issues API"))).toEqual([8, 10, 11, 13]);
    expect(lines(byName(apis, "Issue Notes API"))).toEqual([14]);
    expect(lines(byName(apis, "Welcome API"))).toEqual([2]);
    // A redirect, a mount and a test-only route are no API.
    const allLines = apis.flatMap(lines);
    expect(allLines).not.toContain(21);
    expect(allLines).not.toContain(22);
    expect(allLines).not.toContain(23);

    // The application, not one controller, is the hub, and it exposes every controller.
    const hub = scanResult.components.find((c) => c.properties?.isMainApplication === true);
    expect(hub?.subType).not.toBe("api");
    const exposed = new Set(
      scanResult.dataFlows.filter((f) => f.sourceComponentId === hub?.id && f.type === "api_call").map((f) => f.targetComponentId),
    );
    for (const api of apis) expect(exposed.has(api.id)).toBe(true);
  });

  it("Rails: component ids are stable between scans and distinct per controller", async () => {
    const first = await scanFixture("rails");
    const second = await scanFixture("rails");
    const ids = first.apis.map((c) => `${c.name}=${c.id}`).sort();
    expect(second.apis.map((c) => `${c.name}=${c.id}`).sort()).toEqual(ids);
    expect(new Set(first.apis.map((c) => c.id)).size).toBe(first.apis.length);
  });

  it("Magento: one component per webapi.xml service class and one per controller action class", async () => {
    const { apis } = await scanFixture("magento");

    expect(apis.map((c) => c.name).sort()).toEqual([
      "Account Login API",
      "Account Management API",
      "Adminhtml Index Login API",
      "Group Repository API",
    ]);
    // Both routes of GroupRepositoryInterface, whatever the order of the route attributes.
    expect(lines(byName(apis, "Group Repository API"))).toEqual([3, 9]);
    expect(byName(apis, "Group Repository API").sourceLocations[0]?.filePath).toBe("app/code/Acme/Customer/etc/webapi.xml");
    expect(lines(byName(apis, "Account Management API"))).toEqual([15]);
    // Two action classes named Login in two directories stay two components.
    expect(byName(apis, "Account Login API").id).not.toBe(byName(apis, "Adminhtml Index Login API").id);
  });

  it("WordPress: one component per REST controller class, anchored at the class line", async () => {
    const { apis } = await scanFixture("wordpress");

    expect(apis.map((c) => c.name).sort()).toEqual(["WP_REST_Menus_Controller", "WP_REST_Widgets_Controller"]);
    // The class line first, then its register_rest_route calls. The abstract base class is no API.
    expect(lines(byName(apis, "WP_REST_Widgets_Controller"))).toEqual([2, 4, 5]);
    expect(lines(byName(apis, "WP_REST_Menus_Controller"))).toEqual([5, 7]);
  });

  it("Laravel: groups the routes of a controller class, leaves a closure route in the merged API", async () => {
    const { apis } = await scanFixture("laravel");

    expect(lines(byName(apis, "Order API"))).toEqual([4, 5]);
    expect(lines(byName(apis, "Invoice API"))).toEqual([6]);
    expect(apis.some((c) => lines(c).includes(7) && c.name !== "Order API")).toBe(true);
  });

  it("Spring: one component per controller class, with the class declaration and its handlers", async () => {
    const { apis } = await scanFixture("spring");

    expect(apis.map((c) => c.name).sort()).toEqual(["Customers API", "Orders API"]);
    expect(lines(byName(apis, "Customers API"))).toEqual([10, 13, 18]);
    expect(lines(byName(apis, "Orders API"))).toEqual([9, 12]);
  });
});
