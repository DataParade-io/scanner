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

describe("flowDataCategories: names that are not data the flow sends (DATAP-962)", () => {
  it("does not read Python's pass statement as a password", () => {
    const code = [
      "import stripe",
      "",
      "",
      "def charge(order, amount):",
      "    try:",
      "        return stripe.PaymentIntent.create(amount=amount, receipt_email=order.email)",
      "    except stripe.error.CardError:",
      "        pass",
      "    except KeyError: pass  # nothing to refund",
    ];
    const categories = flowDataCategories(flow([["gateway.py", lineOf(code, "PaymentIntent")]]), files({ "gateway.py": code }));
    expect(categories).toEqual(["pd:EmailAddress"]);
  });

  it("still reads a pass variable that holds a password", () => {
    const code = [
      "def login(client, user):",
      '    return client.post("https://auth.vendor.io/login", data={"user": user.name, "pass": user.pass})',
    ];
    const categories = flowDataCategories(flow([["login.py", 2]]), files({ "login.py": code }));
    expect(categories).toContain("pd:Password");
  });

  it("does not give a Sentry flow the categories its scrubber removes", () => {
    const code = [
      "import sentry_sdk",
      "from sentry_sdk.scrubber import DEFAULT_PII_DENYLIST, EventScrubber",
      "",
      "",
      "def init_sentry(dsn):",
      "    pii_denylist = DEFAULT_PII_DENYLIST + [",
      '        "first_name",',
      '        "email",',
      '        "street_address",',
      "    ]",
      "    sentry_sdk.init(",
      "        dsn,",
      "        send_default_pii=False,",
      "        event_scrubber=EventScrubber(",
      "            pii_denylist=pii_denylist,",
      '            denylist=["password"],',
      "        ),",
      "    )",
    ];
    const categories = flowDataCategories(flow([["settings.py", 1]]), files({ "settings.py": code }));
    expect(categories).toEqual([]);
  });

  it("does not read the fields a before_send filter deletes", () => {
    const code = [
      'import * as Sentry from "@sentry/node";',
      "",
      "Sentry.init({",
      "  dsn: process.env.SENTRY_DSN,",
      "  beforeSend(event) {",
      "    delete event.user.email;",
      "    delete event.user.phone;",
      "    return event;",
      "  },",
      "});",
      "",
      "export function report(error: Error, userId: string) {",
      "  Sentry.captureException(error, { user: { id: userId } });",
      "}",
    ];
    const categories = flowDataCategories(flow([["sentry.ts", 1]]), files({ "sentry.ts": code }));
    expect(categories).not.toContain("pd:EmailAddress");
    expect(categories).not.toContain("pd:TelephoneNumber");
  });
});

describe("flowDataCategories: the payload of a call to a third party (DATAP-1040)", () => {
  const chat = [
    '"""Draft replies with a hosted model."""',
    "from openai import OpenAI",
    "",
    'writer = OpenAI(base_url="https://api.mistral.ai/v1")',
    "",
    "",
    "def draft_reply(ticket_body):",
    "    completion = writer.chat.completions.create(",
    '        model="mistral-small-latest",',
    '        messages=[{"role": "user", "content": ticket_body}],',
    "    )",
    "    return completion.choices[0].message.content",
  ];

  it("reads the calls that use a client built at module level", () => {
    const categories = flowDataCategories(flow([["drafts.py", lineOf(chat, "writer = OpenAI")]]), files({ "drafts.py": chat }), undefined, true);
    expect(categories).toEqual(["pd:Communication"]);
  });

  it("reads the calls through a client built on the instance", () => {
    const code = [
      "class Notifier:",
      "    def __init__(self, token):",
      '        self.http = httpx.Client(base_url="https://api.telegram.org")',
      "",
      "    def page(self, channel, summary):",
      '        self.http.post(f"/bot{TOKEN}/sendMessage", json={"chat_id": channel, "text": summary})',
    ];
    const categories = flowDataCategories(flow([["notify.py", lineOf(code, "self.http = ")]]), files({ "notify.py": code }), undefined, true);
    expect(categories).toEqual(["pd:Communication", "pd:UID"]);
  });

  it("reads the payload rules only for a flow into a third party", () => {
    expect(flowDataCategories(flow([["drafts.py", lineOf(chat, "writer = OpenAI")]]), files({ "drafts.py": chat }))).toEqual([]);
  });

  it("gives a flow into a third party the categories of the payload rules", () => {
    const thirdParty = flow([["drafts.py", lineOf(chat, "messages=")]]);
    const service = flow([["drafts.py", lineOf(chat, "messages=")]], { id: "flow_2", targetComponentId: "cmp_service" });
    annotateFlowDataCategories([thirdParty, service], [{ path: "drafts.py", content: chat.join("\n") } as never], [
      { id: "cmp_vendor", type: "third_party" } as never,
      { id: "cmp_service", type: "asset" } as never,
    ]);
    expect(thirdParty.dataCategories).toEqual(["pd:Communication"]);
    expect(service.dataCategories).toEqual([]);
  });
});
