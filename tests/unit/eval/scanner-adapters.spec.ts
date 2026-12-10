import fs from "fs";
import path from "path";
import yaml from "yaml";

import {
  adaptDetectedComponent,
  adaptDetectedDataFlow,
  adaptPersonalDataFinding,
  CANONICAL_CONTRACT_VERSION,
  canonicalGoldFromEvalCase,
  extractPersonalDataRuleId,
  parseTypedFlowKey,
  resolveScannerAdapterMapVersion,
  ruleIdToConceptLeaf,
  scannerFindingHasEntityId,
} from "../../eval/canonical";
import { graphStrictCorrectness } from "../../../src/eval/canonical/graph/match";
import { annotationToEvalCase } from "../../benchmark/to-eval-cases";
import type { AnnotationRecord } from "../../benchmark/schema";
import type { DetectedComponent } from "../../../src/core/types/component";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import { componentEvalCases } from "../../eval/layers/components/cases";
import { scanCanonicalComponents } from "../../eval/layers/components/adapter";
import { scanCanonicalDataFlows } from "../../eval/layers/data-flows/adapter";
import { scanCanonicalOccurrences } from "../../eval/layers/occurrences/adapter";
import { scanCanonicalRawHits } from "../../eval/layers/raw-hits/adapter";

function component(overrides: Partial<DetectedComponent> & Pick<DetectedComponent, "id" | "name" | "type">): DetectedComponent {
  return {
    confidence: 1,
    detectedFrom: [],
    sourceLocations: [
      {
        filePath: "src/app.ts",
        startLine: 1,
        endLine: 1,
      },
    ],
    properties: {},
    ...overrides,
  };
}

function flow(overrides: Partial<DetectedDataFlow> & Pick<DetectedDataFlow, "id" | "sourceComponentId" | "targetComponentId" | "type">): DetectedDataFlow {
  return {
    confidence: 1,
    sourceLocation: {
      filePath: "src/app.ts",
      startLine: 2,
      endLine: 2,
    },
    ...overrides,
  };
}

