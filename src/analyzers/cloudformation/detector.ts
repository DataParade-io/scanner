import path from "path";
import { isMap, isScalar, LineCounter, parseDocument, type Pair, type Scalar, type YAMLMap } from "yaml";

import type { RawFinding } from "../../core/types/detection";
import type { FileInfo } from "../../core/types/file";
import { signalsOf } from "../../data-flow/rule-signals";
import { getRuleEngine } from "../../rules";
import { ruleIdField } from "../../rules/provenance";
import { traceRules } from "../../rules/trace";
import { loadTerraformPatternConfig, lookupTerraformResourceHints } from "../terraform/terraform-detection-config";
import { isTerraformOmittedFromServiceGraphResourceType } from "../terraform/terraform-utility-resource";
import { imageBuildOfServerlessFunction } from "./image-code-folder";
import { logicalIdsAFunctionMayInvoke } from "./invoke-permissions";

/**
 * CloudFormation and SAM templates as a source (DATAP-967).
 *
 * A template names the real cloud resources: Lambda functions, buckets, databases, the
 * Cognito pool. Each resource whose type is listed in cloudformation-resource-types.rules.yaml becomes
 * a `terraform_resource` finding under its Terraform-equivalent type, so it is classified,
 * reduced and linked exactly like Terraform. `!Ref`, `!GetAtt` and `!Sub` references to
 * other resources in the same template become its references, and a SAM function records
 * the folder its code lives in and which environment variables carry which resources.
 */

export const CLOUDFORMATION_INFRASTRUCTURE_AS_CODE = "cloudformation";
export const LAMBDA_FUNCTION_TERRAFORM_TYPE = "aws_lambda_function";

const CLOUDFORMATION_INTRINSIC_FUNCTION_TAGS = [
  "Ref",
  "GetAtt",
  "Sub",
  "Join",
  "If",
  "Select",
  "Split",
  "FindInMap",
  "ImportValue",
  "Equals",
  "Not",
  "And",
  "Or",
  "Condition",
  "Base64",
  "Cidr",
  "GetAZs",
  "Transform",
];

// Which files are templates is decided by patterns/cloudformation-signals.rules.yaml.
const cloudFormationSignals = () => signalsOf("cloudformation-signals");

/** The Terraform type a CloudFormation or SAM type is read as, and the rule that says so. */
export interface CloudFormationTypeReading {
  terraformType: string;
  ruleId: string;
}

let readingByCloudFormationType: Map<string, CloudFormationTypeReading | null> | undefined;

/** Reads the rules of patterns/cloudformation-resource-types.rules.yaml; each rule is a word list of CloudFormation types. */
export function readCloudFormationType(cloudFormationType: string): CloudFormationTypeReading | undefined {
  readingByCloudFormationType ??= new Map();
  const known = readingByCloudFormationType.get(cloudFormationType);
  if (known !== undefined) return known ?? undefined;
  const rule = getRuleEngine()
    .pack("cloudformation-resource-types", "cloudformation_resource_type")
    .rules.find((candidate) => candidate.regexes.some((regex) => regex.test(cloudFormationType)));
  const reading = rule ? { terraformType: rule.outcome.terraform_type, ruleId: rule.id } : null;
  readingByCloudFormationType.set(cloudFormationType, reading);
  return reading ?? undefined;
}

export function looksLikeCloudFormationTemplate(file: FileInfo): boolean {
  if (file.language !== "yaml" && file.language !== "json") return false;
  const content = file.content ?? "";
  const signals = cloudFormationSignals();
  return signals.has(content, "template_marker") && signals.has(content, "resource_type_marker");
}

function intrinsicFunctionCustomTags() {
  return CLOUDFORMATION_INTRINSIC_FUNCTION_TAGS.flatMap((functionName) => {
    const intrinsicKey = functionName === "Ref" || functionName === "Condition" ? functionName : `Fn::${functionName}`;
    const wrap = (value: unknown) => ({ [intrinsicKey]: value });
    return [
      { tag: `!${functionName}`, resolve: (value: string) => wrap(value) },
      { tag: `!${functionName}`, collection: "seq" as const, resolve: (value: { toJSON(): unknown }) => wrap(value.toJSON()) },
      { tag: `!${functionName}`, collection: "map" as const, resolve: (value: { toJSON(): unknown }) => wrap(value.toJSON()) },
    ];
  });
}

