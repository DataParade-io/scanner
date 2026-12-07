import fs from "fs";
import path from "path";
import YAML from "yaml";

import {
  auditDfd3Kinds,
  dfd3BoundaryFacts,
  dfd3ComponentFacts,
  dfd3FlowFacts,
  dfd3KindCandidates,
  dfd3KindOfComponent,
} from "../../../src/dfd3/dfd3";
import { strideComponentKind } from "../../../src/threats/stride";

/** DFD3 shapes (DATAP-1001). */

const taxonomy = YAML.parse(fs.readFileSync(path.join(__dirname, "../../../patterns/component-taxonomy.yaml"), "utf8")) as {
  subtypes: Array<{ id: string; type: string }>;
};

describe("DFD3 kind of a component", () => {
  it("gives every sub type of the component taxonomy exactly one kind", () => {
    for (const s of taxonomy.subtypes) {
      const c = { type: s.type, subType: s.id };
      expect(dfd3KindOfComponent(c)).toBeDefined();
      expect(dfd3KindCandidates(c)).toHaveLength(1);
    }
  });

  it("maps vendors and actors to external entities, data stores to data stores, other assets to processes", () => {
    expect(dfd3KindOfComponent({ type: "third_party", subType: "payment_processor" })).toBe("external_entity");
    expect(dfd3KindOfComponent({ type: "actor", subType: "customer" })).toBe("external_entity");
    for (const subType of ["database", "cache", "storage", "config"]) expect(dfd3KindOfComponent({ type: "asset", subType })).toBe("data_store");
    for (const subType of ["api", "service", "function", "auth_service", "application", "container"]) {
      expect(dfd3KindOfComponent({ type: "asset", subType })).toBe("process");
    }
  });

  it("is the STRIDE element kind for every sub type, and a file store is a data store in both", () => {
    for (const s of taxonomy.subtypes) {
      expect(dfd3KindOfComponent({ type: s.type, subType: s.id })).toBe(strideComponentKind({ type: s.type, subType: s.id }));
    }
    expect(strideComponentKind({ type: "asset", subType: "file_storage" })).toBe("data_store");
    expect(dfd3KindOfComponent({ type: "asset", subType: "file_storage" })).toBe("data_store");
    expect(dfd3KindCandidates({ type: "asset", subType: "file_storage" })).toEqual(["data_store"]);
  });

  it("gives every sub type that a pattern file emits exactly one kind, and the taxonomy declares them all", () => {
    const patterns = path.join(__dirname, "../../../patterns");
    const emitted = new Set<string>();
    for (const file of fs.readdirSync(patterns).filter((f) => f.endsWith(".yaml"))) {
      for (const m of fs.readFileSync(path.join(patterns, file), "utf8").matchAll(/componentSubType:\s*([a-z_]+)/g)) emitted.add(m[1]!);
    }
    for (const subType of emitted) {
      expect(dfd3KindCandidates({ type: "asset", subType })).toHaveLength(1);
    }
    const inTaxonomy = new Set(taxonomy.subtypes.map((s) => s.id));
    // queue and message_queue are drawn as processes: whether a queue is a data store is not settled.
    expect([...emitted].filter((s) => !inTaxonomy.has(s))).toEqual([]);
    for (const subType of ["file_storage", "compute_service", "queue", "message_queue"]) {
      expect(inTaxonomy.has(subType)).toBe(true);
    }
  });

  it("gives an unknown type and an asset with no sub type the kinds the rules give", () => {
    expect(dfd3KindOfComponent({ type: "asset" })).toBe("process");
    expect(dfd3KindOfComponent({ type: "mystery" })).toBeUndefined();
  });

  it("labels a component with its name", () => {
    expect(dfd3ComponentFacts({ type: "asset", subType: "api", name: "API" })).toEqual({ kind: "process", label: "API" });
    expect(dfd3ComponentFacts({ type: "mystery", name: "x" })).toBeUndefined();
  });
});

describe("DFD3 facts of a flow", () => {
  it("is a data flow with its origin and direction for a request", () => {
    expect(dfd3FlowFacts({ type: "api_call", relationship: "invokes", protocol: "rest", transport: "https" })).toEqual({
      kind: "data_flow",
      label: "rest over https",
      origin: "source",
      twoWay: true,
    });
  });

  it("is one way for a publish, and says nothing about direction for a consume", () => {
    expect(dfd3FlowFacts({ type: "message_queue", relationship: "publishes" })).toMatchObject({ kind: "data_flow", origin: "source", twoWay: false });
    const consume = dfd3FlowFacts({ type: "message_queue", relationship: "consumes" });
    expect(consume).toEqual({ kind: "data_flow", label: "message queue" });
  });

  it("has no kind for a structural relationship", () => {
    for (const relationship of ["uses_in_process", "exposes", "depends_on", "provisions"] as const) {
      expect(dfd3FlowFacts({ type: "api_call", relationship })).toMatchObject({ kind: "none", reason: "structural_relationship" });
    }
  });
});

describe("DFD3 facts of a trust boundary", () => {
  it("draws a box for the system and its parts, not for vendors and people", () => {
    expect(dfd3BoundaryFacts({ name: "backend", kind: "service" })).toEqual({ kind: "trust_boundary", label: "backend", box: true });
    expect(dfd3BoundaryFacts({ name: "System", kind: "system" }).box).toBe(true);
    expect(dfd3BoundaryFacts({ name: "Stripe", kind: "third_party" }).box).toBe(false);
    expect(dfd3BoundaryFacts({ name: "Users", kind: "external_actor" }).box).toBe(false);
  });
});

describe("auditDfd3Kinds", () => {
  it("lists components with no kind and flows that are not data flows", () => {
    const audit = auditDfd3Kinds(
      [
        { id: "a", type: "asset", subType: "api", name: "API" },
        { id: "b", type: "mystery", name: "Mystery" },
      ],
      [
        { id: "f1", type: "api_call", relationship: "invokes" },
        { id: "f2", type: "api_call", relationship: "exposes" },
      ],
    );
    expect(audit.noKind).toEqual([{ id: "b" }]);
    expect(audit.severalKinds).toEqual([]);
    expect(audit.structuralFlows).toEqual([{ id: "f2", relationship: "exposes" }]);
  });
});
