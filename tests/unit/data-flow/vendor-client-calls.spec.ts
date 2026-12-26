import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";

/** Flows into third parties of a scan, as `vendor file:line`, with the data categories. */
async function outsideFlows(files: Record<string, string>): Promise<Array<{ at: string; categories: string[] }>> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-vendor-calls-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const absolutePath = path.join(root, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const { scanResult } = await runDeterministicScan(root, configuration);
    const byId = new Map(scanResult.components.map((component) => [component.id, component]));
    return scanResult.dataFlows
      .filter((flow) => byId.get(flow.targetComponentId)?.type === "third_party")
      .map((flow) => ({
        at: `${byId.get(flow.targetComponentId)!.name} ${flow.sourceLocation?.filePath}:${flow.sourceLocation?.startLine}`,
        categories: flow.dataCategories ?? [],
      }))
      .sort((left, right) => left.at.localeCompare(right.at));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const places = (flows: Array<{ at: string }>): string[] => flows.map((flow) => flow.at);

describe("calls to outside services", () => {
  it("gives each call on an SDK client its own flow at the line of the call, and none at the import", async () => {
    const flows = await outsideFlows({
      "package.json": '{ "name": "shop", "dependencies": { "stripe": "^14.0.0", "express": "^4.0.0" } }',
      "src/billing.ts": [
        "import Stripe from 'stripe';",
        "const stripe = new Stripe(process.env.STRIPE_KEY!);",
        "",
        "export async function plan(id: string) {",
        "  return stripe.subscriptions.retrieve(id);",
        "}",
        "",
        "export async function refund(charge: string) {",
        "  return stripe.refunds.create({ charge });",
        "}",
        "",
        "export function event(body: string, signature: string) {",
        "  return stripe.webhooks.constructEvent(body, signature, 'secret');",
        "}",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Stripe src/billing.ts:5", "Stripe src/billing.ts:9"]);
    expect(flows[0]!.categories).toContain("pd:Purchase");
    expect(flows[1]!.categories).toContain("pd:Transaction");
  });

  it("follows a client that another file builds and exports", async () => {
    const flows = await outsideFlows({
      "package.json": '{ "name": "shop", "dependencies": { "stripe": "^14.0.0" } }',
      "src/lib/stripe.ts": ["import Stripe from 'stripe';", "export const stripe = new Stripe(process.env.STRIPE_KEY!);"].join("\n"),
      "src/lib/cache.ts": "export const stripe = new Map<string, string>();",
      "src/checkout.ts": [
        "import { stripe } from '@/lib/stripe';",
        "export async function session(id: string) {",
        "  return await stripe.checkout.sessions.retrieve(id);",
        "}",
      ].join("\n"),
      "src/other.ts": ["import { stripe } from './lib/cache';", "export const seen = (id: string) => stripe.get(id);"].join("\n"),
    });
    expect(places(flows)).toEqual(["Stripe src/checkout.ts:3"]);
  });

  it("follows a Go field typed with the project's own client type for the vendor", async () => {
    const flows = await outsideFlows({
      "go.mod": "module example.com/shop\n\ngo 1.21\n\nrequire github.com/stripe/stripe-go/v74 v74.0.0\n",
      "server/server.go": ["package server", "", "type Server struct {", "	stripe stripeAPI", "	users  *UserStore", "}"].join("\n"),
      "server/payments.go": [
        "package server",
        "",
        "import (",
        '	"github.com/stripe/stripe-go/v74"',
        '	"github.com/stripe/stripe-go/v74/customer"',
        ")",
        "",
        "type stripeAPI interface {",
        "	GetCustomer(id string) (*stripe.Customer, error)",
        "}",
        "",
        "type realStripeAPI struct{}",
        "",
        "func (s *realStripeAPI) GetCustomer(id string) (*stripe.Customer, error) {",
        "	return customer.Get(id, nil)",
        "}",
        "",
        "func (s *Server) billing(id string) error {",
        "	_, err := s.stripe.GetCustomer(id)",
        "	s.users.Touch(id)",
        "	return err",
        "}",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Stripe server/payments.go:15", "Stripe server/payments.go:19"]);
  });

  it("reads a Java field of the SDK's client type and not the request objects", async () => {
    const flows = await outsideFlows({
      "pom.xml": "<project><artifactId>shop</artifactId></project>",
      "src/main/java/shop/PayServiceImpl.java": [
        "package shop;",
        "import com.alipay.api.AlipayClient;",
        "import com.alipay.api.request.AlipayTradeQueryRequest;",
        "public class PayServiceImpl {",
        "    private AlipayClient alipayClient;",
        "    public String query(String tradeNo) {",
        "        AlipayTradeQueryRequest request = new AlipayTradeQueryRequest();",
        "        request.setBizContent(tradeNo);",
        "        return alipayClient.execute(request).getBody();",
        "    }",
        "}",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Alipay src/main/java/shop/PayServiceImpl.java:9"]);
  });

  it("keeps one flow for each HTTP request to the same service", async () => {
    const flows = await outsideFlows({
      "package.json": '{ "name": "shop" }',
      "src/github.ts": [
        "export async function me(token: string) {",
        "  return fetch('https://api.github.com/user', { headers: { Authorization: token } });",
        "}",
        "export async function emails(token: string) {",
        "  return fetch('https://api.github.com/user/emails', { headers: { Authorization: token } });",
        "}",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Github src/github.ts:2", "Github src/github.ts:5"]);
  });

  it("keeps the flow at the import when no call is found", async () => {
    const flows = await outsideFlows({
      "package.json": '{ "name": "shop" }',
      "src/billing.ts": ["import Stripe from 'stripe';", "export type Plan = Stripe.Plan;"].join("\n"),
    });
    expect(places(flows)).toEqual(["Stripe src/billing.ts:1"]);
  });

  it("sends a request to the vendor that the finding names when two vendors share an address", async () => {
    const flows = await outsideFlows({
      "package.json": '{ "name": "shop" }',
      "src/google.ts": [
        "export const files = () => fetch('https://www.googleapis.com/drive/v3/files');",
        "export const me = () => fetch('https://www.googleapis.com/oauth2/v3/userinfo');",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Google Drive src/google.ts:1", "Googleapis src/google.ts:2"]);
  });

  it("reports a request that goes through a helper once, at the request in the helper, with the data of its callers", async () => {
    const flows = await outsideFlows({
      "requirements.txt": "httpx\n",
      "posts.py": [
        "import httpx",
        "",
        "API = 'https://api.linkedin.com/v2'",
        "",
        "async def _send(url, body):",
        "    return await httpx.post(url, json=body)",
        "",
        "async def _post_to(api, body):",
        "    url = f'{api}/ugcPosts'",
        "    return await _send(url, body)",
        "",
        "async def create(body):",
        "    return await _post_to(API, body)",
        "",
        "async def invite(email):",
        "    return await _send('https://api.linkedin.com/v2/invitations', {'email': email})",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Linkedin posts.py:6"]);
    expect(flows[0]!.categories).toContain("pd:EmailAddress");
  });

  it("reports a request at the helper when the helper has the whole address", async () => {
    const flows = await outsideFlows({
      "requirements.txt": "httpx\n",
      "posts.py": [
        "import httpx",
        "",
        "async def _create(body):",
        "    return await httpx.post('https://api.linkedin.com/v2/ugcPosts', json=body)",
        "",
        "async def text(body):",
        "    return await _create(body)",
        "",
        "async def image(body):",
        "    return await _create(body)",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Linkedin posts.py:4"]);
  });

  it("leaves out a local helper that nothing calls", async () => {
    const flows = await outsideFlows({
      "requirements.txt": "httpx\n",
      "profile.py": [
        "import httpx",
        "",
        "async def profile():",
        "    base = 'https://api.linkedin.com/v2'",
        "",
        "    async def _get(path):",
        "        return await httpx.get(f'{base}{path}')",
        "",
        "    async def _delete(path):",
        "        return await httpx.delete(f'{base}{path}')",
        "",
        "    return await _get('/me')",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Linkedin profile.py:7"]);
  });

  it("adds the credentials that the client and a helper of the class send with each request", async () => {
    const flows = await outsideFlows({
      "requirements.txt": "httpx\n",
      "forum.py": [
        "import httpx",
        "",
        "class Forum:",
        "    def __init__(self, session_cookie, other):",
        "        self._http = httpx.AsyncClient(",
        "            base_url='https://www.reddit.com',",
        "            cookies={'reddit_session': session_cookie},",
        "        )",
        "        self._other = httpx.AsyncClient(headers={'Authorization': f'Bearer {other.access_token}'})",
        "",
        "    async def _get(",
        "        self,",
        "        path,",
        "    ):",
        "        return await self._http.get(path)",
        "",
        "    async def me(self):",
        "        return await self._get('/api/me.json')",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Reddit forum.py:15"]);
    expect(flows[0]!.categories).toContain("dpx:SessionToken");
    expect(flows[0]!.categories).not.toContain("dpx:AccessToken");
  });

  it("gives no flow to the base address of a client next to its request", async () => {
    const flows = await outsideFlows({
      "package.json": '{ "name": "shop", "dependencies": { "axios": "^1.0.0" } }',
      "src/crm.ts": [
        "import axios from 'axios';",
        "const crm = axios.create({",
        "  baseURL: 'https://api.hubapi.com',",
        "  headers: { Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}` },",
        "});",
        "export const save = (email: string) =>",
        "  crm.post('/crm/v3/objects/contacts', { properties: { email } });",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Hubspot src/crm.ts:7"]);
    expect(flows[0]!.categories).toEqual(expect.arrayContaining(["dpx:AccessToken", "pd:EmailAddress"]));
  });

  it("gives no flow to a line that signs the request it is an argument of", async () => {
    const flows = await outsideFlows({
      "requirements.txt": "httpx\n",
      "posts.py": [
        "import httpx",
        "",
        "def _signature(method, url):",
        "    return method + url",
        "",
        "def post(text):",
        "    url = 'https://api.x.com/2/tweets'",
        "    return httpx.post(",
        "        url,",
        "        headers={'Authorization': _signature('POST', url)},",
        "        json={'text': text},",
        "    )",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["X posts.py:8"]);
  });

  it("keeps the flow at the caller when the helper is in another file and does not name the service", async () => {
    const flows = await outsideFlows({
      "requirements.txt": "httpx\n",
      "net.py": ["import httpx", "", "async def send(url, body):", "    return await httpx.post(url, json=body)"].join("\n"),
      "posts.py": [
        "from net import send",
        "",
        "async def create(body):",
        "    return await send('https://api.linkedin.com/v2/ugcPosts', body)",
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Linkedin posts.py:4"]);
  });
});
