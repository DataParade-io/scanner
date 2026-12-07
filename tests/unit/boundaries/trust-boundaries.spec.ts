import { inferTrustBoundaries, trustBoundaryCrossings, type BoundaryComponent } from "../../../src/boundaries/trust-boundaries";

/** Trust boundary inference and the crossing calculation (DATAP-913). */

function comp(id: string, over: Partial<BoundaryComponent> & { section?: string; label?: string }): BoundaryComponent {
  const { section, label, properties, ...rest } = over;
  return {
    id,
    name: id,
    type: "asset",
    subType: "service",
    detectedFrom: [],
    sourceLocations: [{ filePath: `${section ?? "app"}/src/${id}.ts`, startLine: 1, endLine: 1 }],
    properties: { section_id: section ?? "app", ...(label ? { section_label: label } : {}), ...(properties ?? {}) },
    ...rest,
  };
}

const components: BoundaryComponent[] = [
  comp("web", { section: "frontend", subType: "application", properties: { framework: ["nextjs"], package_name: "frontend", sourceContext: "dependency_manifest" } }),
  comp("web_route", { section: "frontend", subType: "api" }),
  comp("api", { section: "backend", subType: "api" }),
  comp("svc_a", { section: "backend" }),
  comp("svc_b", { section: "backend" }),
  comp("handler", { section: "backend", subType: "function", detectedFrom: [{ pattern: "lambda_handler" }], properties: { framework: "aws_lambda" } }),
  comp("jwt", { section: "backend/lambdas", subType: "auth_service" }),
  comp("pg", { section: "backend", subType: "database" }),
  comp("stripe", { section: "global", type: "third_party", subType: "saas_service", label: "global" }),
  comp("user", { section: "frontend", type: "actor", subType: "customer" }),
  comp("tool", { section: "cli", subType: "application" }),
];

const graph = inferTrustBoundaries(components);
const kindOf = (id: string) => {
  const edge = graph.inside.find((e) => e.source === id)!;
  return graph.boundaries.find((b) => b.id === edge.target)!.kind;
};
const boundaryOf = (id: string) => graph.inside.find((e) => e.source === id)!.target;
const flow = (id: string, s: string, t: string) => ({ id, sourceComponentId: s, targetComponentId: t });

describe("inferTrustBoundaries", () => {
  it("gives every component exactly one inside edge", () => {
    for (const c of components) expect(graph.inside.filter((e) => e.source === c.id)).toHaveLength(1);
  });

  it("assigns the first set of boundaries", () => {
    expect(kindOf("web")).toBe("browser");
    expect(kindOf("web_route")).toBe("service");
    expect(kindOf("api")).toBe("service");
    expect(kindOf("handler")).toBe("worker");
    expect(kindOf("jwt")).toBe("worker");
    expect(kindOf("pg")).toBe("data_store");
    expect(kindOf("stripe")).toBe("third_party");
    expect(kindOf("user")).toBe("external_actor");
    expect(kindOf("tool")).toBe("other");
  });

  it("treats a section with a server framework as a service, even with a route-handler frontend hint", () => {
    const g = inferTrustBoundaries([
      comp("app", { section: "api", subType: "api", properties: { framework: ["express", "next_or_react_route"] } }),
      comp("svc", { section: "api" }),
    ]);
    const kinds = g.inside.filter((e) => ["app", "svc"].includes(e.source)).map((e) => g.boundaries.find((b) => b.id === e.target)!.kind);
    expect(kinds).toEqual(["service", "service"]);
  });

  it("puts two components of one section in one boundary", () => {
    expect(boundaryOf("svc_a")).toBe(boundaryOf("svc_b"));
    expect(boundaryOf("api")).toBe(boundaryOf("svc_a"));
  });

  it("nests inner boundaries in the system and leaves vendors and actors outside it", () => {
    const system = graph.boundaries.find((b) => b.kind === "system")!;
    const parents = new Map(graph.inside.filter((e) => graph.boundaries.some((b) => b.id === e.source)).map((e) => [e.source, e.target]));
    expect(parents.get(boundaryOf("api"))).toBe(system.id);
    expect(parents.get(boundaryOf("pg"))).toBe(system.id);
    expect(parents.has(boundaryOf("stripe"))).toBe(false);
    expect(parents.has(boundaryOf("user"))).toBe(false);
  });

  it("records evidence and a confidence on every edge", () => {
    for (const edge of graph.inside) {
      expect(edge.confidence).toBeGreaterThan(0);
      expect(edge.confidence).toBeLessThanOrEqual(1);
      expect(edge.evidence.length).toBeGreaterThan(0);
    }
    expect(graph.inside.find((e) => e.source === "handler")!.evidence[0]).toEqual({ kind: "deployment", ref: "framework:aws_lambda" });
  });

  it("is deterministic", () => {
    expect(inferTrustBoundaries([...components].reverse())).toEqual(graph);
  });
});

