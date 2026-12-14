import type { DetectedComponent } from "../../src/core/types/component";
import type { DetectedDataFlow } from "../../src/core/types/data-flow";
import { boundaryFlowKey, predictBoundaries } from "./boundary-report";

function comp(id: string, over: Partial<DetectedComponent>): DetectedComponent {
  return {
    id,
    name: id,
    type: "asset",
    subType: "service",
    detectedFrom: [],
    sourceLocations: [{ filePath: `api/src/${id}.ts`, startLine: 1, endLine: 1 }],
    properties: { section_id: "api" },
    ...over,
  } as DetectedComponent;
}

const flow = (id: string, source: string, target: string) =>
  ({ id, sourceComponentId: source, targetComponentId: target, sourceLocation: { filePath: "api/src/x.ts", startLine: 2, endLine: 2 } }) as DetectedDataFlow;

const components = [
  comp("hub", { name: "app", subType: "application" }),
  comp("api", { name: "Users API", subType: "api" }),
  comp("openai", { name: "OpenAI", type: "third_party", subType: "ai_provider", properties: { section_id: "global" } }),
  comp("anthropic", { name: "Anthropic", type: "third_party", subType: "ai_provider", properties: { section_id: "global" } }),
];
const byId = new Map(components.map((c) => [c.id, c]));

describe("boundaryFlowKey", () => {
  it("names each end with the element key, so two vendors of one kind and the hub keep their names", () => {
    expect(boundaryFlowKey(flow("a", "api", "openai"), byId)).toBe("flow:asset:api->third_party:openai");
    expect(boundaryFlowKey(flow("b", "api", "anthropic"), byId)).toBe("flow:asset:api->third_party:anthropic");
    expect(boundaryFlowKey(flow("c", "hub", "api"), byId)).toBe("flow:asset:application->asset:api");
  });

  it("falls back to the component id for an end that is not a component", () => {
    expect(boundaryFlowKey(flow("d", "api", "gone"), byId)).toBe("flow:asset:api->gone");
  });
});

describe("predictBoundaries", () => {
  it("keys flow crossings and flow detail by the boundary flow key", () => {
    const { predicted, detail } = predictBoundaries(components, [flow("a", "api", "openai"), flow("b", "api", "anthropic")]);
    expect(predicted.flows.get("flow:asset:api->third_party:openai")).toEqual([true]);
    expect(predicted.flows.get("flow:asset:api->third_party:anthropic")).toEqual([true]);
    expect(detail.flows.map((f) => [f.key, f.source_boundary, f.target_boundary])).toEqual([
      ["flow:asset:api->third_party:openai", "service", "third_party"],
      ["flow:asset:api->third_party:anthropic", "service", "third_party"],
    ]);
  });
});
