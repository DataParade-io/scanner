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

describe("Django REST framework view classes (components round 3)", () => {
  it("makes the DRF views of one resource one API, located at the routes and the view classes", async () => {
    const apis = apisOf((await scanFixture(fixturePath("api-groups", "drf"))).components);
    expect(apis.map((c) => c.name).sort()).toEqual(["Orders API", "Pages API", "Store Product API", "Upload API"]);
    // The list and detail views of orders are one API, as one viewset would be; the path( call over several lines is read.
    expect(lines(byName(apis, "Orders API"))).toEqual(["urls.py:6", "urls.py:7", "views.py:5", "views.py:9"]);
    // A view that extends another view of the module that extends APIView is a DRF view too.
    expect(lines(byName(apis, "Upload API"))).toEqual(["urls.py:13", "urls.py:14", "views.py:17", "views.py:21"]);
    // A path that names no resource is the API of its view class.
    expect(lines(byName(apis, "Store Product API"))).toEqual(["urls.py:15", "views.py:25"]);
  });

  it("keeps the routes of a Django app without DRF views one API per urls file", async () => {
    const apis = apisOf((await scanFixture(fixturePath("api-groups", "drf"))).components);
    // TemplateView is a Django page, not a DRF endpoint.
    expect(lines(byName(apis, "Pages API"))).toEqual(["urls.py:6", "urls.py:7"]);
  });
});

describe("one auth service per class that implements a framework authentication extension point (components round 3)", () => {
  it("names each strategy class and locates it at its declaration, annotations included", async () => {
    const services = (await scanFixture(fixturePath("instances", "auth-extension"))).components.filter(
      (c) => c.type === "asset" && c.subType === "auth_service" && ([] as unknown[]).concat(c.properties?.strategy).includes("framework_extension"),
    );
    expect(services.map((c) => c.name).sort()).toEqual([
      "Cookie",
      "Domain User Details Service",
      "Email Backend",
      "Profile Service",
      "Shop Social Adapter",
      "Token Authentication",
    ]);
    // Spring: the @Service annotation line starts the declaration.
    expect(lines(byName(services, "Domain User Details Service"))).toEqual(["DomainUserDetailsService.java:7-8"]);
    // Drupal, Duende IdentityServer, django-allauth and a Django authentication backend.
    expect(lines(byName(services, "Cookie"))).toEqual(["Cookie.php:8"]);
    expect(lines(byName(services, "Profile Service"))).toEqual(["ProfileService.cs:5"]);
    expect(lines(byName(services, "Shop Social Adapter"))).toEqual(["adapter.py:6"]);
    expect(lines(byName(services, "Email Backend"))).toEqual(["adapter.py:11"]);
  });

  it("joins the auth evidence inside a strategy class to that class", async () => {
    const components = (await scanFixture(fixturePath("instances", "auth-extension"))).components;
    // The Authorization header read on line 22 is inside TokenAuthentication(BaseAuthentication): one auth service.
    expect(lines(byName(components, "Token Authentication"))).toEqual(["adapter.py:20", "adapter.py:22"]);
    expect(components.some((c) => c.subType === "auth_service" && c.sourceLocations.some((l) => l.startLine === 22) && c.name !== "Token Authentication")).toBe(false);
  });

  it("leaves classes that implement other interfaces alone", async () => {
    const components = (await scanFixture(fixturePath("instances", "auth-extension"))).components;
    expect(components.some((c) => c.name.includes("Audit") || c.name === "Helper")).toBe(false);
  });
});
