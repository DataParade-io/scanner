import type { DetectedComponent } from "../../../src/core/types/component";
import type { FileInfo } from "../../../src/core/types/file";
import { resolveDataAccessEndpoints } from "../../../src/data-flow/data-access-endpoints";
import { detectIntraComponentLineage } from "../../../src/data-flow/intra-component-lineage";

function component(
  id: string,
  subType: string,
  locations: Array<[string, number, number]> = [],
  type: DetectedComponent["type"] = "asset",
  sectionId?: string,
): DetectedComponent {
  return {
    id,
    name: id,
    type,
    subType,
    confidence: 0.9,
    detectedFrom: [],
    sourceLocations: locations.map(([filePath, startLine, endLine]) => ({ filePath, startLine, endLine })),
    properties: sectionId ? { section_id: sectionId } : {},
  };
}

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, content, language, size: content.length };
}

function flowsOf(files: FileInfo[], components: DetectedComponent[]) {
  return detectIntraComponentLineage(files, components, 0).flows;
}

describe("data-flow/data-access-endpoints (DATAP-1040, data flows round C)", () => {
  describe("a data-access call runs from the caller to the store", () => {
    // The same shape in four languages. No line names a personal-data word: a call that reads or
    // writes the store is a flow with or without one.
    const cases: Array<{
      name: string;
      path: string;
      language: FileInfo["language"];
      lines: string[];
      line: number;
      callerSubType: string;
    }> = [
      {
        name: "Python view with a Django manager call",
        path: "shop/orders/views.py",
        language: "python",
        line: 3,
        callerSubType: "api",
        lines: ["from django.http import JsonResponse", "def list_orders(request):", "    rows = Order.objects.filter(status=request.GET['s'])", "    return JsonResponse(list(rows))"],
      },
      {
        name: "Java service with a MyBatis mapper call",
        path: "src/main/java/shop/service/impl/OrderServiceImpl.java",
        language: "java",
        line: 4,
        callerSubType: "service",
        lines: ["public class OrderServiceImpl {", "    public Order find(Long id) {", "        // load the order", "        return orderMapper.selectByPrimaryKey(id);", "    }", "}"],
      },
      {
        name: "TypeScript route handler with a Prisma call",
        path: "app/api/orders/route.ts",
        language: "typescript",
        line: 3,
        callerSubType: "api",
        lines: ["import { PrismaClient } from '@prisma/client';", "export async function GET() {", "  return prisma.order.findMany();", "}"],
      },
      {
        name: "Ruby controller with an ActiveRecord call",
        path: "app/controllers/orders_controller.rb",
        language: "ruby",
        line: 3,
        callerSubType: "api",
        lines: ["class OrdersController < ApplicationController", "  def index", "    @orders = Order.where(status: params[:status])", "  end", "end"],
      },
    ];

    it.each(cases)("$name", ({ path, language, lines, line, callerSubType }) => {
      const components = [
        component("db", "database", [[path, 1, lines.length]]),
        component("api", "api"),
        component("svc", "service"),
        component("auth", "auth_service"),
      ];
      const flow = flowsOf([file(path, language, lines)], components).find(
        (candidate) => candidate.sourceLocation && candidate.sourceLocation.startLine <= line && candidate.sourceLocation.endLine >= line,
      );
      expect(flow?.type).toBe("database_query");
      const caller = components.find((entry) => entry.subType === callerSubType);
      expect(flow?.sourceComponentId).toBe(caller?.id);
      expect(flow?.targetComponentId).toBe("db");
      expect(flow?.sourceComponentId).not.toBe(flow?.targetComponentId);
    });

    it("a component with the store at both ends is not a database flow", () => {
      const path = "src/orders.ts";
      const lines = ["import { PrismaClient } from '@prisma/client';", "export async function list() {", "  return prisma.order.findMany();", "}"];
      // Only a store is known. There is no caller, so there is no database flow.
      const flows = flowsOf([file(path, "typescript", lines)], [component("db", "database", [[path, 1, lines.length]])]);
      expect(flows.filter((flow) => flow.type === "database_query")).toEqual([]);
    });

    it("no database flow has the same component at both ends", () => {
      const path = "app/models/order.rb";
      const lines = ["class Order < ApplicationRecord", "  def self.open_for(email)", "    where(email: email).first", "  end", "end"];
      const flows = flowsOf([file(path, "ruby", lines)], [component("db", "database", [[path, 1, lines.length]]), component("svc", "service")]);
      for (const flow of flows.filter((entry) => entry.type === "database_query")) {
        expect(flow.sourceComponentId).not.toBe(flow.targetComponentId);
      }
    });
  });

  describe("caller choice", () => {
    const site = (filePath: string, line = 10) => ({ filePath, line, scopeStartLine: 8, scopeEndLine: 14 });

    it("a caller component inside the enclosing function is the source", () => {
      const path = "src/payments/charge.ts";
      const components = [
        component("db", "database", [[path, 1, 40]]),
        component("api", "api"),
        component("auth", "auth_service", [[path, 11, 11]]),
      ];
      expect(resolveDataAccessEndpoints(components, site(path))?.source.id).toBe("auth");
    });

    it("a caller component outside the enclosing function does not decide, the path does", () => {
      const path = "shop/orders/views.py";
      const components = [
        component("db", "database", [[path, 1, 40]]),
        component("api", "api", [["shop/orders/urls.py", 8, 8]]),
        component("auth", "auth_service", [[path, 30, 30]]),
      ];
      expect(resolveDataAccessEndpoints(components, site(path))?.source.id).toBe("api");
    });

    it("a file in a services directory is called by a service, a login file by an auth service", () => {
      const components = [
        component("db", "database"),
        component("api", "api"),
        component("svc", "service"),
        component("auth", "auth_service"),
      ];
      expect(resolveDataAccessEndpoints(components, site("app/services/export_service.rb"))?.source.id).toBe("svc");
      expect(resolveDataAccessEndpoints(components, site("app/Access/LoginService.php"))?.source.id).toBe("auth");
    });

    it("without a service, a service file in a server folder starts at the application and not at the API", () => {
      const lines = ["class OrderService:", "    def find(self, id):", "        return Order.objects.get(id=id)"];
      const from = (path: string) =>
        flowsOf([file(path, "python", lines)], [component("cmp_api", "api"), component("cmp_app", "application"), component("cmp_db", "database")]).map((flow) => flow.sourceComponentId);
      expect(from("server/shop/orders/service.py")).toEqual(["cmp_app"]);
      expect(from("server/shop/orders/endpoints.py")).toEqual(["cmp_api"]);
    });

    it("of two components with the same role, the one nearest by directory is the caller", () => {
      const components = [
        component("db", "database"),
        component("orders_api", "api", [["shop/orders/urls.py", 3, 3]]),
        component("users_api", "api", [["shop/users/urls.py", 3, 3]]),
      ];
      expect(resolveDataAccessEndpoints(components, site("shop/users/views.py"))?.source.id).toBe("users_api");
    });

    it("an actor, a third party and a store are never the caller", () => {
      const path = "shop/orders/views.py";
      const components = [
        component("db", "database", [[path, 10, 10]]),
        component("customer", "customer", [[path, 10, 10]], "actor"),
        component("stripe", "payment_processor", [[path, 10, 10]], "third_party"),
      ];
      expect(resolveDataAccessEndpoints(components, site(path))).toBeUndefined();
    });
  });

  describe("store choice", () => {
    it("the database nearest to the call is the target, a cache only when there is no database", () => {
      const path = "src/orders.ts";
      const base = { filePath: path, line: 10, scopeStartLine: 8, scopeEndLine: 14 };
      const withBoth = [component("svc", "service"), component("db", "database", [["src/other.ts", 1, 1]]), component("cache", "cache", [[path, 10, 10]])];
      expect(resolveDataAccessEndpoints(withBoth, base)?.target.id).toBe("db");
      const cacheOnly = [component("svc", "service"), component("cache", "cache", [[path, 10, 10]])];
      expect(resolveDataAccessEndpoints(cacheOnly, base)?.target.id).toBe("cache");
    });
  });

  describe("modules of one repository (service sections)", () => {
    // A Maven or workspace repository has a caller and a store in each module. A flow between two
    // modules is dropped later, so a call reaches the caller and the store of its own module.
    const components = [
      component("admin_app", "application", [], "asset", "admin"),
      component("admin_db", "database", [["admin/src/Config.java", 3, 3]], "asset", "admin"),
      component("portal_app", "application", [], "asset", "portal"),
      component("portal_db", "database", [["portal/src/Config.java", 3, 3]], "asset", "portal"),
    ];
    const site = { filePath: "portal/src/OrderServiceImpl.java", line: 10, scopeStartLine: 8, scopeEndLine: 14 };

    it("the caller and the store of the module that holds the file are the ends", () => {
      const ends = resolveDataAccessEndpoints(components, { ...site, sectionId: "portal" });
      expect([ends?.source.id, ends?.target.id]).toEqual(["portal_app", "portal_db"]);
    });

    it("a module with no caller of its own falls back to another module's caller", () => {
      const noCaller = components.filter((entry) => entry.id !== "portal_app");
      expect(resolveDataAccessEndpoints(noCaller, { ...site, sectionId: "portal" })?.source.id).toBe("admin_app");
    });

    it("the lineage step passes the section of the file", () => {
      const lines = ["public class OrderServiceImpl {", "    public Order find(Long id) {", "        return orderMapper.selectByPrimaryKey(id);", "    }", "}"];
      const flows = detectIntraComponentLineage(
        [file(site.filePath, "java", lines)],
        components,
        0,
        [
          { id: "admin", label: "admin", role: "service", sectionDir: "admin", manifestPaths: [] },
          { id: "portal", label: "portal", role: "service", sectionDir: "portal", manifestPaths: [] },
        ],
      ).flows.filter((flow) => flow.type === "database_query");
      expect(flows.map((flow) => [flow.sourceComponentId, flow.targetComponentId, flow.sourceLocation?.startLine])).toEqual([["portal_app", "portal_db", 3]]);
    });
  });
});
