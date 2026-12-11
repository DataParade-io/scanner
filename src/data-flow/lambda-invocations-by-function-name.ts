import path from "path";

import type { DetectedComponent } from "../core/types/component";
import type { DetectedDataFlow } from "../core/types/data-flow";
import type { FileInfo, SourceLocation } from "../core/types/file";
import type { ServiceSection } from "../core/sectioning/discover-service-sections";
import { CLOUDFORMATION_INFRASTRUCTURE_AS_CODE, LAMBDA_FUNCTION_TERRAFORM_TYPE } from "../analyzers/cloudformation/detector";
import { getRuleEngine } from "../rules";
import { ruleIdField } from "../rules/provenance";
import { traceRules } from "../rules/trace";
import { findApplicationHubForFlows } from "./application-hub";
import { sectionIdForFilePath } from "./cross-section-route-calls";
import { signalsOf } from "./rule-signals";

/**
 * Lambda invocations by function name (DATAP-967).
 *
 * A SAM template hands a function the name of another function through an environment
 * variable (`AUTH_HELPER_FUNCTION_NAME: !Ref AuthHelperFunction`). Code next to that
 * template which reads the variable, where that code calls the AWS SDK's Lambda invoke,
 * is calling that function. The function whose code folder holds the reading file, or
 * else the hub of its section, gets an edge to the invoked function's node.
 * The template names the target and the code names the variable; neither alone draws it.
 */

export const LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON = "lambda-invoke-by-function-name";

const SOURCE_LANGUAGES_THAT_INVOKE_LAMBDA = new Set(["typescript", "javascript", "python"]);
// What counts as a test path, a Lambda invoke call and an environment read is in
// patterns/cloudformation-signals.rules.yaml.
const ENVIRONMENT_READ_SIGNAL = "environment_variable_read";

interface FunctionNameVariable {
  variableName: string;
  templateDirectory: string;
  invokedFunction: DetectedComponent;
}

interface EnvironmentRead {
  variableName: string;
  index: number;
  ruleId: string;
}

/** Every environment variable that the text reads, in the order of the text. */
function environmentReadsIn(content: string): EnvironmentRead[] {
  const pack = getRuleEngine().pack("cloudformation-signals", "span_signal");
  return pack
    .matchAll(content, { filter: (rule) => rule.outcome.signal === ENVIRONMENT_READ_SIGNAL })
    .flatMap((hit) => (hit.outcome.value === undefined ? [] : [{ variableName: hit.outcome.value, index: hit.index, ruleId: hit.rule.id }]))
    .sort((a, b) => a.index - b.index);
}

function isCloudFormationLambdaFunction(component: DetectedComponent): boolean {
  return (
    component.properties?.infrastructure_as_code === CLOUDFORMATION_INFRASTRUCTURE_AS_CODE &&
    component.properties?.resource_type === LAMBDA_FUNCTION_TERRAFORM_TYPE
  );
}

function functionNameVariablesDeclaredInTemplates(components: readonly DetectedComponent[]): FunctionNameVariable[] {
  const lambdaFunctionByTerraformAddress = new Map<string, DetectedComponent>();
  for (const component of components) {
    const address = component.properties?.terraform_address;
    if (isCloudFormationLambdaFunction(component) && typeof address === "string") lambdaFunctionByTerraformAddress.set(address, component);
  }

  const variables: FunctionNameVariable[] = [];
  for (const component of components) {
    if (component.properties?.infrastructure_as_code !== CLOUDFORMATION_INFRASTRUCTURE_AS_CODE) continue;
    const templatePath = component.properties?.cloudformation_template_path;
    const resourcesByVariable = component.properties?.environment_variable_resources;
    if (typeof templatePath !== "string" || !resourcesByVariable || typeof resourcesByVariable !== "object") continue;
    const templateDirectory = path.posix.dirname(templatePath.replace(/\\/g, "/"));
    for (const [variableName, addresses] of Object.entries(resourcesByVariable as Record<string, unknown>)) {
      if (!Array.isArray(addresses)) continue;
      for (const address of addresses) {
        const invokedFunction = typeof address === "string" ? lambdaFunctionByTerraformAddress.get(address) : undefined;
        if (invokedFunction && invokedFunction.id !== component.id) variables.push({ variableName, templateDirectory, invokedFunction });
      }
    }
  }
  return variables;
}

function isInsideDirectory(filePath: string, directory: string): boolean {
  return directory === "." || directory === "" || filePath.startsWith(`${directory}/`);
}

function lambdaFunctionWhoseCodeContainsFile(filePath: string, components: readonly DetectedComponent[]): DetectedComponent | undefined {
  let deepestFunction: DetectedComponent | undefined;
  let deepestCodeFolderLength = -1;
  for (const component of components) {
    const codeFolder = component.properties?.code_folder;
    if (!isCloudFormationLambdaFunction(component) || typeof codeFolder !== "string" || !codeFolder) continue;
    if (!filePath.startsWith(`${codeFolder}/`) || codeFolder.length <= deepestCodeFolderLength) continue;
    deepestFunction = component;
    deepestCodeFolderLength = codeFolder.length;
  }
  return deepestFunction;
}

