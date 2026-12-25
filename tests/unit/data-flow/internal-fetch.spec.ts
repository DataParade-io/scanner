import type { DetectedComponent } from "../../../src/core/types/component";
import type { FileInfo } from "../../../src/core/types/file";
import { detectInternalFetchCalls } from "../../../src/data-flow/internal-fetch";

function asset(id: string, subType: string, properties: Record<string, unknown> = {}): DetectedComponent {
  return { id, name: id, type: "asset", subType, confidence: 1, detectedFrom: [], sourceLocations: [], properties: { section_id: "root", ...properties } } as unknown as DetectedComponent;
}

const backend = asset("backend", "service", { isMainApplication: true });
const ordersApi = asset("Orders API", "api", { path: "/orders" });
const homeApi = asset("Home API", "api", { path: "/" });

function targetsOfCallsIn(content: string, apis: DetectedComponent[]): string[] {
  const file: FileInfo = { path: "src/calls.ts", name: "calls.ts", language: "typescript", size: content.length, content };
  return detectInternalFetchCalls([file], [backend, ...apis], backend, 0).flows.map((flow) => flow.targetComponentId);
}

describe("Calls with a base URL expression (DATAP-1086)", () => {
  it("does not send a call to an unknown host to the first API of the application", () => {
    const content = "await fetch(`${getVendorHost()}/v0/events`, { method: 'POST' });";
    expect(targetsOfCallsIn(content, [ordersApi])).toEqual([]);
    expect(targetsOfCallsIn(content, [homeApi, ordersApi])).toEqual([]);
  });

  it("keeps a call whose path an API of the application declares", () => {
    expect(targetsOfCallsIn("await fetch(`${API_BASE_URL}/orders/42`);", [homeApi, ordersApi])).toEqual(["Orders API"]);
  });

  it("keeps a call with a path and no host inside the application", () => {
    expect(targetsOfCallsIn("await fetch('/unlisted');", [ordersApi])).toEqual(["Orders API"]);
  });
});
