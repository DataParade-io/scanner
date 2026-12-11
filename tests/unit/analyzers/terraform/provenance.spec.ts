import { detectTerraformPatterns } from "../../../../src/analyzers/terraform/detector";
import { loadTerraformPatternConfig } from "../../../../src/analyzers/terraform/terraform-detection-config";
import { getRuleEngine } from "../../../../src/rules";

const source = [
  'provider "aws" {',
  '  region = "us-east-1"',
  "}",
  'module "network" {',
  '  source = "./network"',
  "}",
  'resource "aws_s3_bucket" "logs" {',
  '  bucket = "logs"',
  "}",
  'resource "aws_s3_bucket_versioning" "logs" {',
  "  bucket = aws_s3_bucket.logs.id",
  "}",
  'resource "aws_lambda_function" "api" {',
  "  role = aws_s3_bucket.logs.arn",
  "}",
  'resource "example_unknown_thing" "x" {',
  "}",
].join("\n");

describe("terraform findings name the rules that produced them (DATAP-1007)", () => {
  const findings = detectTerraformPatterns(
    { path: "main.tf", name: "main.tf", content: source, language: "terraform", size: source.length },
    loadTerraformPatternConfig(),
  );
  const byAddress = (address: string) => findings.find((f) => f.properties.terraform_address === address);

  it("credits the block rule, the resource type rule and the reference rule to a resource", () => {
    expect(byAddress("aws_lambda_function.api")?.producedByRules).toEqual([
      "terraform-resource-types/aws-lambda-function",
      "terraform-syntax/resource-attribute-reference",
      "terraform-syntax/resource-block",
    ]);
  });

  it("credits the satellite rules to the resource that absorbs a configuration resource", () => {
    expect(byAddress("aws_s3_bucket.logs")?.producedByRules).toEqual([
      "terraform-resource-types/aws-s3-bucket-exact",
      "terraform-syntax/resource-block",
      "terraform-syntax/s3-bucket-satellite-child",
      "terraform-syntax/s3-bucket-satellite-parent-line",
    ]);
    expect(byAddress("aws_s3_bucket_versioning.logs")).toBeUndefined();
  });

  it("credits the block rule and the name rule to a module and a provider", () => {
    expect(byAddress("module.network")?.producedByRules).toEqual(["terraform-syntax/module-block"]);
    expect(byAddress("provider.aws")?.producedByRules).toEqual([
      "terraform-syntax/provider-block",
      "terraform-resource-types/provider-amazon-web-services",
    ].sort());
  });

  it("credits no resource type rule to a type that only the fallback hint describes", () => {
    const unknown = byAddress("example_unknown_thing.x");
    expect(unknown?.properties.componentSubType).toBe("application");
    expect(unknown?.producedByRules).toEqual(["terraform-syntax/resource-block"]);
  });

  it("names only rules that the engine has", () => {
    for (const finding of findings) for (const id of finding.producedByRules ?? []) expect(getRuleEngine().rule(id)).toBeDefined();
  });
});
