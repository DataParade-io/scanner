import {
  apiGroupOfFile,
  apiGroupOfName,
  firstResourceSegment,
  isApplicationReceiver,
  joinPaths,
  receiverBefore,
  resourceNameOfFile,
} from "../../../src/patterns/detectors/route-groups";

describe("route group naming (components round 2)", () => {
  it("names the resource of a file and skips role words", () => {
    expect(resourceNameOfFile("src/routes/user.routes.ts")).toBe("user");
    expect(resourceNameOfFile("src/routes/orders/index.js")).toBe("orders");
    expect(resourceNameOfFile("pontoon/teams/urls.py")).toBe("teams");
    expect(resourceNameOfFile("urls.py")).toBeUndefined();
  });

  it("keys a file with no name by its directory, so the urls and views of one app are one group", () => {
    expect(apiGroupOfFile("shop/orders/urls.py").apiGroup).toBe(apiGroupOfFile("shop/orders/views.py").apiGroup);
    expect(apiGroupOfFile("src/routes/users.js").apiGroup).not.toBe(apiGroupOfFile("src/routes/orders.js").apiGroup);
    expect(apiGroupOfFile("src/routes/users.js").apiGroupName).toBe("Users API");
  });

  it("names a class or a resource and drops a trailing role word", () => {
    expect(apiGroupOfName("f.ts", "OrdersController").apiGroupName).toBe("Orders API");
    expect(apiGroupOfName("go", "users").apiGroupName).toBe("Users API");
    expect(apiGroupOfName("f.ts", "Controller").apiGroupName).toBe("Controller API");
  });

  it("reads the resource of a URL path", () => {
    expect(firstResourceSegment("/api/v1/users/{id}")).toBe("users");
    expect(firstResourceSegment("/{id}")).toBeUndefined();
    expect(firstResourceSegment("/")).toBeUndefined();
    expect(firstResourceSegment("health")).toBe("health");
  });

  it("joins a namespace segment with the resource after it (components round 3)", () => {
    expect(firstResourceSegment("/admin/users/{id}")).toBe("admin_users");
    expect(firstResourceSegment("/api/v1/admin/audit")).toBe("admin_audit");
    expect(firstResourceSegment("/admin")).toBe("admin");
    expect(firstResourceSegment("/admin/{id}")).toBe("admin");
    expect(firstResourceSegment("/users/admin")).toBe("users");
  });

  it("finds the receiver of a route call, joins paths and knows the application object", () => {
    expect(receiverBefore('r.Get("/x", h)', 2)).toBe("r");
    expect(receiverBefore('api.MapGet("/x")', 3)).toBe("api");
    expect(receiverBefore('r.With(mw).Post("/x")', 11)).toBeUndefined();
    expect(joinPaths("/api/", "/users")).toBe("/api/users");
    expect(joinPaths("", "/users")).toBe("/users");
    expect(isApplicationReceiver("app")).toBe(true);
    expect(isApplicationReceiver("usersRouter")).toBe(false);
  });
});
