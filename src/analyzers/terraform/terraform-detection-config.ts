import { getRuleEngine } from "../../rules";

export interface TerraformResourceHints {
  componentSubType: string;
  cloud_provider: string;
  /** The rule that gave the hints. Absent for the fallback, which no rule matched. */
  ruleId?: string;
}

export interface TerraformBlockPatternCompiled {
  kind: "resource" | "data" | "module" | "provider";
  regex: RegExp;
  resourceTypeGroup?: number;
  blockNameGroup: number;
  ruleId: string;
}

export interface TerraformSyntaxCompiled {
  blockLineProbe: RegExp;
  blockPatterns: TerraformBlockPatternCompiled[];
}

export interface TerraformReferencePatternCompiled {
  id: string;
  ruleId: string;
  regex: RegExp;
  template: string;
  skipWhenFirstTokenReserved: boolean;
}

export interface TerraformSatelliteRuleCompiled {
  id: string;
  childRuleId: string;
  parentRuleId: string;
  childResourceTypeRegex: RegExp;
  parentLineRegex: RegExp;
  parentCaptureGroup: number;
}

export interface TerraformResourceTypeHintCompiled {
  id: string;
  ruleId: string;
  regex: RegExp;
  componentSubType: string;
  cloud_provider: string;
}

export interface TerraformProviderServiceNameCompiled {
  ruleId: string;
  regex: RegExp;
  serviceName: string;
}

export interface TerraformOmittedResourceTypes {
  /** Helper providers such as random_ and time_. Compared as written. */
  utility: RegExp;
  /** IAM and identity resources, which are properties of a workload. Compared in lower case. */
  identity: RegExp;
}

export interface TerraformPatternConfig {
  syntax: TerraformSyntaxCompiled;
  /** Matches the first token of a reference that names a Terraform scope (`var`, `each`), not a resource. */
  reservedReferenceFirstToken: RegExp;
  referencePatterns: TerraformReferencePatternCompiled[];
  satelliteRules: TerraformSatelliteRuleCompiled[];
  resourceTypeHints: TerraformResourceTypeHintCompiled[];
  providerServiceNames: TerraformProviderServiceNameCompiled[];
  omittedResourceTypes: TerraformOmittedResourceTypes;
  fallbackHints: { componentSubType: string; cloud_provider: string };
}

let cachedConfig: TerraformPatternConfig | undefined;

export function clearTerraformPatternConfigCache(): void {
  cachedConfig = undefined;
}

/** The same regex with the global flag, for `matchAll`. */
function globalCopy(regex: RegExp): RegExp {
  return new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
}

/**
 * The Terraform patterns are three rule packs: `terraform-syntax` (blocks, references, satellites),
 * `terraform-resource-types` (what a resource type or provider name means) and the helper-provider
 * and IAM rules of the same pack. Rule order in a pack is the order that decides, as it was in the
 * YAML table.
 */
