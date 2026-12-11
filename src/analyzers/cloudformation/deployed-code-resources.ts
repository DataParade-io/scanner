import type { DetectedComponent } from "../../core/types/component";
import { CLOUDFORMATION_INFRASTRUCTURE_AS_CODE, LAMBDA_FUNCTION_TERRAFORM_TYPE } from "./detector";

/**
 * In a monorepo the application sections already describe the code, so per-resource
 * infrastructure nodes are reduced away. A template's compute that runs code from this
 * repository is the exception: a SAM function with its own code folder, or the EC2 host
 * a section deploys to, is a runtime the code sections alone do not show. So is a function
 * another function is handed by name to invoke, even when its code ships as an image.
 */

const TERRAFORM_TYPES_OF_HOSTS_THAT_RUN_REPOSITORY_CODE = new Set(["aws_instance"]);

export function isCloudFormationResourceThatRunsRepositoryCode(component: DetectedComponent): boolean {
  const properties = component.properties ?? {};
  if (properties.infrastructure_as_code !== CLOUDFORMATION_INFRASTRUCTURE_AS_CODE) return false;
  if (properties.resource_type === LAMBDA_FUNCTION_TERRAFORM_TYPE) {
    return typeof properties.code_folder === "string" || properties.invoked_by_name_from_environment === true;
  }
  return typeof properties.resource_type === "string" && TERRAFORM_TYPES_OF_HOSTS_THAT_RUN_REPOSITORY_CODE.has(properties.resource_type);
}
