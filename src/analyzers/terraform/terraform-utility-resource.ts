import { loadTerraformPatternConfig, type TerraformOmittedResourceTypes } from "./terraform-detection-config";

/** The prefix lists live in patterns/terraform.patterns.yaml (omitted_resource_types). They do not change in a run. */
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
  return omittedTypes().utilityPrefixes.some((prefix) => rt.startsWith(prefix));
}

/**
 * IAM / identity resources are properties of workloads (Lambda, ECS, etc.), not
 * separate services in the dataflow diagram.
 */
export function isTerraformIdentityInfrastructureResourceType(
  resourceType: string,
): boolean {
  const rt = resourceType.trim().toLowerCase();
  if (!rt) return false;
  return omittedTypes().identityPrefixes.some((prefix) => rt.startsWith(prefix));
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
