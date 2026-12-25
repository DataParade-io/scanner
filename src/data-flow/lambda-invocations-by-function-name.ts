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
import { normalizeProjectPath } from "./import-graph";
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
 *
 * Reading a name is not invoking (DATAP-1086): code can hand the name on to a third function.
 * Where the function's own policies list what it may invoke, a name outside the list draws no
 * edge. A function that may invoke another, is not given its name by the environment, and calls
 * Lambda invoke gets the edge instead: the name reached it some other way, such as in its event.
 */

export const LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON = "lambda-invoke-by-function-name";
export const LAMBDA_INVOCATION_BY_PERMISSION_REASON = "lambda-invoke-by-permission";

const SOURCE_LANGUAGES_THAT_INVOKE_LAMBDA = new Set(["typescript", "javascript", "python"]);
// What counts as a test path, a Lambda invoke call and an environment read is in
// patterns/cloudformation-signals.rules.yaml.
const ENVIRONMENT_READ_SIGNAL = "environment_variable_read";
const LAMBDA_INVOKE_SITE_SIGNAL = "lambda_invoke_site";

interface FunctionNameVariable {
  variableName: string;
  readerFunction: DetectedComponent;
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

/** The places where the text builds a Lambda invocation, in the order of the text. */
function lambdaInvokeSitesIn(content: string): { index: number; ruleId: string }[] {
  const pack = getRuleEngine().pack("cloudformation-signals", "span_signal");
  return pack
    .matchAll(content, { filter: (rule) => rule.outcome.signal === LAMBDA_INVOKE_SITE_SIGNAL })
    .map((hit) => ({ index: hit.index, ruleId: hit.rule.id }))
    .sort((a, b) => a.index - b.index);
}

/** The functions that this one may invoke, when its template lists them in full. */
function addressesOfInvocableFunctions(component: DetectedComponent): readonly unknown[] | undefined {
  const addresses = component.properties?.invocable_functions;
  return Array.isArray(addresses) ? addresses : undefined;
}

function isCloudFormationLambdaFunction(component: DetectedComponent): boolean {
  return (
    component.properties?.infrastructure_as_code === CLOUDFORMATION_INFRASTRUCTURE_AS_CODE &&
    component.properties?.resource_type === LAMBDA_FUNCTION_TERRAFORM_TYPE
  );
}

function cloudFormationLambdaFunctionsByAddress(components: readonly DetectedComponent[]): Map<string, DetectedComponent> {
  const functions = new Map<string, DetectedComponent>();
  for (const component of components) {
    const address = component.properties?.terraform_address;
    if (isCloudFormationLambdaFunction(component) && typeof address === "string") functions.set(address, component);
  }
  return functions;
}

function functionNameVariablesDeclaredInTemplates(components: readonly DetectedComponent[]): FunctionNameVariable[] {
  const lambdaFunctionByTerraformAddress = cloudFormationLambdaFunctionsByAddress(components);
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
        if (invokedFunction && invokedFunction.id !== component.id) variables.push({ variableName, readerFunction: component, templateDirectory, invokedFunction });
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
    const invocable = addressesOfInvocableFunctions(variable.readerFunction);
    if (invocable && !invocable.includes(variable.invokedFunction.properties?.terraform_address)) continue;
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
        // Two functions can be given the same variable, and both run this file.
        if (!callSites.locations.some((location) => location.filePath === filePath && location.startLine === line)) {
          callSites.locations.push({ filePath, startLine: line, endLine: line, code: lines[line - 1] });
        }
        callSitesByCallerAndFunction.set(key, callSites);
      }
    }
  }

  const invocationsByName = [...callSitesByCallerAndFunction.values()].map((callSites) => {
    const functionLogicalId = String(callSites.invokedFunction.properties?.cloudformation_logical_id ?? callSites.invokedFunction.name);
    return {
      ...lambdaInvocationFlow(callSites.caller, callSites.invokedFunction, callSites.locations),
      description: `Invokes Lambda function ${functionLogicalId} by the name in ${[...callSites.variableNames].sort().join(", ")}`,
      targetScopeReason: LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON,
      ...ruleIdField([...callSites.ruleIds]),
    } satisfies DetectedDataFlow;
  });
  return [...invocationsByName, ...detectLambdaInvocationsByPermission(sourceFiles, components, variables)];
}

/**
 * Invocations of a function whose name does not come from the environment of the caller. The
 * template lets the caller invoke it, and the caller's own code folder calls Lambda invoke.
 */
function detectLambdaInvocationsByPermission(
  sourceFiles: readonly FileInfo[],
  components: readonly DetectedComponent[],
  variables: readonly FunctionNameVariable[],
): DetectedDataFlow[] {
  const functionsByAddress = cloudFormationLambdaFunctionsByAddress(components);
  const flows: DetectedDataFlow[] = [];
  for (const caller of functionsByAddress.values()) {
    const invokedFunctions = (addressesOfInvocableFunctions(caller) ?? []).flatMap((address) => {
      const invoked = typeof address === "string" ? functionsByAddress.get(address) : undefined;
      if (!invoked || invoked.id === caller.id) return [];
      const nameComesFromEnvironment = variables.some((variable) => variable.readerFunction.id === caller.id && variable.invokedFunction.id === invoked.id);
      return nameComesFromEnvironment ? [] : [invoked];
    });
    if (invokedFunctions.length === 0) continue;

    const locations: SourceLocation[] = [];
    const ruleIds = new Set<string>();
    for (const file of sourceFiles) {
      const filePath = normalizeProjectPath(file.path);
      if (lambdaFunctionWhoseCodeContainsFile(filePath, components)?.id !== caller.id) continue;
      const content = file.content ?? "";
      for (const site of lambdaInvokeSitesIn(content)) {
        const line = lineNumberAtOffset(content, site.index);
        locations.push({ filePath, startLine: line, endLine: line, code: content.split("\n")[line - 1]?.trimEnd() });
        ruleIds.add(site.ruleId);
      }
    }
    if (locations.length === 0) continue;

    for (const invokedFunction of invokedFunctions) {
      const functionLogicalId = String(invokedFunction.properties?.cloudformation_logical_id ?? invokedFunction.name);
      flows.push({
        ...lambdaInvocationFlow(caller, invokedFunction, locations),
        description: `Invokes Lambda function ${functionLogicalId}, which the template lets it invoke`,
        targetScopeReason: LAMBDA_INVOCATION_BY_PERMISSION_REASON,
        ...ruleIdField([...ruleIds]),
      });
    }
  }
  return flows;
}

function lambdaInvocationFlow(caller: DetectedComponent, invokedFunction: DetectedComponent, locations: SourceLocation[]): DetectedDataFlow {
  return {
    id: `flow_lambda_invoke_${caller.id}_${invokedFunction.id}`,
    sourceComponentId: caller.id,
    targetComponentId: invokedFunction.id,
    type: "rpc",
    confidence: 0.85,
    sourceLocation: locations[0],
    sourceLocations: locations,
    relationship: "invokes",
    protocol: "vendor_sdk",
    transport: "https",
    client: "aws-sdk",
    targetScope: "cross_section_internal",
    targetScopeConfidence: "high",
  };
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
