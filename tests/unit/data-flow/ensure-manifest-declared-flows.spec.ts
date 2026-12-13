import type { DetectedComponent } from "../../../src/core/types/component";
import { INJECTED_PROJECT_PLACEHOLDER_SOURCE_CONTEXT } from "../../../src/classifier/application-injection";
import {
  ensureHubToOrphanThirdPartyFlows,
  isManifestOnlyThirdPartyComponent,
} from "../../../src/data-flow/ensure-manifest-declared-flows";

function makeComponent(
  overrides: Partial<DetectedComponent> &
    Pick<DetectedComponent, "id" | "name" | "type">,
): DetectedComponent {
  return {
    subType: overrides.subType,
    confidence: overrides.confidence ?? 0.9,
    detectedFrom: overrides.detectedFrom ?? [],
    sourceLocations: overrides.sourceLocations ?? [],
    properties: overrides.properties ?? {},
    ...overrides,
  };
}

const hub = makeComponent({
  id: "hub_1",
  name: "twenty-companion",
  type: "asset",
  subType: "service",
  properties: {
    isMainApplication: true,
    section_id: "packages/twenty-companion",
    sourceContext: INJECTED_PROJECT_PLACEHOLDER_SOURCE_CONTEXT,
  },
});

const manifestLocation = {
  pattern: "external_api_call",
  sourceLocation: { filePath: "packages/twenty-companion/package.json", startLine: 1, endLine: 1 },
} as const;

describe("declared-only third parties", () => {
  it("are the third parties the classifier marked declaredOnly", () => {
    const declared = makeComponent({
      id: "tp_1",
      name: "Anthropic",
      type: "third_party",
      declaredOnly: true,
      properties: { section_id: "packages/twenty-companion" },
      detectedFrom: [manifestLocation],
    });
    expect(isManifestOnlyThirdPartyComponent(declared)).toBe(true);
  });

  it("are not guessed from the evidence path or the source context", () => {
    // A component with call evidence keeps sourceContext of its manifest finding; it is called, not declared only.
    const called = makeComponent({
      id: "tp_2",
      name: "Openai",
      type: "third_party",
      properties: { sourceContext: "dependency_manifest" },
      detectedFrom: [manifestLocation],
    });
    expect(isManifestOnlyThirdPartyComponent(called)).toBe(false);
    expect(isManifestOnlyThirdPartyComponent(makeComponent({ id: "a_1", name: "Api", type: "asset", declaredOnly: true }))).toBe(false);
  });

  it("get no hub flow: a declared dependency is drawn unconnected", () => {
    const declared = makeComponent({
      id: "tp_1",
      name: "Anthropic",
      type: "third_party",
      declaredOnly: true,
      properties: { section_id: "packages/twenty-companion" },
      detectedFrom: [manifestLocation],
    });
    expect(ensureHubToOrphanThirdPartyFlows([hub, declared], [])).toEqual([]);
  });

  it("do not stop a called vendor in the same section from getting its orphan flow", () => {
    const called = makeComponent({
      id: "tp_3",
      name: "Stripe",
      type: "third_party",
      properties: { section_id: "packages/twenty-companion" },
    });
    const flows = ensureHubToOrphanThirdPartyFlows([hub, called], []);
    expect(flows).toHaveLength(1);
    expect(flows[0].targetComponentId).toBe("tp_3");
  });
});
