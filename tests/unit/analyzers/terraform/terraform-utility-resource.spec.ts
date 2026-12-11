import {
  isTerraformIdentityInfrastructureResourceType,
  isTerraformOmittedFromServiceGraphResourceType,
  isTerraformUtilityResourceType,
} from "../../../../src/analyzers/terraform/terraform-utility-resource";

describe("terraform-utility-resource", () => {
  it("treats random_* as utility", () => {
    expect(isTerraformUtilityResourceType("random_string.x")).toBe(true);
    expect(isTerraformUtilityResourceType("aws_s3_bucket.x")).toBe(false);
  });

  it("treats aws_iam_* as identity (not service nodes)", () => {
    expect(isTerraformIdentityInfrastructureResourceType("aws_iam_role")).toBe(
      true,
    );
    expect(
      isTerraformIdentityInfrastructureResourceType("aws_iam_role_policy"),
    ).toBe(true);
    expect(isTerraformIdentityInfrastructureResourceType("aws_lambda_function")).toBe(
      false,
    );
  });

  it("omits utilities and IAM from service graph", () => {
    expect(isTerraformOmittedFromServiceGraphResourceType("random_id.x")).toBe(
      true,
    );
    expect(isTerraformOmittedFromServiceGraphResourceType("aws_iam_role.x")).toBe(
      true,
    );
    expect(
      isTerraformOmittedFromServiceGraphResourceType("aws_ecs_service.x"),
    ).toBe(false);
  });
});

describe("terraform-utility-resource prefixes (patterns/terraform.patterns.yaml)", () => {
  it("needs the underscore after the provider name", () => {
    expect(isTerraformUtilityResourceType("randomized_thing")).toBe(false);
    expect(isTerraformUtilityResourceType("timeout_policy")).toBe(false);
    expect(isTerraformUtilityResourceType("tls_private_key")).toBe(true);
    expect(isTerraformUtilityResourceType("null_resource")).toBe(true);
    expect(isTerraformUtilityResourceType("terraform_data")).toBe(true);
  });

  it("compares utility prefixes as written and identity prefixes in lower case", () => {
    expect(isTerraformUtilityResourceType("Random_id")).toBe(false);
    expect(isTerraformIdentityInfrastructureResourceType("AWS_IAM_role")).toBe(true);
    expect(isTerraformIdentityInfrastructureResourceType("aws_iam")).toBe(false);
  });
});
