import assert from "node:assert";

import { Given, Then, When, type DataTable } from "@cucumber/cucumber";

import type { Boundary, InsideEdge } from "../../src/boundaries/boundaries";
import {
  linddunPass,
  loadLinddunRules,
  type LinddunComponentInput,
  type LinddunElement,
  type LinddunFlowInput,
} from "../../src/threats/linddun";

interface LinddunWorld {
  components: LinddunComponentInput[];
  flows: LinddunFlowInput[];
  boundaries: Boundary[];
  inside: InsideEdge[];
  elements?: LinddunElement[];
}

const list = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/** Cucumber gives each scenario a new world; the lists start empty. */
function world(context: unknown): LinddunWorld {
  const w = context as Partial<LinddunWorld>;
  w.components ??= [];
  w.flows ??= [];
  w.boundaries ??= [];
  w.inside ??= [];
  return w as LinddunWorld;
}

function element(w: LinddunWorld, id: string): LinddunElement {
  const found = w.elements!.find((e) => e.elementId === id);
  assert.ok(found, `expected a LINDDUN element for ${id}`);
  return found;
}

Given("the synthetic LINDDUN components:", function (table: DataTable) {
  world(this).components = table.hashes().map((row) => ({
    id: row.id!,
    name: row.name!,
    type: row.type!,
    subType: row.subType || undefined,
  }));
});

Given(
  "the synthetic flow {string} from {string} to {string} carrying {string} at {string}",
  function (id: string, source: string, target: string, categories: string, at: string) {
    const [filePath, line] = at.split(":");
    world(this).flows.push({
      id,
      sourceComponentId: source,
      targetComponentId: target,
      dataCategories: list(categories),
      sourceLocation: { filePath: filePath!, startLine: Number(line), endLine: Number(line) },
    });
  },
);

Given(
  "{string} is inside a {string} boundary and {string} inside a {string} boundary",
  function (first: string, firstKind: string, second: string, secondKind: string) {
    const w = world(this);
    for (const [component, kind] of [
      [first, firstKind],
      [second, secondKind],
    ] as const) {
      const id = `${kind}:${component}`;
      w.boundaries.push({ id, name: id, kind: kind as Boundary["kind"] });
      w.inside.push({ source: component, target: id, confidence: 1, evidence: [] });
    }
  },
);

When("the LINDDUN pass runs", function () {
  const w = world(this);
  w.elements = linddunPass({
    components: w.components,
    dataFlows: w.flows,
    ...(w.inside.length > 0 ? { boundaries: { boundaries: w.boundaries, inside: w.inside } } : {}),
  });
});

Then("{string} has the LINDDUN threats {string}", function (id: string, expected: string) {
  assert.deepStrictEqual(
    element(world(this), id).threats.map((t) => t.category),
    list(expected),
  );
});

Then(
  "the LINDDUN threat {string} on {string} has status {string}, source {string} and evidence {string}",
  function (category: string, id: string, status: string, source: string, evidence: string) {
    const threat = element(world(this), id).threats.find((t) => t.category === category);
    assert.ok(threat, `expected ${category} on ${id}`);
    assert.strictEqual(threat.status, status);
    assert.strictEqual(threat.source, source);
    assert.deepStrictEqual(
      threat.evidence.map((e) => `${e.control} at ${e.filePath}:${e.line}`),
      [evidence],
    );
  },
);

Then("the LINDDUN rules list {string} as partial", function (category: string) {
  assert.ok(loadLinddunRules().partial.includes(category));
});

Then("no LINDDUN threat is {string}, {string} or {string}", function (a: string, b: string, c: string) {
  for (const e of world(this).elements!) {
    for (const t of e.threats) assert.ok(![a, b, c].includes(t.category), `${e.elementId} has threat ${t.category}`);
  }
});

Then("{string} has the LINDDUN interview gaps {string}", function (id: string, expected: string) {
  assert.deepStrictEqual(
    element(world(this), id).interviewGaps.map((g) => g.category),
    list(expected),
  );
});

Then("the LINDDUN pass returns no elements", function () {
  assert.deepStrictEqual(world(this).elements, []);
});
