import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import { annotateFlowDataCategories, flowDataCategories } from "../../../src/data-flow/flow-data-categories";

/** Observed data categories on flows between two components (DATAP-856). */

function flow(locations: Array<[string, number]>, extra: Partial<DetectedDataFlow> = {}): DetectedDataFlow {
  return {
    id: "flow_1",
    sourceComponentId: "cmp_app",
    targetComponentId: "cmp_vendor",
    type: "api_call",
    confidence: 0.9,
    sourceLocations: locations.map(([filePath, line]) => ({ filePath, startLine: line, endLine: line })),
    ...extra,
  };
}

const files = (map: Record<string, string[]>) => new Map(Object.entries(map));
const lineOf = (lines: string[], needle: string) => lines.findIndex((l) => l.includes(needle)) + 1;

describe("flowDataCategories", () => {
  it("reads the request window around a call", () => {
    const code = [
      "export async function sendReceipt(email: string, firstName: string) {",
      '  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {',
      '    method: "POST",',
      "    body: JSON.stringify({ to: email, first_name: firstName }),",
      "  });",
      "  return response.ok;",
      "}",
      "",
      "export function unrelated(phone: string) {",
      "  return phone;",
      "}",
    ];
    const categories = flowDataCategories(flow([["notify.ts", lineOf(code, "fetch(")]]), files({ "notify.ts": code }));
    expect(categories).toEqual(["dpx:FirstName", "pd:EmailAddress"]);
  });

  it("reads the calls that use an SDK import, but not comments or docstrings", () => {
    const code = [
      "import stripe",
      "",
      "",
      "def charge(order, amount):",
      '    """Send the password reset link."""',
      "    # the customer's ssn is never sent",
      "    return stripe.PaymentIntent.create(",
      "        amount=amount,",
      "        receipt_email=order.email,",
      "    )",
    ];
    const categories = flowDataCategories(flow([["gateway.py", 1]]), files({ "gateway.py": code }));
    expect(categories).toEqual(["pd:EmailAddress"]);
  });

  it("returns an empty list when the code names no category", () => {
    const code = ["def ping():", '    return requests.get("https://status.vendor.io")'];
    expect(flowDataCategories(flow([["ping.py", 2]]), files({ "ping.py": code }))).toEqual([]);
  });

  it("leaves intra-component flows and flows without evidence unchecked", () => {
    const code = ["def save(user):", "    user.email = email"];
    const intra = flow([["save.py", 2]], { targetComponentId: "cmp_app" });
    expect(flowDataCategories(intra, files({ "save.py": code }))).toBeUndefined();
    expect(flowDataCategories(flow([]), files({}))).toBeUndefined();
  });

  it("keeps the categories that intra-component lineage set", () => {
    const intra = flow([["save.py", 2]], { targetComponentId: "cmp_app", dataCategories: ["pd:Password"] });
    annotateFlowDataCategories([intra], [{ path: "save.py", content: "def save(user):\n    user.email = email" } as never]);
    expect(intra.dataCategories).toEqual(["pd:Password"]);
  });
});
