import type { FlowControlEvidence } from "../../../src/core/types/data-flow";
import {
  isStructuralFlowForStride,
  strideThreatsForComponent,
  strideThreatsForFlow,
  type ElementThreat,
} from "../../../src/threats/stride";

/** Threat statuses from control evidence (DATAP-915). */

const byCategory = (threats: ElementThreat[]) => Object.fromEntries(threats.map((t) => [t.category, t]));

function control(id: string, effect: FlowControlEvidence["effect"], line = 1): FlowControlEvidence {
  return { control: id, effect, filePath: "app.py", line };
}

describe("STRIDE statuses", () => {
  it("leaves every category unknown without evidence", () => {
    const threats = strideThreatsForFlow({ controls: [] });
    expect(threats.every((t) => t.status === "unknown" && t.evidence === undefined && t.statusRuleId === undefined)).toBe(
      true,
    );
  });

  it("marks T and I mitigated by TLS and D by a timeout, with the rule and evidence", () => {
    const t = byCategory(strideThreatsForFlow({ controls: [control("tls", "mitigates", 4), control("timeout", "mitigates", 9)] }));
    expect(t.T!.status).toBe("mitigated");
    expect(t.I!.status).toBe("mitigated");
    expect(t.I!.statusRuleId).toBe("stride/v4/data_flow/I");
    expect(t.I!.evidence).toEqual([{ control: "tls", filePath: "app.py", line: 4 }]);
    expect(t.D!.status).toBe("mitigated");
    expect(t.D!.evidence).toEqual([{ control: "timeout", filePath: "app.py", line: 9 }]);
  });

  it("lets a weakening control win: plain HTTP opens T and I", () => {
    const t = byCategory(
      strideThreatsForFlow({ controls: [control("tls", "mitigates", 2), control("plaintext_http", "weakens", 7)] }),
    );
    expect(t.T!.status).toBe("open");
    expect(t.I!.status).toBe("open");
    expect(t.I!.evidence).toEqual([{ control: "plaintext_http", filePath: "app.py", line: 7 }]);
    expect(t.D!.status).toBe("unknown");
  });

  it("counts a webhook signature check against tampering, not disclosure", () => {
    const t = byCategory(
      strideThreatsForFlow({
        controls: [],
        authentication: {
          status: "seen",
          kinds: ["webhook_signature"],
          evidence: [{ kind: "webhook_signature", filePath: "hook.py", line: 12 }],
        },
      }),
    );
    expect(t.T!.status).toBe("mitigated");
    expect(t.T!.evidence).toEqual([{ control: "auth:webhook_signature", filePath: "hook.py", line: 12 }]);
    expect(t.I!.status).toBe("unknown");
  });

  it("marks an external entity mitigated only when every checked flow is", () => {
    const vendor = { type: "third_party", subType: "saas_service" };
    const tls = { controls: [control("tls", "mitigates")] };
    const none = { controls: [] };
    const notChecked = {};
    expect(byCategory(strideThreatsForComponent(vendor, [tls, notChecked])).S!.status).toBe("mitigated");
    expect(byCategory(strideThreatsForComponent(vendor, [tls, none])).S!.status).toBe("unknown");
    expect(byCategory(strideThreatsForComponent(vendor, [])).S!.status).toBe("unknown");
    const open = byCategory(strideThreatsForComponent(vendor, [tls, { controls: [control("tls_verify_disabled", "weakens", 5)] }]));
    expect(open.S!.status).toBe("open");
    expect(open.S!.statusRuleId).toBe("stride/v4/external_entity/S");
    expect(open.R!.status).toBe("unknown");
  });

  it("ignores flow controls on processes and data stores (they read code evidence)", () => {
    const flows = [{ controls: [control("tls", "mitigates")] }];
    const threats = [
      ...strideThreatsForComponent({ type: "asset", subType: "service" }, flows),
      ...strideThreatsForComponent({ type: "asset", subType: "database" }, flows),
    ];
    expect(threats.every((t) => t.status === "unknown")).toBe(true);
  });
});

