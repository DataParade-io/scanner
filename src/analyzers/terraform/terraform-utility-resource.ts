import { loadTerraformPatternConfig, type TerraformOmittedResourceTypes } from "./terraform-detection-config";

/** The rules `omitted_utility` and `omitted_identity` of patterns/terraform-resource-types.rules.yaml. They do not change in a run. */
let omitted: TerraformOmittedResourceTypes | undefined;

function omittedTypes(): TerraformOmittedResourceTypes {
  omitted ??= loadTerraformPatternConfig().omittedResourceTypes;
  return omitted;
}

/**
 * Terraform "utility" providers (names, sleeps, etc.) should not become
 * standalone infrastructure nodes in dataflow output.
 */
export function isTerraformUtilityResourceType(resourceType: string): boolean {
  const rt = resourceType.trim();
  if (!rt) return false;
  return omittedTypes().utility.test(rt);
}

/**
 * IAM / identity resources are properties of workloads (Lambda, ECS, etc.), not
 * separate services in the dataflow diagram. The rule has flag i, so the type is compared in lower case.
 */
export function isTerraformIdentityInfrastructureResourceType(
  resourceType: string,
): boolean {
  const rt = resourceType.trim();
  if (!rt) return false;
  return omittedTypes().identity.test(rt);
}

/** Omit from graph: utilities plus non-service identity resources. */
export function isTerraformOmittedFromServiceGraphResourceType(
  resourceType: string,
): boolean {
  return (
    isTerraformUtilityResourceType(resourceType) ||
    isTerraformIdentityInfrastructureResourceType(resourceType)
  );
}
