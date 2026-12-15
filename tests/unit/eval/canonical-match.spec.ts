import {
  buildAcceptedGoldExpectation,
  buildScannerFinding,
  conceptCorrectness,
  contractVersionsMatch,
  observationsMatch,
  sampleEvidence,
  stampEnvelope,
  strictCorrectness,
  withId,
} from "../../eval/canonical";

const evidence = [sampleEvidence("src/app.ts", 5, 5)];

describe("canonical strict matching", () => {
  it("treats identity mismatch with matching display name as a strict miss", () => {
    const expectation = withId(
      buildAcceptedGoldExpectation({
        layer: "components",
        identityKey: "repo::db-a",
        conceptLeaf: "database",
        componentType: "asset",
        componentSubtype: "database",
        evidenceLocations: evidence,
        displayText: "Primary DB",
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "components",
        identityKey: "repo::db-b",
        conceptLeaf: "database",
        componentType: "asset",
        componentSubtype: "database",
        evidenceLocations: evidence,
        displayText: "Primary DB",
      }),
    );
    expect(strictCorrectness(expectation, finding)).toBe(false);
    expect(observationsMatch(expectation, finding)).toBe(false);
  });

  it("treats identity mismatch with matching observed-token candidate as a strict miss", () => {
    const expectation = withId(
      buildAcceptedGoldExpectation({
        layer: "occurrences",
        identityKey: "occurrence:email",
        conceptLeaf: "email_address",
        evidenceLocations: evidence,
        observedTokenCandidates: [
          {
            value: "userEmail",
            evidenceRef: 0,
            provenance: "legacy-subject-name",
            validationState: "verified",
          },
        ],
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "occurrences",
        identityKey: "occurrence:phone",
        conceptLeaf: "phone_number",
        evidenceLocations: evidence,
        observedTokenCandidates: [
          {
            value: "userEmail",
            evidenceRef: 0,
            provenance: "scanner",
            validationState: "verified",
          },
        ],
      }),
    );
    expect(strictCorrectness(expectation, finding)).toBe(false);
  });

  it("succeeds when asserted fields and evidence match without display", () => {
    const expectation = withId(
      buildAcceptedGoldExpectation({
        layer: "components",
        identityKey: "repo::api",
        conceptLeaf: "api_surface",
        componentType: "asset",
        componentSubtype: "api",
        evidenceLocations: evidence,
        displayText: "Legacy API Name",
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "components",
        identityKey: "repo::api",
        conceptLeaf: "api_surface",
        componentType: "asset",
        componentSubtype: "api",
        evidenceLocations: evidence,
      }),
    );
    expect(strictCorrectness(expectation, finding)).toBe(true);
  });

  it("requires asserted vendor for third-party strict match", () => {
    const expectation = withId(
      buildAcceptedGoldExpectation({
        layer: "components",
        identityKey: "repo::stripe",
        conceptLeaf: "payment_processor",
        componentType: "third_party",
        componentSubtype: "saas_service",
        optionalAssertion: { vendor: "stripe" },
        evidenceLocations: evidence,
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "components",
        identityKey: "repo::stripe",
        conceptLeaf: "payment_processor",
        componentType: "third_party",
        componentSubtype: "saas_service",
        optionalAssertion: { vendor: "checkr" },
        evidenceLocations: evidence,
      }),
    );
    expect(strictCorrectness(expectation, finding)).toBe(false);
  });

  it("rejects mismatched contractVersion", () => {
    const expectation = withId(
      buildAcceptedGoldExpectation({
        layer: "components",
        identityKey: "repo::db",
        conceptLeaf: "database",
        componentType: "asset",
        componentSubtype: "database",
        evidenceLocations: evidence,
        adapterMapVersion: "gold-digest",
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "components",
        identityKey: "repo::db",
        conceptLeaf: "database",
        componentType: "asset",
        componentSubtype: "database",
        evidenceLocations: evidence,
        adapterMapVersion: "scanner-digest",
      }),
    );
    expect(contractVersionsMatch(expectation, finding)).toBe(true);
    expect(strictCorrectness(expectation, finding)).toBe(true);
  });
});

describe("canonical concept correctness", () => {
  it("does not credit exact-leaf when only ancestor matches", () => {
    const expectation = withId(
      buildAcceptedGoldExpectation({
        layer: "occurrences",
        identityKey: "occurrence:driver-licence",
        conceptLeaf: "driver_licence",
        conceptAncestry: ["national_identifier", "driver_licence"],
        evidenceLocations: evidence,
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "occurrences",
        identityKey: "occurrence:driver-licence",
        conceptLeaf: "national_identifier",
        conceptAncestry: ["national_identifier"],
        evidenceLocations: evidence,
      }),
    );
    const correctness = conceptCorrectness(expectation, finding);
    expect(correctness.exactLeaf).toBe(false);
    expect(correctness.ancestorCategory).toBe(true);
    expect(strictCorrectness(expectation, finding)).toBe(false);
  });
});

describe("flow concept subtype matching (DATAP-819, DATAP-1040)", () => {
  const flowEvidence = [sampleEvidence("src/db.ts", 10, 12)];
  const flowGold = (conceptLeaf: string) =>
    withId(
      buildAcceptedGoldExpectation({
        layer: "data-flows",
        identityKey: "flow:asset:api->asset:database",
        conceptLeaf,
        evidenceLocations: flowEvidence,
      }),
    );
  const flowFinding = (conceptLeaf: string) =>
    withId(
      buildScannerFinding({
        layer: "data-flows",
        identityKey: "flow:asset:api->asset:database",
        conceptLeaf,
        evidenceLocations: flowEvidence,
      }),
    );

  it("matches a predicted database_query to a gold data_transfer", () => {
    expect(conceptCorrectness(flowGold("data_transfer"), flowFinding("database_query")).exactLeaf).toBe(
      true,
    );
  });

  it("does not match a predicted data_transfer to a gold database_query", () => {
    expect(conceptCorrectness(flowGold("database_query"), flowFinding("data_transfer")).exactLeaf).toBe(
      false,
    );
  });

  it("matches every predicted flow type to a gold generic data_transfer", () => {
    for (const flowType of ["api_call", "message_queue", "file_transfer", "webhook", "rpc", "data_transfer"]) {
      expect(conceptCorrectness(flowGold("data_transfer"), flowFinding(flowType)).exactLeaf).toBe(true);
    }
  });

  it("does not match a predicted flow with no flow type to a gold data_transfer", () => {
    expect(conceptCorrectness(flowGold("data_transfer"), flowFinding("")).exactLeaf).toBe(false);
  });

  it("keeps same-type matches, and two different specific flow types stay a miss", () => {
    expect(conceptCorrectness(flowGold("database_query"), flowFinding("database_query")).exactLeaf).toBe(
      true,
    );
    expect(conceptCorrectness(flowGold("api_call"), flowFinding("database_query")).exactLeaf).toBe(false);
    expect(conceptCorrectness(flowGold("database_query"), flowFinding("api_call")).exactLeaf).toBe(false);
  });

  it("does not apply the flow hierarchy to other layers", () => {
    const gold = withId(
      buildAcceptedGoldExpectation({
        layer: "components",
        identityKey: "repo::x",
        conceptLeaf: "data_transfer",
        evidenceLocations: flowEvidence,
      }),
    );
    const finding = withId(
      buildScannerFinding({
        layer: "components",
        identityKey: "repo::x",
        conceptLeaf: "database_query",
        evidenceLocations: flowEvidence,
      }),
    );
    expect(conceptCorrectness(gold, finding).exactLeaf).toBe(false);
  });
});

