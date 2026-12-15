import assert from "node:assert";

import { Given, Then, When, type DataTable } from "@cucumber/cucumber";

import type { Boundary, InsideEdge } from "../../src/boundaries/boundaries";
import {
  linddunPass,
  loadLinddunRules,
  type LinddunComponentInput,
  type LinddunElement,
  type LinddunFlowInput,
  type LinddunPassResult,
  type LinddunThreat,
} from "../../src/threats/linddun";

interface LinddunWorld {
  components: LinddunComponentInput[];
  flows: LinddunFlowInput[];
  boundaries: Boundary[];
  inside: InsideEdge[];
  result?: LinddunPassResult;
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
  const found = w.result!.elements.find((e) => e.elementId === id);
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
  "the synthetic flow {string} from {string} to {string} carrying {string}",
  function (id: string, source: string, target: string, categories: string) {
    world(this).flows.push({ id, sourceComponentId: source, targetComponentId: target, dataCategories: list(categories) });
  },
);

Given(
  "the synthetic flow {string} with stable key {string} from {string} to {string} carrying {string}",
  function (id: string, stableKey: string, source: string, target: string, categories: string) {
    world(this).flows.push({ id, stableKey, sourceComponentId: source, targetComponentId: target, dataCategories: list(categories) });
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
  w.result = linddunPass({
    components: w.components,
    dataFlows: w.flows,
    ...(w.inside.length > 0 ? { boundaries: { boundaries: w.boundaries, inside: w.inside } } : {}),
  });
});

Then("{string} has the LINDDUN categories {string}", function (id: string, expected: string) {
  assert.deepStrictEqual(element(world(this), id).linddunCategories, list(expected));
});

Then("{string} does not have the LINDDUN category {string}", function (id: string, category: string) {
  const found = world(this).result!.elements.find((e) => e.elementId === id);
  assert.ok(!found?.linddunCategories.includes(category), `${id} lists ${category}`);
});

function threat(w: LinddunWorld, category: string, id: string) {
  const found = element(w, id).threats.find((t) => t.category === category);
  assert.ok(found, `expected ${category} on ${id}`);
  return found;
}

Then(
  "the LINDDUN threat {string} on {string} has status {string}, triage status {string} and source {string}",
  function (category: string, id: string, status: string, triageStatus: string, source: string) {
    const found = threat(world(this), category, id);
    assert.strictEqual(found.status, status);
    assert.strictEqual(found.triageStatus, triageStatus);
    assert.strictEqual(found.source, source);
  },
);

Then("the LINDDUN threat {string} on {string} cites {string}", function (category: string, id: string, evidence: string) {
  const cited = threat(world(this), category, id).propertyEvidence.map((e) => `${e.propertyPath} = ${e.propertyValue}`);
  assert.ok(cited.includes(evidence), `expected ${evidence} in ${cited.join("; ")}`);
});

Then("{string} has no LINDDUN element", function (id: string) {
  assert.strictEqual(world(this).result!.elements.find((e) => e.elementId === id), undefined);
});

Then("the LINDDUN rules list {string} as partial", function (category: string) {
  assert.ok(loadLinddunRules().partial.includes(category));
});

Then("no LINDDUN categories list {string}, {string} or {string}", function (a: string, b: string, c: string) {
  for (const e of world(this).result!.elements) {
    for (const category of e.linddunCategories) assert.ok(![a, b, c].includes(category), `${e.elementId} lists ${category}`);
  }
});

function askedCategories(threats: LinddunThreat[]): string[] {
  return threats
    .filter((t) => {
      if (!t.interviewQuestion) return false;
      assert.strictEqual(t.status, "unknown");
      return true;
    })
    .map((t) => t.category);
}

Then("{string} has unknown LINDDUN threats with an interview question for {string}", function (id: string, expected: string) {
  assert.deepStrictEqual(askedCategories(element(world(this), id).threats), list(expected));
});

Then("the whole diagram has unknown LINDDUN threats with an interview question for {string}", function (expected: string) {
  assert.deepStrictEqual(askedCategories(world(this).result!.diagramThreats), list(expected));
});

Then("the LINDDUN pass returns nothing", function () {
  assert.deepStrictEqual(world(this).result, { elements: [], diagramThreats: [] });
});
