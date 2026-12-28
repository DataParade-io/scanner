import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";

interface Input {
  at: string;
  from: string;
  to: string;
  type: string;
  categories: string[];
  locations: number;
}

async function requestInputs(files: Record<string, string[]>): Promise<Input[]> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-request-input-"));
  try {
    for (const [relativePath, lines] of Object.entries(files)) {
      const absolutePath = path.join(root, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, lines.join("\n"), "utf8");
    }
    const { scanResult } = await runDeterministicScan(root, { ...createDefaultScanConfiguration(), enableAiInference: false });
    const kinds = new Map(scanResult.components.map((component) => [component.id, component.subType ?? ""]));
    return scanResult.dataFlows
      .filter((flow) => flow.targetScopeReason === "request-input")
      .map((flow) => ({
        at: `${flow.sourceLocation?.filePath}:${flow.sourceLocation?.startLine}`,
        from: kinds.get(flow.sourceComponentId) ?? "",
        to: kinds.get(flow.targetComponentId) ?? "",
        type: flow.type,
        categories: flow.dataCategories ?? [],
        locations: flow.sourceLocations?.length ?? 1,
      }));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const NEXT: Record<string, string[]> = {
  "package.json": ['{ "name": "shop", "dependencies": { "next": "^14.0.0", "react": "^18.0.0", "zod": "^3.0.0" } }'],
  "lib/schemas.ts": ["import { z } from 'zod';", "export const updateAccountSchema = z.object({", "  email: z.string().email(),", "  name: z.string(),", "});"],
  "pages/api/join.ts": [
    "export default async function handler(req, res) {",
    "  const { name, password, inviteToken } = req.body;",
    "  const invited = req.query.plan;",
    "  res.status(200).end();",
    "}",
  ],
  "pages/api/account.ts": [
    "import { updateAccountSchema } from '../../lib/schemas';",
    "export default async function handler(req, res) {",
    "  const data = validateWithSchema(",
    "    updateAccountSchema,",
    "    req.body",
    "  );",
    "  res.status(200).end();",
    "}",
  ],
  "pages/api/products.ts": ["export default async function handler(req, res) {", "  const { name, price } = req.body;", "  res.status(200).end();", "}"],
};

describe("personal data that a person sends in a request", () => {
  it("is one flow for each handler, from the customer to the API", async () => {
    const flows = (await requestInputs(NEXT)).filter(({ at }) => at.startsWith("pages/api/join.ts"));
    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({ at: "pages/api/join.ts:2", from: "customer", to: "api", type: "api_call", locations: 2 });
    expect(flows[0]!.categories).toEqual(expect.arrayContaining(["dpx:AccessToken", "pd:Name", "pd:Password"]));
  });

  it("reads the fields of the schema that validates the input, from the start of the statement", async () => {
    const flow = (await requestInputs(NEXT)).find(({ at }) => at.startsWith("pages/api/account.ts"));
    expect(flow?.at).toBe("pages/api/account.ts:3");
    expect(flow?.categories).toEqual(expect.arrayContaining(["pd:EmailAddress", "pd:Name"]));
  });

  it("is no flow when the input names no personal data", async () => {
    expect((await requestInputs(NEXT)).some(({ at }) => at.startsWith("pages/api/products.ts"))).toBe(false);
  });

  it("reads a long list of permitted fields in Rails", async () => {
    const flows = await requestInputs({
      Gemfile: ["source 'https://rubygems.org'", "gem 'rails'"],
      "config/routes.rb": ["Rails.application.routes.draw do", "  resources :families", "end"],
      "app/controllers/families_controller.rb": [
        "class FamiliesController < ApplicationController",
        "  def family_params",
        "    params.require(:family).permit(",
        ...["case_manager", "comments", "sources", "size", "home", "children", "adults", "notes", "status"].map((field) => `      :${field},`),
        "      :guardian_first_name,",
        "      :guardian_zip_code",
        "    )",
        "  end",
        "end",
      ],
    });
    expect(flows).toHaveLength(1);
    expect(flows[0]!.categories).toEqual(expect.arrayContaining(["dpx:FirstName", "pd:PostalCode"]));
  });

  it("finds the customer of an application whose code names only an admin", async () => {
    const flows = await requestInputs({
      "composer.json": ['{ "name": "acme/forum", "require": { "laravel/framework": "^11.0" } }'],
      "routes/web.php": ["<?php", "use Illuminate\\Support\\Facades\\Route;", "Route::post('register', [RegisterController::class, 'store']);"],
      "app/Http/Middleware/VerifyAdmins.php": ["<?php", "class VerifyAdmins", "{", "    public function handle($request, $next)", "    {", "        if ($user->isAdmin()) { return $next($request); }", "    }", "}"],
      "app/Http/Controllers/RegisterController.php": [
        "<?php",
        "class RegisterController",
        "{",
        "    public function store(Request $request)",
        "    {",
        "        $email = $request->input('email');",
        "    }",
        "}",
      ],
    });
    expect(flows).toEqual([expect.objectContaining({ at: "app/Http/Controllers/RegisterController.php:6", from: "customer", to: "api", categories: ["pd:EmailAddress"] })]);
  });

  it("does not take a hash with the name params in a Rails model for a request", async () => {
    const flows = await requestInputs({
      Gemfile: ["source 'https://rubygems.org'", "gem 'rails'"],
      "config/routes.rb": ["Rails.application.routes.draw do", "  resources :users", "end"],
      "app/models/search.rb": ["class Search", "  def self.run(term)", "    params = {}", "    params[:email] = term", "    where('email = :email', params)", "  end", "end"],
    });
    expect(flows).toEqual([]);
  });
});