function logicalIdsReferencedBy(value: unknown, knownLogicalIds: ReadonlySet<string>, referenced = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) logicalIdsReferencedBy(item, knownLogicalIds, referenced);
    return referenced;
  }
  if (!value || typeof value !== "object") return referenced;
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (key === "Ref" && typeof inner === "string" && knownLogicalIds.has(inner)) referenced.add(inner);
    if (key === "Fn::GetAtt") {
      const target = Array.isArray(inner) ? inner[0] : typeof inner === "string" ? inner.split(".")[0] : undefined;
      if (typeof target === "string" && knownLogicalIds.has(target)) referenced.add(target);
    }
    if (key === "Fn::Sub") {
      const template = Array.isArray(inner) ? inner[0] : inner;
      if (typeof template === "string") {
        for (const placeholder of template.matchAll(/\$\{([A-Za-z0-9]+)(?:\.[A-Za-z0-9.]+)?\}/g)) {
          if (knownLogicalIds.has(placeholder[1])) referenced.add(placeholder[1]);
        }
      }
    }
    logicalIdsReferencedBy(inner, knownLogicalIds, referenced);
  }
  return referenced;
}

function resourcesMapOf(document: ReturnType<typeof parseDocument>): YAMLMap | undefined {
  const root = document.contents;
  if (!isMap(root)) return undefined;
  const resources = root.get("Resources", true);
  return isMap(resources) ? resources : undefined;
}

function lineRangeOfPair(pair: Pair, lineCounter: LineCounter): { startLine: number; endLine: number } {
  const keyRange = (pair.key as Scalar | undefined)?.range;
  const valueRange = (pair.value as { range?: [number, number, number] } | undefined)?.range;
  const startOffset = keyRange?.[0] ?? 0;
  const endOffset = Math.max(startOffset, (valueRange?.[1] ?? startOffset) - 1);
  return { startLine: lineCounter.linePos(startOffset).line, endLine: lineCounter.linePos(endOffset).line };
}