describe("structural flows", () => {
  const tlsControl = { control: "tls", effect: "mitigates" as const, filePath: "app.ts", line: 3 };

  it.each(["uses_in_process", "exposes", "depends_on", "provisions"] as const)(
    "gives a %s flow no threats",
    (relationship) => {
      expect(isStructuralFlowForStride({ relationship })).toBe(true);
      expect(strideThreatsForFlow({ relationship, controls: [tlsControl] })).toEqual([]);
    },
  );

  it.each(["invokes", "queries", "interacts", "authenticates_via"] as const)(
    "keeps threats on a %s flow",
    (relationship) => {
      expect(isStructuralFlowForStride({ relationship })).toBe(false);
      expect(strideThreatsForFlow({ relationship }).map((threat) => threat.category)).toEqual(["T", "I", "D"]);
    },
  );

  it("does not read a structural flow when deciding an external entity's status", () => {
    const vendor = { type: "third_party", subType: "saas_service" };
    const structuralFlowWithoutEvidence = { relationship: "depends_on" as const, controls: [] };
    const realFlowWithTls = { relationship: "invokes" as const, controls: [tlsControl] };
    const spoofing = strideThreatsForComponent(vendor, [realFlowWithTls, structuralFlowWithoutEvidence]).find(
      (threat) => threat.category === "S",
    );
    expect(spoofing?.status).toBe("mitigated");
  });
});

describe("STRIDE statuses from code evidence on processes and data stores (DATAP-977)", () => {
  const api = (controls: FlowControlEvidence[]) => ({ type: "asset", subType: "api", controls });
  const status = (threats: ElementThreat[]) => Object.fromEntries(threats.map((t) => [t.category, t.status]));

  it("opens T, I and D from SQL or $where injection, with the rule id and evidence", () => {
    const t = byCategory(strideThreatsForComponent(api([control("nosql_where_injection", "weakens", 12)])));
    expect(t.T!.status).toBe("open");
    expect(t.I!.status).toBe("open");
    expect(t.D!.status).toBe("open");
    expect(t.D!.statusRuleId).toBe("stride/v4/process/D");
    expect(t.D!.evidence).toEqual([{ control: "nosql_where_injection", filePath: "app.py", line: 12 }]);
    expect(t.S!.status).toBe("unknown");
    const sql = status(strideThreatsForComponent(api([control("sql_string_built", "weakens")])));
    expect(sql).toMatchObject({ T: "open", I: "open", D: "unknown", E: "unknown" });
  });

  it("opens E from an object lookup by request id and S from default credentials", () => {
    expect(status(strideThreatsForComponent(api([control("object_lookup_by_request_id", "weakens")]))).E).toBe("open");
    expect(status(strideThreatsForComponent(api([control("default_credentials", "weakens")]))).S).toBe("open");
  });

  it("mitigates D from a rate limit and S from a sign-in throttle or a one-time-password check", () => {
    expect(status(strideThreatsForComponent(api([control("rate_limit", "mitigates")]))).D).toBe("mitigated");
    const auth = { type: "asset", subType: "auth_service", controls: [control("mfa_verification", "mitigates", 3)] };
    expect(status(strideThreatsForComponent(auth)).S).toBe("mitigated");
    expect(status(strideThreatsForComponent({ ...auth, controls: [control("login_throttle", "mitigates")] })).S).toBe("mitigated");
  });

  it("lets open win over mitigated in the same category", () => {
    const both = api([control("rate_limit", "mitigates"), control("nosql_where_injection", "weakens")]);
    expect(status(strideThreatsForComponent(both)).D).toBe("open");
    const s = { type: "asset", subType: "api", controls: [control("login_throttle", "mitigates"), control("default_credentials", "weakens")] };
    expect(status(strideThreatsForComponent(s)).S).toBe("open");
  });

  it("opens data store T and I from query injection, and mitigates nothing there", () => {
    const store = { type: "asset", subType: "database", controls: [control("nosql_operator_injection", "weakens", 7)] };
    expect(status(strideThreatsForComponent(store))).toMatchObject({ T: "open", I: "unknown", R: "unknown", D: "unknown" });
    const where = { ...store, controls: [control("nosql_where_injection", "weakens")] };
    expect(status(strideThreatsForComponent(where))).toMatchObject({ T: "open", I: "open" });
    expect(status(strideThreatsForComponent({ ...store, controls: [control("rate_limit", "mitigates")] })).D).toBe("unknown");
  });

  it("leaves a process unknown without code evidence, and ignores an evidence id a category does not list", () => {
    expect(Object.values(status(strideThreatsForComponent(api([])))).every((s) => s === "unknown")).toBe(true);
    expect(status(strideThreatsForComponent(api([control("rate_limit", "mitigates")]))).T).toBe("unknown");
  });
});