function buildConfig(): TerraformPatternConfig {
  const engine = getRuleEngine();
  const syntax = engine.pack("terraform-syntax", "terraform_syntax");
  const types = engine.pack("terraform-resource-types", "terraform_resource_type");

  const probe = syntax.rules.find((rule) => rule.outcome.role === "block_probe");
  if (!probe) throw new Error("terraform-syntax: the pack needs a block_probe rule");
  const blockPatterns: TerraformBlockPatternCompiled[] = [];
  for (const rule of syntax.rules) {
    const outcome = rule.outcome;
    if (outcome.role !== "block") continue;
    if ((outcome.block_kind === "resource" || outcome.block_kind === "data") && outcome.resource_type_group === undefined) {
      throw new Error(`terraform-syntax: rule ${rule.id} needs resource_type_group`);
    }
    blockPatterns.push({
      kind: outcome.block_kind,
      regex: rule.regexes[0]!,
      resourceTypeGroup: outcome.resource_type_group,
      blockNameGroup: outcome.block_name_group,
      ruleId: rule.id,
    });
  }
  if (blockPatterns.length === 0) throw new Error("terraform-syntax: the pack needs block rules");

  const referencePatterns: TerraformReferencePatternCompiled[] = [];
  for (const rule of syntax.rules) {
    const outcome = rule.outcome;
    if (outcome.role !== "reference") continue;
    referencePatterns.push({
      id: rule.id,
      ruleId: rule.id,
      regex: globalCopy(rule.regexes[0]!),
      template: outcome.template,
      skipWhenFirstTokenReserved: outcome.skip_when_first_token_reserved,
    });
  }
  if (referencePatterns.length === 0) throw new Error("terraform-syntax: the pack needs reference rules");

  const reserved = syntax.rules.find((rule) => rule.outcome.role === "reserved_reference_first_token");
  if (!reserved) throw new Error("terraform-syntax: the pack needs a reserved_reference_first_token rule");

  const satelliteRules: TerraformSatelliteRuleCompiled[] = [];
  for (const child of syntax.rules) {
    if (child.outcome.role !== "satellite_child_type") continue;
    const satellite = child.outcome.satellite;
    const parent = syntax.rules.find((r) => r.outcome.role === "satellite_parent_line" && r.outcome.satellite === satellite);
    if (!parent || parent.outcome.role !== "satellite_parent_line") {
      throw new Error(`terraform-syntax: satellite "${satellite}" has no satellite_parent_line rule`);
    }
    satelliteRules.push({
      id: satellite,
      childRuleId: child.id,
      parentRuleId: parent.id,
      childResourceTypeRegex: child.regexes[0]!,
      parentLineRegex: parent.regexes[0]!,
      parentCaptureGroup: parent.outcome.capture_group,
    });
  }

  const resourceTypeHints: TerraformResourceTypeHintCompiled[] = [];
  const providerServiceNames: TerraformProviderServiceNameCompiled[] = [];
  let utility: RegExp | undefined;
  let identity: RegExp | undefined;
  for (const rule of types.rules) {
    const outcome = rule.outcome;
    if (outcome.role === "component_hint") {
      resourceTypeHints.push({
        id: rule.id,
        ruleId: rule.id,
        regex: rule.regexes[0]!,
        componentSubType: outcome.component_subtype,
        cloud_provider: outcome.cloud_provider,
      });
    } else if (outcome.role === "provider_service_name") {
      providerServiceNames.push({ ruleId: rule.id, regex: rule.regexes[0]!, serviceName: outcome.service_name });
    } else if (outcome.role === "omitted_utility") {
      utility = rule.regexes[0];
    } else if (outcome.role === "omitted_identity") {
      identity = rule.regexes[0];
    }
  }
  if (resourceTypeHints.length === 0) throw new Error("terraform-resource-types: the pack needs component_hint rules");
  if (!utility || !identity) throw new Error("terraform-resource-types: the pack needs omitted_utility and omitted_identity rules");

  const fallback = types.settings.fallback_hint;
  return {
    syntax: { blockLineProbe: probe.regexes[0]!, blockPatterns },
    reservedReferenceFirstToken: reserved.regexes[0]!,
    referencePatterns,
    satelliteRules,
    resourceTypeHints,
    providerServiceNames,
    omittedResourceTypes: { utility, identity },
    fallbackHints: { componentSubType: fallback.component_subtype, cloud_provider: fallback.cloud_provider },
  };
}

export function loadTerraformPatternConfig(): TerraformPatternConfig {
  if (process.env.NODE_ENV !== "test" && cachedConfig) {
    return cachedConfig;
  }
  const built = buildConfig();
  if (process.env.NODE_ENV !== "test") {
    cachedConfig = built;
  }
  return built;
}

export function lookupTerraformResourceHints(
  resourceType: string,
  config: TerraformPatternConfig,
): TerraformResourceHints {
  const rt = resourceType.trim();
  for (const h of config.resourceTypeHints) {
    if (h.regex.test(rt)) {
      return {
        componentSubType: h.componentSubType,
        cloud_provider: h.cloud_provider,
        ruleId: h.ruleId,
      };
    }
  }
  return {
    componentSubType: config.fallbackHints.componentSubType,
    cloud_provider: config.fallbackHints.cloud_provider,
  };
}

/** The display name of a provider and the rule that named it. Without a rule the name is generic and no rule is credited. */
export function lookupTerraformProviderService(
  providerName: string,
  config: TerraformPatternConfig,
): { serviceName: string; ruleId?: string } {
  const key = providerName.trim();
  for (const row of config.providerServiceNames) {
    if (row.regex.test(key)) {
      return { serviceName: row.serviceName, ruleId: row.ruleId };
    }
  }
  return { serviceName: `Terraform provider (${key})` };
}

export function lookupTerraformProviderServiceName(
  providerName: string,
  config: TerraformPatternConfig,
): string {
  return lookupTerraformProviderService(providerName, config).serviceName;
}
