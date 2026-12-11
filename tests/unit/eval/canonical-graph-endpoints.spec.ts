import {
  parseTypedFlowKey,
  parseTypedFlowKeyOrThrow,
  ProseFlowKeyError,
  flowEndpointsMatch,
  flowDataCategoriesMatch,
  typedComponentEndpointsMatch,
} from "../../eval/canonical";

describe("parseTypedFlowKey", () => {
  it("parses typed component endpoint keys", () => {
    const result = parseTypedFlowKey("flow:asset:api->third_party:stripe");
    expect(result.parsed).toBe(true);
    if (!result.parsed) {
      throw new Error("expected parsed result");
    }
    expect(result.endpoints.source).toEqual({
      componentType: "asset",
      endpointKey: "api",
    });
    expect(result.endpoints.target).toEqual({
      componentType: "third_party",
      endpointKey: "stripe",
    });
  });

  it("rejects prose flow keys without typed endpoints", () => {
    const prose = parseTypedFlowKey("flow:password->wp_check_password");
    expect(prose.parsed).toBe(false);
    if (prose.parsed) {
      throw new Error("expected unparsed prose key");
    }
    expect(prose.reason).toMatch(/type:name/i);
  });

  it("rejects pseudo-endpoint prose keys", () => {
    const result = parseTypedFlowKey("flow:authorization-header->basic-authorization");
    expect(result.parsed).toBe(false);
  });

  it("throws ProseFlowKeyError for prose keys via parseTypedFlowKeyOrThrow", () => {
    expect(() => parseTypedFlowKeyOrThrow("flow:session->session-authenticator")).toThrow(
      ProseFlowKeyError,
    );
  });
});

describe("flow endpoint matching", () => {
  it("matches typed endpoints and ignores display-only differences", () => {
    const left = {
      source: { componentType: "asset", endpointKey: "api" },
      target: { componentType: "third_party", endpointKey: "stripe" },
    };
    const right = {
      source: { componentType: "asset", endpointKey: "api" },
      target: { componentType: "third_party", endpointKey: "stripe" },
    };
    expect(flowEndpointsMatch(left, right)).toBe(true);
  });

  it("requires asserted vendor on typed third-party endpoints when present", () => {
    const expected = {
      componentType: "third_party",
      endpointKey: "stripe",
      optionalAssertion: { vendor: "stripe" },
    };
    const actual = {
      componentType: "third_party",
      endpointKey: "stripe",
      optionalAssertion: { vendor: "checkr" },
    };
    expect(typedComponentEndpointsMatch(expected, actual)).toBe(false);
  });

  it("compares flow data categories as taxonomy concepts, with no pre-DPV aliases (DATAP-947)", () => {
    expect(flowDataCategoriesMatch(["pd:EmailAddress"], ["pd:EmailAddress"])).toBe(true);
    expect(flowDataCategoriesMatch(["pd:EmailAddress"], ["email"])).toBe(false);
    expect(flowDataCategoriesMatch(["email_address"], ["pd:EmailAddress"])).toBe(false);
  });

  describe("flowDataCategoriesMatch superset semantics (DATAP-819)", () => {
    it("matches identical category sets", () => {
      expect(
        flowDataCategoriesMatch(["pd:EmailAddress", "pd:Password"], ["pd:Password", "pd:EmailAddress"]),
      ).toBe(true);
    });

    it("matches when the predicted set is a superset of the gold set", () => {
      expect(flowDataCategoriesMatch(["pd:EmailAddress"], ["pd:EmailAddress", "pd:Password"])).toBe(
        true,
      );
    });

    it("fails when the predicted set is a strict subset of the gold set", () => {
      expect(flowDataCategoriesMatch(["pd:EmailAddress", "pd:Password"], ["pd:EmailAddress"])).toBe(
        false,
      );
    });

    it("fails when the sets are disjoint", () => {
      expect(flowDataCategoriesMatch(["pd:EmailAddress"], ["pd:Password"])).toBe(false);
    });

    it("fails when gold has categories and nothing is predicted", () => {
      expect(flowDataCategoriesMatch(["pd:EmailAddress"], [])).toBe(false);
    });

    it("requires nothing when gold has no categories", () => {
      expect(flowDataCategoriesMatch([], [])).toBe(true);
      expect(flowDataCategoriesMatch([], ["pd:Password"])).toBe(true);
    });
  });
});