describe("scanner canonical adapters", () => {
  it("stamps CANONICAL_CONTRACT_VERSION and adapter map digest on every finding", async () => {
    const scan = await scanCanonicalOccurrences("jvm-manifests-basic");
    expect(scan.findings.length).toBeGreaterThan(0);
    const digest = resolveScannerAdapterMapVersion();
    for (const finding of scan.findings) {
      expect(finding.contractVersion).toBe(CANONICAL_CONTRACT_VERSION);
      expect(finding.adapterMapVersion).toBe(digest);
      expect(scannerFindingHasEntityId(finding)).toBe(false);
    }
  });

  it("maps personal-data labels to observed tokens, not classification", () => {
    const finding = adaptPersonalDataFinding(
      {
        subjectKey: "occurrence:pd:Username",
        labels: ["pd:Username", "credentials"],
        evidenceLocations: [
          {
            filePath: "src/config.yml",
            startLine: 6,
            endLine: 6,
          },
        ],
      },
      "occurrences",
    );

    expect(extractPersonalDataRuleId("occurrence:pd:Username")).toBe("pd:Username");
    expect(finding.classification.conceptLeaf).toBe(ruleIdToConceptLeaf("pd:Username"));
    expect(finding.identity.identityKey).toBe("occurrence:pd:Username");
    expect(finding.observedTokenCandidates?.map((token) => token.value)).toEqual([
      "pd:Username",
      "credentials",
    ]);
    expect(finding.classification.conceptLeaf).not.toBe("credentials");
  });

  it("uses taxonomy subtype for component conceptLeaf, never component name", async () => {
    const scan = await scanCanonicalComponents("typescript-basic");
    const pg = scan.findings.find((entry) => entry.identity.identityKey === "asset:database");
    expect(pg).toBeDefined();
    expect(pg!.classification.componentSubtype).toBe("database");
    expect(pg!.classification.conceptLeaf).toBe("database");
    expect(pg!.classification.conceptLeaf).not.toBe("pg");
    expect(pg!.display?.displayText).toBeTruthy();
    expect(pg!.optionalAssertion?.instance).toBeUndefined();
  });

  it("records capability gap when component subtype is missing", () => {
    const adapted = adaptDetectedComponent(
      component({
        id: "c1",
        name: "Stripe",
        type: "third_party",
      }),
    );

    expect(adapted.identity.identityKey).toBe("third_party:stripe");
    expect(adapted.classification.componentSubtype).toBeUndefined();
    expect(adapted.classification.conceptLeaf).toBe("");
    expect(adapted.declaredCapabilitySupported).toEqual({
      supported: false,
      reason: "missing_component_subtype",
    });
    expect(adapted.classification.conceptLeaf).not.toBe("stripe");
  });

  it("sets optional vendor from scanner properties for third parties", async () => {
    const scan = await scanCanonicalComponents("typescript-basic");
    const stripe = scan.findings.find(
      (entry) => entry.identity.identityKey === "third_party:stripe",
    );
    expect(stripe).toBeDefined();
    expect(stripe!.optionalAssertion?.vendor).toBe("stripe");
    expect(stripe!.classification.conceptLeaf).not.toBe("stripe");
  });

  it("emits typed flow endpoints only when parseTypedFlowKey succeeds", async () => {
    const scan = await scanCanonicalDataFlows("typescript-basic");
    const typed = scan.findings.find(
      (entry) => entry.identity.identityKey === "flow:asset:api->third_party:payment_processor",
    );
    expect(typed).toBeDefined();
    expect(typed!.flowEndpoints).toBeDefined();
    expect(parseTypedFlowKey(typed!.identity.identityKey).parsed).toBe(true);
    expect(typed!.classification.conceptLeaf).toBe("api_call");
    expect(typed!.classification.conceptLeaf).not.toBe("data_transfer");
  });

  it("identifies a third party on a flow by its subtype and keeps the vendor on the endpoint", () => {
    const source = component({ id: "s", name: "worker", type: "asset", subType: "service" });
    const target = component({
      id: "t",
      name: "Meta Conversions Api",
      type: "third_party",
      subType: "analytics",
      properties: { vendor: "Meta Conversions Api" },
    });
    const adapted = adaptDetectedDataFlow(
      flow({ id: "f1", sourceComponentId: "s", targetComponentId: "t", type: "api_call" }),
      new Map([
        [source.id, source],
        [target.id, target],
      ]),
    );

    expect(adapted.identity.identityKey).toBe("flow:asset:service->third_party:analytics");
    expect(adapted.flowEndpoints!.target).toMatchObject({
      componentType: "third_party",
      endpointKey: "meta_conversions_api",
      componentSubtype: "analytics",
      optionalAssertion: { vendor: "meta_conversions_api" },
    });
  });

  it("falls back to the vendor when a third party has no subtype", () => {
    const source = component({ id: "s", name: "worker", type: "asset", subType: "service" });
    const target = component({ id: "t", name: "Acme", type: "third_party", properties: { vendor: "Acme Corp" } });
    const adapted = adaptDetectedDataFlow(
      flow({ id: "f1", sourceComponentId: "s", targetComponentId: "t", type: "api_call" }),
      new Map([
        [source.id, source],
        [target.id, target],
      ]),
    );

    expect(adapted.identity.identityKey).toBe("flow:asset:service->third_party:acme_corp");
  });

  it("reads the application hub as a service on a flow endpoint, and leaves other sub types alone", () => {
    const hub = component({ id: "h", name: "adapters", type: "asset", subType: "application" });
    const api = component({ id: "a", name: "routes", type: "asset", subType: "api" });
    const vendor = component({ id: "t", name: "Stripe", type: "third_party", subType: "payment_processor" });
    const componentsById = new Map([hub, api, vendor].map((c) => [c.id, c]));

    const fromHub = adaptDetectedDataFlow(
      flow({ id: "f1", sourceComponentId: "h", targetComponentId: "t", type: "api_call" }),
      componentsById,
    );
    expect(fromHub.identity.identityKey).toBe("flow:asset:service->third_party:payment_processor");
    expect(fromHub.flowEndpoints!.source).toMatchObject({ endpointKey: "service", componentSubtype: "service" });

    const fromApi = adaptDetectedDataFlow(
      flow({ id: "f2", sourceComponentId: "a", targetComponentId: "t", type: "api_call" }),
      componentsById,
    );
    expect(fromApi.identity.identityKey).toBe("flow:asset:api->third_party:payment_processor");
    expect(fromApi.flowEndpoints!.source).toMatchObject({ endpointKey: "api", componentSubtype: "api" });
  });

  it("does not change the identity of a component or of an actor flow", () => {
    const hub = component({ id: "h", name: "adapters", type: "asset", subType: "application" });
    expect(adaptDetectedComponent(hub).identity.identityKey).toBe("asset:application");
    const actor = component({ id: "u", name: "User", type: "actor", subType: "customer" });
    const adapted = adaptDetectedDataFlow(
      flow({ id: "f1", sourceComponentId: "u", targetComponentId: "h", type: "api_call" }),
      new Map([hub, actor].map((c) => [c.id, c])),
    );
    expect(adapted.identity.identityKey).toBe("flow:actor:customer->asset:service");
  });

  it("omits flowEndpoints for prose flow keys", () => {
    const adapted = adaptDetectedDataFlow(
      flow({
        id: "f1",
        sourceComponentId: "password",
        targetComponentId: "wp_check_password",
        type: "api_call",
      }),
      new Map(),
    );

    expect(adapted.identity.identityKey).toBe("flow:password->wp_check_password");
    expect(adapted.flowEndpoints).toBeUndefined();
    expect(parseTypedFlowKey(adapted.identity.identityKey).parsed).toBe(false);
  });

  it("infers auth_service identity for Rails intra-lineage flows attached to database components", () => {
    const database = component({
      id: "db",
      name: "UserSecondFactor",
      type: "asset",
      subType: "database",
      sourceLocations: [
        {
          filePath: "app/models/user_second_factor.rb",
          startLine: 1,
          endLine: 20,
        },
      ],
    });
    const componentsById = new Map([[database.id, database]]);
    const adapted = adaptDetectedDataFlow(
      flow({
        id: "f-totp",
        sourceComponentId: "db",
        targetComponentId: "db",
        type: "data_transfer",
        sourceLocation: {
          filePath: "app/models/user_second_factor.rb",
          startLine: 13,
          endLine: 13,
          code: "  scope :totps, -> { where(method: UserSecondFactor.methods[:totp], enabled: true) }",
        },
      }),
      componentsById,
    );

    expect(adapted.identity.identityKey).toBe("flow:asset:auth_service->asset:auth_service");
    expect(adapted.flowEndpoints?.source).toEqual({
      componentType: "asset",
      endpointKey: "auth_service",
      componentSubtype: "auth_service",
    });
    expect(adapted.flowEndpoints?.target).toEqual({
      componentType: "asset",
      endpointKey: "auth_service",
      componentSubtype: "auth_service",
    });
  });

  it("infers auth_service flowEndpoints for password_validator on database-attached flows", () => {
    const database = component({
      id: "db",
      name: "UserPassword",
      type: "asset",
      subType: "database",
      sourceLocations: [
        {
          filePath: "app/models/user_password.rb",
          startLine: 1,
          endLine: 60,
        },
      ],
    });
    const componentsById = new Map([[database.id, database]]);
    const adapted = adaptDetectedDataFlow(
      flow({
        id: "f-password-validator",
        sourceComponentId: "db",
        targetComponentId: "db",
        type: "data_transfer",
        dataCategories: ["pd:Password"],
        sourceLocation: {
          filePath: "app/models/user_password.rb",
          startLine: 47,
          endLine: 48,
          code: "  def password_validator",
        },
      }),
      componentsById,
    );

    expect(adapted.flowEndpoints?.source.endpointKey).toBe("auth_service");
    expect(adapted.flowAssertion?.dataCategories).toEqual(["pd:Password"]);
  });

  it("infers email_provider identity for SendGrid webhook routes", () => {
    const api = component({
      id: "api",
      name: "Webhooks API",
      type: "asset",
      subType: "api",
      sourceLocations: [
        {
          filePath: "config/routes.rb",
          startLine: 32,
          endLine: 32,
        },
      ],
    });
    const componentsById = new Map([[api.id, api]]);
    const adapted = adaptDetectedDataFlow(
      flow({
        id: "f-sendgrid",
        sourceComponentId: "api",
        targetComponentId: "api",
        type: "data_transfer",
        sourceLocation: {
          filePath: "config/routes.rb",
          startLine: 38,
          endLine: 38,
          code: '    post "webhooks/sendgrid" => "webhooks#sendgrid"',
        },
      }),
      componentsById,
    );

    expect(adapted.identity.identityKey).toBe(
      "flow:third_party:email_provider->third_party:email_provider",
    );
    expect(adapted.flowEndpoints?.source).toEqual({
      componentType: "third_party",
      endpointKey: "email_provider",
      componentSubtype: "email_provider",
      optionalAssertion: { vendor: "sendgrid" },
    });
    expect(adapted.flowEndpoints?.target).toEqual({
      componentType: "third_party",
      endpointKey: "email_provider",
      componentSubtype: "email_provider",
      optionalAssertion: { vendor: "sendgrid" },
    });
  });

  it("passes strict correctness for Discourse endpoint_resolution regression cases", () => {
    const annotationsPath = path.join(
      __dirname,
      "../../benchmark/repos/discourse/annotations/data_flows.yaml",
    );
    const doc = yaml.parse(fs.readFileSync(annotationsPath, "utf8")) as {
      annotations: AnnotationRecord[];
    };
    const missIds = [
      "discourse-totp-scope-flow",
      "discourse-user-password-validator-flow",
      "discourse-email-token-model-flow",
      "discourse-sendgrid-webhook-flow",
    ];
    const database = component({
      id: "db",
      name: "Model",
      type: "asset",
      subType: "database",
      sourceLocations: [{ filePath: "app/models/x.rb", startLine: 1, endLine: 60 }],
    });
    const api = component({
      id: "api",
      name: "API",
      type: "asset",
      subType: "api",
      sourceLocations: [{ filePath: "config/routes.rb", startLine: 1, endLine: 50 }],
    });
    const componentsById = new Map([[database.id, database], [api.id, api]]);
    const detectedFlows: Record<string, DetectedDataFlow> = {
      "discourse-totp-scope-flow": flow({
        id: "f-totp",
        sourceComponentId: "db",
        targetComponentId: "db",
        type: "data_transfer",
        sourceLocation: {
          filePath: "app/models/user_second_factor.rb",
          startLine: 13,
          endLine: 13,
          code: "  scope :totps, -> { where(method: UserSecondFactor.methods[:totp], enabled: true) }",
        },
      }),
      "discourse-user-password-validator-flow": flow({
        id: "f-password-validator",
        sourceComponentId: "db",
        targetComponentId: "db",
        type: "data_transfer",
        dataCategories: ["pd:Password"],
        sourceLocation: {
          filePath: "app/models/user_password.rb",
          startLine: 47,
          endLine: 48,
          code: "  def password_validator",
        },
      }),
      "discourse-email-token-model-flow": flow({
        id: "f-email-token",
        sourceComponentId: "db",
        targetComponentId: "db",
        type: "data_transfer",
        sourceLocation: {
          filePath: "app/models/email_token.rb",
          startLine: 3,
          endLine: 3,
          code: "class EmailToken < ActiveRecord::Base",
        },
      }),
      "discourse-sendgrid-webhook-flow": flow({
        id: "f-sendgrid",
        sourceComponentId: "api",
        targetComponentId: "api",
        type: "data_transfer",
        sourceLocation: {
          filePath: "config/routes.rb",
          startLine: 38,
          endLine: 38,
          code: '    post "webhooks/sendgrid" => "webhooks#sendgrid"',
        },
      }),
    };

    for (const id of missIds) {
      const annotation = doc.annotations.find((entry) => entry.id === id);
      if (!annotation) {
        throw new Error(`missing annotation ${id}`);
      }
      const evalCase = annotationToEvalCase(annotation, "discourse");
      if (!evalCase) {
        throw new Error(`eval case not built for ${id}`);
      }
      const gold = canonicalGoldFromEvalCase(evalCase);
      const finding = adaptDetectedDataFlow(detectedFlows[id], componentsById);
      expect(graphStrictCorrectness(gold, finding)).toBe(true);
    }
  });

  it("records capability gap when flow type is missing instead of inventing data_transfer", () => {
    const source = component({
      id: "s",
      name: "api",
      type: "asset",
      subType: "api",
    });
    const target = component({
      id: "t",
      name: "stripe",
      type: "third_party",
      subType: "payment_processor",
    });
    const componentsById = new Map([
      [source.id, source],
      [target.id, target],
    ]);
    const adapted = adaptDetectedDataFlow(
      flow({
        id: "f1",
        sourceComponentId: "s",
        targetComponentId: "t",
        type: "" as DetectedDataFlow["type"],
      }),
      componentsById,
    );

    expect(adapted.classification.conceptLeaf).toBe("");
    expect(adapted.declaredCapabilitySupported).toEqual({
      supported: false,
      reason: "missing_flow_type",
    });
    expect(adapted.flowEndpoints).toBeDefined();
  });

  it("derives occurrences and raw hits from the same rule inventory", async () => {
    const [occurrences, rawHits] = await Promise.all([
      scanCanonicalOccurrences("jvm-manifests-basic"),
      scanCanonicalRawHits("jvm-manifests-basic"),
    ]);
    const occurrence = occurrences.findings.find(
      (entry) => entry.identity.identityKey === "occurrence:pd:Username",
    );
    const raw = rawHits.findings.find((entry) => entry.identity.identityKey === "raw_hit:pd:Username");
    expect(occurrence).toBeDefined();
    expect(raw).toBeDefined();
    expect(occurrence!.classification.conceptLeaf).toBe(raw!.classification.conceptLeaf);
  });

  it("covers a committed component eval case end-to-end", async () => {
    const evalCase = componentEvalCases.find((entry) => entry.id === "ts-stripe-third-party");
    expect(evalCase).toBeDefined();
    const scan = await scanCanonicalComponents(evalCase!.fixture);
    const match = scan.findings.find(
      (entry) =>
        entry.identity.identityKey === evalCase!.subject.key &&
        entry.evidenceLocations.some(
          (location) =>
            location.file_path === evalCase!.evidence.file_path &&
            location.start_line === evalCase!.evidence.start_line,
        ),
    );
    expect(match).toBeDefined();
  });
});