describe("server-only language files and job folders (rules v2)", () => {
  const at = (id: string, filePath: string, over: Partial<BoundaryComponent> = {}): BoundaryComponent => ({
    id,
    name: id,
    type: "asset",
    subType: "auth_service",
    detectedFrom: [],
    sourceLocations: [{ filePath, startLine: 1, endLine: 1 }],
    properties: { section_id: "root" },
    ...over,
  });
  const vue = at("dashboard", "app/javascript/dashboard/App.vue", { subType: "application", properties: { section_id: "root", framework: ["vue"] } });
  const kindIn = (list: BoundaryComponent[], id: string) => {
    const g = inferTrustBoundaries(list);
    const edge = g.inside.find((e) => e.source === id)!;
    return g.boundaries.find((b) => b.id === edge.target)!.kind;
  };

  it("keeps a Ruby component out of the browser boundary when a Vue app shares its section", () => {
    const warden = at("warden", "config/initializers/warden_hooks.rb");
    expect(kindIn([vue, warden], "dashboard")).toBe("browser");
    expect(kindIn([vue, warden], "warden")).toBe("service");
  });

  it("puts server-only code and route handlers of a frontend section in the same service boundary", () => {
    const warden = at("warden", "config/initializers/warden_hooks.rb");
    const route = at("route", "app/pages/api/x.ts", { subType: "api" });
    const g = inferTrustBoundaries([vue, warden, route]);
    const target = (id: string) => g.inside.find((e) => e.source === id)!.target;
    expect(target("warden")).toBe(target("route"));
  });

  it("does not move a component with a client file or a mix of files to the service", () => {
    const mixed = at("mixed", "app/models/user.rb", {
      sourceLocations: [
        { filePath: "app/models/user.rb", startLine: 1, endLine: 1 },
        { filePath: "app/javascript/user.js", startLine: 1, endLine: 1 },
      ],
    });
    const js = at("clientjs", "app/javascript/store.js", { subType: "service" });
    expect(kindIn([vue, mixed, js], "mixed")).toBe("browser");
    expect(kindIn([vue, mixed, js], "clientjs")).toBe("browser");
  });

  it("puts a component in a jobs or workers folder into the worker boundary of its section", () => {
    const api = at("api", "app/controllers/orders_controller.rb", { subType: "api", properties: { section_id: "root" } });
    const job = at("mailer_job", "app/jobs/mailer_job.rb", { subType: "service" });
    const sidekiq = at("sync_worker", "app/workers/sync_worker.rb", { subType: "service" });
    expect(kindIn([api, job, sidekiq], "api")).toBe("service");
    expect(kindIn([api, job, sidekiq], "mailer_job")).toBe("worker");
    expect(kindIn([api, job, sidekiq], "sync_worker")).toBe("worker");
  });

  it("does not make a client file in a jobs folder, or a folder that only looks similar, a worker", () => {
    const board = at("board", "app/javascript/jobs/JobBoard.vue", { subType: "service" });
    const similar = at("lister", "app/jobsearch/lister.rb", { subType: "service" });
    const api = at("api", "app/controllers/x.rb", { subType: "api" });
    expect(kindIn([vue, board], "board")).toBe("browser");
    expect(kindIn([api, similar], "lister")).toBe("service");
  });

  it("crosses between the Rails web and job boundaries, and not inside the web boundary", () => {
    const api = at("api", "app/controllers/x.rb", { subType: "api" });
    const model = at("model", "app/models/y.rb", { subType: "service" });
    const job = at("job", "app/jobs/z.rb", { subType: "service" });
    const g = inferTrustBoundaries([api, model, job]);
    const crossed = trustBoundaryCrossings([flow("a", "api", "model"), flow("b", "api", "job")], g).map((c) => c.flowId);
    expect(crossed).toEqual(["b"]);
  });
});

describe("trustBoundaryCrossings", () => {
  const flows = [
    flow("f_in_section", "svc_a", "svc_b"),
    flow("f_browser_api", "web", "api"),
    flow("f_api_worker", "api", "handler"),
    flow("f_api_vendor", "api", "stripe"),
    flow("f_api_store", "api", "pg"),
    flow("f_unknown", "api", "missing"),
  ];
  const crossings = trustBoundaryCrossings(flows, graph);
  const ids = crossings.map((c) => c.flowId);

  it("does not cross for a call inside one section", () => {
    expect(ids).not.toContain("f_in_section");
  });

  it("crosses for browser to API, API to worker, API to vendor and API to data store", () => {
    expect(ids).toEqual(["f_api_store", "f_api_vendor", "f_api_worker", "f_browser_api"]);
  });

  it("leaves out a flow with an unknown end", () => {
    expect(ids).not.toContain("f_unknown");
  });

  it("lists the boundaries left, then entered, and never stores them", () => {
    const c = crossings.find((x) => x.flowId === "f_api_vendor")!;
    const system = graph.boundaries.find((b) => b.kind === "system")!.id;
    expect(c.crossed).toEqual([boundaryOf("api"), system, boundaryOf("stripe")]);
    expect(graph.inside.every((e) => !("crossings" in e))).toBe(true);
  });

  it("does not cross the system boundary for two sections inside it, but crosses both section boundaries", () => {
    const c = crossings.find((x) => x.flowId === "f_browser_api")!;
    const system = graph.boundaries.find((b) => b.kind === "system")!.id;
    expect(c.crossed).not.toContain(system);
    expect(c.crossed).toHaveLength(2);
  });
});
