/**
 * A third-party import rule is tested against the module specifier only (DATAP-1030): not against
 * the names that the import binds, not against a relative or alias import, not against a type-only
 * import. The `near miss` cases are the inputs that look like a vendor and are not one.
 */
import type { FileInfo, FileLanguage } from "../../../src/core/types/file";
import type { RawFinding } from "../../../src/core/types/detection";
import { matchPatterns } from "../../../src/patterns/engine";
import { buildCodeModel } from "../../../src/analyzers/typescript/parser";
import { detectExternalApiCalls } from "../../../src/analyzers/typescript/third-party-detection";
import { detectPythonPatterns } from "../../../src/analyzers/python/detector";
import { detectGoPatterns } from "../../../src/analyzers/go/detector";
import { detectJvmPatterns } from "../../../src/analyzers/jvm/detector";
import { detectCSharpPatterns } from "../../../src/analyzers/csharp/detector";
import { detectRubyPatterns } from "../../../src/analyzers/ruby/detector";
import { getRuleEngine } from "../../../src/rules";

function fileOf(filePath: string, language: FileLanguage, content: string): FileInfo {
  return { path: filePath, name: filePath.split("/").pop() ?? filePath, language, size: content.length, content };
}

function vendors(findings: RawFinding[]): string[] {
  return findings.filter((f) => f.pattern === "external_api_call" && f.properties?.sdkPackage !== undefined).map((f) => f.name);
}

function tsVendors(content: string, filePath = "src/billing/charge.ts"): string[] {
  const file = fileOf(filePath, "typescript", content);
  return vendors(detectExternalApiCalls(file, buildCodeModel(file)));
}

describe("TypeScript import rules match the module specifier only", () => {
  it("finds a vendor by its module", () => {
    expect(tsVendors('import Stripe from "stripe";')).toEqual(["stripe"]);
    expect(tsVendors('const Stripe = require("stripe");')).toEqual(["stripe"]);
  });

  it("near miss: a relative import with a vendor-like path or name", () => {
    expect(tsVendors('import Stripe from "./stripe";')).toEqual([]);
    expect(tsVendors('import { client } from "../lib/stripe";')).toEqual([]);
    expect(tsVendors('const twilio = require("./twilio-mock");')).toEqual([]);
  });

  it("near miss: an imported name that is a vendor name, from a local module", () => {
    expect(tsVendors('import { Stripe } from "./stripe-wrapper";')).toEqual([]);
    expect(tsVendors('import * as sendgrid from "@acme/mailer";')).toEqual([]);
    expect(tsVendors('import { StripeCustomer } from "@acme/billing";')).toEqual([]);
  });

  it("near miss: a project alias", () => {
    expect(tsVendors('import { stripe } from "@/lib/stripe";')).toEqual([]);
    expect(tsVendors('import { stripe } from "~/server/stripe";')).toEqual([]);
    expect(tsVendors('import { stripe } from "#services/stripe";')).toEqual([]);
  });

  it("near miss: a type-only import", () => {
    expect(tsVendors('import type Stripe from "stripe";')).toEqual([]);
    expect(tsVendors('import type { Stripe } from "stripe";')).toEqual([]);
    expect(tsVendors('import { type Stripe, type Charge } from "stripe";')).toEqual([]);
  });

  it("keeps an import that brings in a value next to a type", () => {
    expect(tsVendors('import Stripe, { type Charge } from "stripe";')).toEqual(["stripe"]);
    expect(tsVendors('import { type Charge, Stripe } from "stripe";')).toEqual(["stripe"]);
  });

  it("near miss: a package that shares a prefix with a vendor", () => {
    expect(tsVendors('import stripAnsi from "strip-ansi";')).toEqual([]);
    expect(tsVendors('import twilight from "twilight-theme";')).toEqual([]);
  });

  it("lowers the confidence of an import in a test file and keeps the finding", () => {
    const source = 'import Stripe from "stripe";';
    const production = detectExternalApiCalls(fileOf("src/billing/charge.ts", "typescript", source), buildCodeModel(fileOf("src/billing/charge.ts", "typescript", source)));
    const testFile = fileOf("src/billing/charge.spec.ts", "typescript", source);
    const inTest = detectExternalApiCalls(testFile, buildCodeModel(testFile));
    const confidenceOf = (findings: RawFinding[]) => findings.find((f) => f.name === "stripe")?.confidence;
    expect(confidenceOf(production)).toBe(0.85);
    expect(confidenceOf(inTest)).toBe(0.55);
  });
});

