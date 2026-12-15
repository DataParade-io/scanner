import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import type { DetectedComponent } from "../../../src/core/types/component";

/**
 * One API component per controller, router or resource for Express, NestJS, Next.js, Django, Flask,
 * FastAPI, Go and ASP.NET (components round 2), and one auth service per model (instances). Each
 * fixture under tests/fixtures/api-groups and tests/fixtures/instances is a small project of one framework.
 */
function fixturePath(...parts: string[]): string {
  return path.join(__dirname, "..", "..", "fixtures", ...parts);
}

async function scanFixture(dir: string) {
  const config = createDefaultScanConfiguration({ enableAiInference: false });
  const { scanResult } = await scan(dir, config);
  const apis = scanResult.components.filter((c) => c.type === "asset" && c.subType === "api");
  return { scanResult, apis };
}

function lines(component: DetectedComponent): string[] {
  return component.sourceLocations
    .map((location) => `${path.basename(location.filePath)}:${location.startLine}`)
    .sort();
}

function byName(apis: DetectedComponent[], name: string): DetectedComponent {
  const found = apis.find((c) => c.name === name);
  if (!found) throw new Error(`no API component named ${name}; have ${apis.map((c) => c.name).join(", ")}`);
  return found;
}

function names(apis: DetectedComponent[]): string[] {
  return apis.map((c) => c.name).sort();
}

function hubOf(scanResult: Awaited<ReturnType<typeof scanFixture>>["scanResult"]): DetectedComponent | undefined {
  return scanResult.components.find((c) => c.properties?.isMainApplication === true);
}

function exposedBy(scanResult: Awaited<ReturnType<typeof scanFixture>>["scanResult"], hub: DetectedComponent | undefined): Set<string> {
  return new Set(
    scanResult.dataFlows.filter((f) => f.sourceComponentId === hub?.id && f.type === "api_call").map((f) => f.targetComponentId),
  );
}

describe("one API component per router or controller (components round 2)", () => {
  it("Express: a router module is one API; routes on the app object stay in the hub", async () => {
    const { scanResult, apis } = await scanFixture(fixturePath("api-groups", "express"));
    expect(names(apis)).toEqual(["Orders API", "Users API", "root API"]);
    expect(lines(byName(apis, "Users API"))).toEqual(["users.js:4", "users.js:5", "users.js:6"]);
    // The router variable can be named usersRouter, ordersRouter: the module is the API.
    expect(lines(byName(apis, "Orders API"))).toEqual(["orders.js:4", "orders.js:5"]);
    // The application object of the file that calls express() is the hub and keeps its own route.
    const hub = hubOf(scanResult);
    expect(hub?.name).toBe("root API");
    expect(lines(hub!)).toEqual(["server.js:6"]);
    const exposed = exposedBy(scanResult, hub);
    expect(exposed.has(byName(apis, "Users API").id)).toBe(true);
    expect(exposed.has(byName(apis, "Orders API").id)).toBe(true);
  });

  it("NestJS: a controller class is one API, named by the class", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "nest"));
    expect(names(apis)).toEqual(["Cats API", "Dogs API"]);
    expect(lines(byName(apis, "Cats API"))).toEqual(["cats.controller.js:3", "cats.controller.js:5", "cats.controller.js:8"]);
    expect(lines(byName(apis, "Dogs API"))).toEqual(["cats.controller.js:12", "cats.controller.js:14"]);
  });

  it("Next.js: the first segment under api is one API, for app and pages routers", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "next"));
    expect(names(apis)).toEqual(["Health API", "Teams API", "Users API"]);
    // users/route.ts (two handlers) and users/[id]/route.ts are one API.
    expect(lines(byName(apis, "Users API"))).toEqual(["route.ts:1", "route.ts:1", "route.ts:5"]);
  });

  it("Django: the routes of one urls file are one API; an include() mounts and is no API", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "django"));
    expect(names(apis)).toEqual(["Carts API", "Orders API"]);
    // path("", ...) with an empty route string is a route too.
    expect(lines(byName(apis, "Carts API"))).toEqual(["urls.py:6"]);
    expect(lines(byName(apis, "Orders API"))).toEqual(["urls.py:6", "urls.py:7"]);
  });

  it("Flask: a Blueprint is one API; the route on the app object is not", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "flask"));
    expect(names(apis)).toEqual(["Orders API", "Users API"]);
    expect(lines(byName(apis, "Users API"))).toEqual(["users.py:12", "users.py:7"]);
  });

  it("FastAPI: an APIRouter is one API, named by its prefix, then its tag, then its file", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "fastapi"));
    // The prefix /api/v1/users wins over the tag; the router without a prefix takes its tag.
    expect(names(apis)).toEqual(["Items API", "Users API"]);
    expect(lines(byName(apis, "Users API"))).toEqual(["users.py:12", "users.py:7"]);
  });

  it("Go: a route block or path prefix is one API per resource", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "go"));
    expect(names(apis)).toEqual(["Health API", "Orders API", "Users API"]);
    // r.Route("/users", ...) and the nested r.Route("/{id}", ...) are the Users API; r.With(mw).Post is a route too.
    // The r.Route("/users", ...) line names the resource and is a location of the API (round 3).
    expect(lines(byName(apis, "Users API"))).toEqual(["router.go:12", "router.go:13", "router.go:14", "router.go:16"]);
    expect(lines(byName(apis, "Orders API"))).toEqual(["router.go:19"]);
  });

  it("ASP.NET: a controller class is one API at its class line; a MapGroup is one API", async () => {
    const { apis } = await scanFixture(fixturePath("api-groups", "aspnet"));
    expect(names(apis)).toEqual(["Cart API", "Orders API"]);
    // The class line (5) anchors the controller next to its two actions.
    expect(lines(byName(apis, "Cart API"))).toEqual(["CartController.cs:11", "CartController.cs:5", "CartController.cs:8"]);
    expect(lines(byName(apis, "Orders API"))).toEqual(["OrdersApi.cs:8", "OrdersApi.cs:9"]);
  });

  it("component ids are stable between scans and distinct per router", async () => {
    const first = await scanFixture(fixturePath("api-groups", "express"));
    const second = await scanFixture(fixturePath("api-groups", "express"));
    const ids = first.apis.map((c) => `${c.name}=${c.id}`).sort();
    expect(second.apis.map((c) => `${c.name}=${c.id}`).sort()).toEqual(ids);
    expect(new Set(first.apis.map((c) => c.id)).size).toBe(first.apis.length);
  });
});

describe("one auth service per model (components round 2)", () => {
  it("Rails: has_secure_password and devise in three models are three auth services, each with its own bcrypt calls", async () => {
    const { scanResult } = await scanFixture(fixturePath("instances", "rails-auth"));
    const auth = scanResult.components.filter((c) => c.type === "asset" && c.subType === "auth_service");
    // Customer and Staff read the same strategy (bcrypt) and stay two components.
    expect(auth.map((c) => c.name).sort()).toEqual(["Admin User Auth", "Customer Auth", "Staff Auth"]);
    expect(new Set(auth.map((c) => c.id)).size).toBe(3);
    const customer = auth.find((c) => c.name === "Customer Auth")!;
    expect(customer.sourceLocations.map((l) => `${path.basename(l.filePath)}:${l.startLine}`).sort()).toEqual(["customer.rb:2", "customer.rb:5"]);
  });
});