function componentRunningFile(filePath: string, components: readonly DetectedComponent[], sections: readonly ServiceSection[]): DetectedComponent | undefined {
  const lambdaFunction = lambdaFunctionWhoseCodeContainsFile(filePath, components);
  if (lambdaFunction) return lambdaFunction;
  const sectionId = sectionIdForFilePath(filePath, sections);
  return sectionId ? findApplicationHubForFlows(components as DetectedComponent[], sectionId) : undefined;
}

function lineNumberAtOffset(content: string, offset: number): number {
  return content.slice(0, offset).split("\n").length;
}

export function detectLambdaInvocationsByFunctionName(
  files: readonly FileInfo[],
  components: DetectedComponent[],
  sections: readonly ServiceSection[],
): DetectedDataFlow[] {
  const variables = functionNameVariablesDeclaredInTemplates(components);
  if (variables.length === 0) return [];

  const sourceFiles = files.filter(
    (file) => file.content && SOURCE_LANGUAGES_THAT_INVOKE_LAMBDA.has(file.language) && !signalsOf("cloudformation-signals").has(file.path, "test_or_fixture_path"),
  );
  const { value: pathsOfFilesCallingLambdaInvoke, ruleIds: lambdaInvokeRuleIds } = traceRules(() =>
    sourceFiles
      .filter((file) => signalsOf("cloudformation-signals").has(file.content ?? "", "lambda_invoke_call"))
      .map((file) => file.path.replace(/\\/g, "/")),
  );
  const lambdaInvokeIsCalledUnder = (directory: string) =>
    pathsOfFilesCallingLambdaInvoke.some((filePath) => isInsideDirectory(filePath, directory));

  const callSitesByCallerAndFunction = new Map<string, { caller: DetectedComponent; invokedFunction: DetectedComponent; variableNames: Set<string>; locations: SourceLocation[]; ruleIds: Set<string> }>();
  const environmentReadsByPath = new Map<string, EnvironmentRead[]>();
  for (const variable of variables) {
    if (!lambdaInvokeIsCalledUnder(variable.templateDirectory)) continue;
    for (const file of sourceFiles) {
      const filePath = file.path.replace(/\\/g, "/");
      if (!isInsideDirectory(filePath, variable.templateDirectory)) continue;
      const content = file.content ?? "";
      const lines = content.split(/\r?\n/);
      let reads = environmentReadsByPath.get(filePath);
      if (!reads) {
        reads = environmentReadsIn(content);
        environmentReadsByPath.set(filePath, reads);
      }
      for (const read of reads) {
        if (read.variableName !== variable.variableName) continue;
        const caller = componentRunningFile(filePath, components, sections);
        if (!caller || caller.id === variable.invokedFunction.id) continue;
        const key = `${caller.id}\u0000${variable.invokedFunction.id}`;
        const callSites = callSitesByCallerAndFunction.get(key) ?? { caller, invokedFunction: variable.invokedFunction, variableNames: new Set<string>(), locations: [], ruleIds: new Set<string>(lambdaInvokeRuleIds) };
        const line = lineNumberAtOffset(content, read.index);
        callSites.ruleIds.add(read.ruleId);
        callSites.variableNames.add(variable.variableName);
        callSites.locations.push({ filePath, startLine: line, endLine: line, code: lines[line - 1] });
        callSitesByCallerAndFunction.set(key, callSites);
      }
    }
  }

  return [...callSitesByCallerAndFunction.values()].map((callSites) => {
    const functionLogicalId = String(callSites.invokedFunction.properties?.cloudformation_logical_id ?? callSites.invokedFunction.name);
    return {
      id: `flow_lambda_invoke_${callSites.caller.id}_${callSites.invokedFunction.id}`,
      sourceComponentId: callSites.caller.id,
      targetComponentId: callSites.invokedFunction.id,
      type: "rpc",
      confidence: 0.85,
      sourceLocation: callSites.locations[0],
      sourceLocations: callSites.locations,
      description: `Invokes Lambda function ${functionLogicalId} by the name in ${[...callSites.variableNames].sort().join(", ")}`,
      relationship: "invokes",
      protocol: "vendor_sdk",
      transport: "https",
      client: "aws-sdk",
      targetScope: "cross_section_internal",
      targetScopeConfidence: "high",
      targetScopeReason: LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON,
      ...ruleIdField([...callSites.ruleIds]),
    } satisfies DetectedDataFlow;
  });
}

const PLACEHOLDER_HUB_LINK_ENRICHMENT_NOTE = "unlinked_asset_hub_link";

export function withLambdaInvocationsReplacingPlaceholderHubLinks(
  flows: readonly DetectedDataFlow[],
  lambdaInvocations: readonly DetectedDataFlow[],
): DetectedDataFlow[] {
  const invokedPairs = new Set(lambdaInvocations.map((invocation) => `${invocation.sourceComponentId}\u0000${invocation.targetComponentId}`));
  const flowsWithoutReplacedPlaceholders = flows.filter(
    (flow) =>
      flow.enrichmentNotes !== PLACEHOLDER_HUB_LINK_ENRICHMENT_NOTE ||
      !invokedPairs.has(`${flow.sourceComponentId}\u0000${flow.targetComponentId}`),
  );
  return [...flowsWithoutReplacedPlaceholders, ...lambdaInvocations];
}