describe("a dev dependency of a manifest has a lower confidence", () => {
  const manifestFile = fileOf("package.json", "typescript", "");
  const run = (devDependency: boolean | undefined) =>
    matchPatterns({
      language: "typescript",
      file: manifestFile,
      normalizedPath: "package.json",
      imports: [{ module: "stripe", names: ["stripe"], devDependency, startLine: 4, endLine: 4 }],
    }).find((f) => f.name === "stripe");

  it("keeps the finding with the lowered confidence", () => {
    expect(run(true)?.confidence).toBe(0.55);
    expect(run(false)?.confidence).toBe(0.85);
    expect(run(undefined)?.confidence).toBe(0.85);
  });
});

describe("Python import rules", () => {
  const py = (content: string) => vendors(detectPythonPatterns(fileOf("app/payments.py", "python", content)));

  it("finds a vendor by its module", () => {
    expect(py("import stripe\n")).toEqual(["stripe"]);
    expect(py("from stripe import Charge\n")).toEqual(["stripe"]);
  });

  it("near miss: a relative import of a vendor-like module or name", () => {
    expect(py("from .stripe import Charge\n")).toEqual([]);
    expect(py("from . import stripe\n")).toEqual([]);
    expect(py("from ..billing import StripeClient\n")).toEqual([]);
  });

  it("near miss: a name that is a vendor name, from a local package", () => {
    expect(py("from billing import stripe_client, Twilio\n")).toEqual([]);
  });
});

describe("languages whose parser derives the module forms keep working", () => {
  it("C#: a using of a vendor namespace is found, in any case", () => {
    const content = "using Stripe;\nnamespace App { class A {} }\n";
    expect(vendors(detectCSharpPatterns(fileOf("src/A.cs", "csharp", content)))).toContain("stripe");
  });

  it("C#: near miss, a using alias that is named like a vendor", () => {
    const content = "using Stripe = App.Billing.Gateway;\nnamespace App { class A {} }\n";
    expect(vendors(detectCSharpPatterns(fileOf("src/A.cs", "csharp", content)))).toEqual([]);
  });

  it("Java: an import of a vendor package is found", () => {
    const content = "package app;\nimport com.stripe.model.Charge;\nclass A {}\n";
    expect(vendors(detectJvmPatterns(fileOf("src/A.java", "java", content)))).toContain("stripe");
  });

  it("Go: an import path of a vendor is found, an alias is not a vendor", () => {
    const vendor = 'package main\nimport "github.com/stripe/stripe-go/v76"\nfunc main() {}\n';
    expect(vendors(detectGoPatterns(fileOf("main.go", "go", vendor)))).toContain("stripe");
    const aliased = 'package main\nimport stripe "example.com/acme/payments"\nfunc main() {}\n';
    expect(vendors(detectGoPatterns(fileOf("main.go", "go", aliased)))).toEqual([]);
  });

  it("Ruby: a require of a vendor gem is found, a relative require is not", () => {
    expect(vendors(detectRubyPatterns(fileOf("app/pay.rb", "ruby", 'require "stripe"\n')))).toContain("stripe");
    expect(vendors(detectRubyPatterns(fileOf("app/pay.rb", "ruby", 'require_relative "./stripe_wrapper"\n')))).toEqual([]);
  });
});

describe("every third-party import rule", () => {
  const importRules = getRuleEngine()
    .pack("third-party-services", "third_party_service")
    .rules.filter((rule) => rule.outcome.role === "import");

  /** The first positive fixture of the rule is a module that the rule matches. */
  const moduleOf = (rule: (typeof importRules)[number]): string => rule.fixtures.positive[0]!.code;
  /** The ids of the import rules that name a service for these imports. */
  const run = (imports: Array<{ module: string; names: string[]; typeOnly?: boolean }>): string[] =>
    matchPatterns({ language: "typescript", file: fileOf("src/a.ts", "typescript", ""), normalizedPath: "src/a.ts", imports }).flatMap(
      (f) => f.producedByRules ?? [],
    );

  it("has import rules", () => {
    expect(importRules.length).toBeGreaterThan(100);
  });

  it("names its service by its module, and by nothing else", () => {
    const wrong: string[] = [];
    for (const rule of importRules) {
      const module = moduleOf(rule);
      const named = (imports: Parameters<typeof run>[0]) => run(imports).includes(rule.id);
      if (!named([{ module, names: [] }])) wrong.push(`${rule.id}: its module is not found`);
      if (named([{ module: `./${module}`, names: [module] }])) wrong.push(`${rule.id}: a relative import is found`);
      if (named([{ module: `../${module}`, names: [] }])) wrong.push(`${rule.id}: a parent-relative import is found`);
      if (named([{ module: "@acme/local-library", names: [module] }])) wrong.push(`${rule.id}: an imported name is found`);
      if (named([{ module, names: [module], typeOnly: true }])) wrong.push(`${rule.id}: a type-only import is found`);
    }
    expect(wrong).toEqual([]);
  });
});