function codeFolderOfServerlessFunction(templateFilePath: string, functionProperties: Record<string, unknown>, globalFunctionProperties: Record<string, unknown>): string | undefined {
  const codeUri = functionProperties.CodeUri ?? globalFunctionProperties.CodeUri;
  if (typeof codeUri !== "string" || /^s3:\/\//i.test(codeUri)) return undefined;
  const templateDirectory = path.posix.dirname(templateFilePath.replace(/\\/g, "/"));
  const codeFolder = path.posix.normalize(path.posix.join(templateDirectory, codeUri)).replace(/\/$/, "");
  return codeFolder === "." ? "" : codeFolder;
}

function environmentVariableResourceReferences(
  functionProperties: Record<string, unknown>,
  globalFunctionProperties: Record<string, unknown>,
  knownLogicalIds: ReadonlySet<string>,
  terraformAddressOfLogicalId: (logicalId: string) => string | undefined,
): Record<string, string[]> {
  const variablesOf = (properties: Record<string, unknown>) =>
    ((properties.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {}) as Record<string, unknown>;
  const variables = { ...variablesOf(globalFunctionProperties), ...variablesOf(functionProperties) };
  const references: Record<string, string[]> = {};
  for (const [variableName, value] of Object.entries(variables)) {
    const addresses = [...logicalIdsReferencedBy(value, knownLogicalIds)]
      .map(terraformAddressOfLogicalId)
      .filter((address): address is string => address !== undefined)
      .sort();
    if (addresses.length > 0) references[variableName] = addresses;
  }
  return references;
}

function isFunctionReferencingAnotherFunction(referrerTerraformType: string, referencedTerraformType: string | undefined): boolean {
  return referrerTerraformType === LAMBDA_FUNCTION_TERRAFORM_TYPE && referencedTerraformType === LAMBDA_FUNCTION_TERRAFORM_TYPE;
}

/** SAM makes the role `<LogicalId>Role`. A policy elsewhere in the template that names that role can add permissions. */
function isRoleOfFunctionExtendedElsewhere(logicalId: string, resourceDefinitions: Record<string, unknown>): boolean {
  const roleLogicalId = new Set([`${logicalId}Role`]);
  return Object.values(resourceDefinitions).some((definition) => logicalIdsReferencedBy(definition, roleLogicalId).size > 0);
}

export function detectCloudFormationResources(file: FileInfo): RawFinding[] {
  const { value: isTemplate, ruleIds: templateRuleIds } = traceRules(() => looksLikeCloudFormationTemplate(file));
  if (!isTemplate) return [];
  const lineCounter = new LineCounter();
  const document = parseDocument(file.content ?? "", { customTags: intrinsicFunctionCustomTags(), lineCounter, prettyErrors: false });
  if (document.errors.length > 0) return [];
  const resources = resourcesMapOf(document);
  if (!resources) return [];

  const template = (document.toJS({ maxAliasCount: -1 }) ?? {}) as {
    Resources?: Record<string, { Type?: unknown; Properties?: Record<string, unknown>; Metadata?: Record<string, unknown> }>;
    Globals?: { Function?: Record<string, unknown> };
  };
  const resourceDefinitions = template.Resources ?? {};
  const globalFunctionProperties = template.Globals?.Function ?? {};
  const knownLogicalIds = new Set(Object.keys(resourceDefinitions));
  const terraformConfig = loadTerraformPatternConfig();

  const terraformTypeOfLogicalId = (logicalId: string): string | undefined => {
    const cloudFormationType = resourceDefinitions[logicalId]?.Type;
    if (typeof cloudFormationType !== "string") return undefined;
    const terraformType = readCloudFormationType(cloudFormationType)?.terraformType;
    return terraformType && !isTerraformOmittedFromServiceGraphResourceType(terraformType) ? terraformType : undefined;
  };
  const terraformAddressOfLogicalId = (logicalId: string): string | undefined => {
    const terraformType = terraformTypeOfLogicalId(logicalId);
    return terraformType ? `${terraformType}.${logicalId}` : undefined;
  };

  const logicalIdsOfFunctionsInvokedByNameFromEnvironment = new Set<string>();
  for (const [logicalId, definition] of Object.entries(resourceDefinitions)) {
    if (terraformTypeOfLogicalId(logicalId) !== LAMBDA_FUNCTION_TERRAFORM_TYPE) continue;
    const environmentVariables = (definition.Properties?.Environment as { Variables?: unknown } | undefined)?.Variables;
    for (const referencedLogicalId of logicalIdsReferencedBy(environmentVariables, knownLogicalIds)) {
      if (terraformTypeOfLogicalId(referencedLogicalId) === LAMBDA_FUNCTION_TERRAFORM_TYPE) logicalIdsOfFunctionsInvokedByNameFromEnvironment.add(referencedLogicalId);
    }
  }

  const lines = (file.content ?? "").split(/\r?\n/);
  const findings: RawFinding[] = [];
  for (const pair of resources.items) {
    if (!isScalar(pair.key)) continue;
    const logicalId = String(pair.key.value);
    const definition = resourceDefinitions[logicalId];
    const cloudFormationType = definition?.Type;
    const terraformType = terraformTypeOfLogicalId(logicalId);
    const terraformAddress = terraformAddressOfLogicalId(logicalId);
    if (typeof cloudFormationType !== "string" || !terraformType || !terraformAddress) continue;

    const properties = definition?.Properties ?? {};
    const isServerlessFunction = cloudFormationType === "AWS::Serverless::Function";
    const references = [...logicalIdsReferencedBy(properties, knownLogicalIds)]
      .filter((referencedLogicalId) => referencedLogicalId !== logicalId)
      .filter((referencedLogicalId) => !isFunctionReferencingAnotherFunction(terraformType, terraformTypeOfLogicalId(referencedLogicalId)))
      .map(terraformAddressOfLogicalId)
      .filter((address): address is string => address !== undefined)
      .sort();
    const { startLine, endLine } = lineRangeOfPair(pair as Pair, lineCounter);
    const hints = lookupTerraformResourceHints(terraformType, terraformConfig);
    const codeFolder = isServerlessFunction ? codeFolderOfServerlessFunction(file.path, properties, globalFunctionProperties) : undefined;
    const environmentReferences = isServerlessFunction
      ? environmentVariableResourceReferences(properties, globalFunctionProperties, knownLogicalIds, terraformAddressOfLogicalId)
      : {};
    const imageBuild = isServerlessFunction && codeFolder === undefined ? imageBuildOfServerlessFunction(file.path, properties, definition?.Metadata) : undefined;
    const invocableFunctions = isServerlessFunction && !isRoleOfFunctionExtendedElsewhere(logicalId, resourceDefinitions)
      ? logicalIdsAFunctionMayInvoke(properties, (value) => logicalIdsReferencedBy(value, knownLogicalIds))
          ?.map(terraformAddressOfLogicalId)
          .filter((address): address is string => address !== undefined)
      : undefined;

    findings.push({
      pattern: "terraform_resource",
      name: terraformAddress,
      ...ruleIdField(templateRuleIds, readCloudFormationType(cloudFormationType)?.ruleId, hints.ruleId),
      confidence: 0.9,
      location: { filePath: file.path, startLine, endLine, code: lines[startLine - 1] },
      properties: {
        terraform_address: terraformAddress,
        terraform_block_kind: "resource",
        resource_type: terraformType,
        block_name: logicalId,
        componentSubType: hints.componentSubType,
        cloud_provider: hints.cloud_provider,
        terraform_references: references,
        infrastructure_as_code: CLOUDFORMATION_INFRASTRUCTURE_AS_CODE,
        cloudformation_type: cloudFormationType,
        cloudformation_logical_id: logicalId,
        cloudformation_template_path: file.path,
        ...(codeFolder !== undefined ? { code_folder: codeFolder } : {}),
        ...(logicalIdsOfFunctionsInvokedByNameFromEnvironment.has(logicalId) ? { invoked_by_name_from_environment: true } : {}),
        ...(Object.keys(environmentReferences).length > 0 ? { environment_variable_resources: environmentReferences } : {}),
        ...(imageBuild ? { image_build: imageBuild } : {}),
        ...(invocableFunctions ? { invocable_functions: invocableFunctions } : {}),
      },
    });
  }
  return findings;
}
