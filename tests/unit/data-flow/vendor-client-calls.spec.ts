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

  it("reports a request that goes through a helper once, at the call that chooses the address", async () => {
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
      ].join("\n"),
    });
    expect(places(flows)).toEqual(["Linkedin posts.py:10"]);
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
    expect(places(flows)).toEqual(["Linkedin profile.py:12"]);
  });
});
