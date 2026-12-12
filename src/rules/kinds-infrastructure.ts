/**
 * Pack kinds for infrastructure as code and the third-party service tables (DATAP-1007). Kept
 * apart from kinds.ts so the kind lists of different steps do not collide. kinds.ts spreads
 * `infrastructureKinds` into `ruleKinds`.
 */
import { z } from "zod";

import { PATTERN_IDS, type PatternId } from "../core/types/detection";

const patternId = z.enum(PATTERN_IDS as unknown as [PatternId, ...PatternId[]]);

/**
 * How the Terraform parser reads a file (patterns/terraform-syntax.rules.yaml). `role` says what
 * the regex finds. A `reference` template is written as `$1`; the parser fills it in.
 */
const terraformSyntax = {
  settings: z.strictObject({}),
  outcome: z.discriminatedUnion("role", [
    /** A line that may open a block; the block regexes are tried on it. */
    z.strictObject({ role: z.literal("block_probe") }),
    z.strictObject({
      role: z.literal("block"),
      block_kind: z.enum(["resource", "data", "module", "provider"]),
      resource_type_group: z.number().int().positive().optional(),
      block_name_group: z.number().int().positive(),
    }),
    z.strictObject({
      role: z.literal("reference"),
      template: z.string().min(1),
      skip_when_first_token_reserved: z.boolean().default(false),
    }),
    z.strictObject({ role: z.literal("reserved_reference_first_token") }),
    /** A resource type whose block folds into the resource its parent line names. */
    z.strictObject({ role: z.literal("satellite_child_type"), satellite: z.string().min(1) }),
    z.strictObject({
      role: z.literal("satellite_parent_line"),
      satellite: z.string().min(1),
      capture_group: z.number().int().positive(),
    }),
  ]),
};

/** What a Terraform resource type or provider name means (patterns/terraform-resource-types.rules.yaml). */
const terraformResourceType = {
  settings: z.strictObject({
    /** What a resource type means when no rule matches it. */
    fallback_hint: z.strictObject({ component_subtype: z.string().min(1), cloud_provider: z.string().min(1) }),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({
      role: z.literal("component_hint"),
      component_subtype: z.string().min(1),
      cloud_provider: z.string().min(1),
    }),
    z.strictObject({ role: z.literal("provider_service_name"), service_name: z.string().min(1) }),
    /** A helper provider (random, time, null, tls, terraform). Compared as written. */
    z.strictObject({ role: z.literal("omitted_utility") }),
    /** IAM and identity resources. The rule has flag i. */
    z.strictObject({ role: z.literal("omitted_identity") }),
  ]),
};

/** A CloudFormation or SAM resource type and the Terraform type it is read as (patterns/cloudformation-resource-types.rules.yaml). */
const cloudformationResourceType = {
  settings: z.strictObject({}),
  outcome: z.strictObject({ terraform_type: z.string().min(1) }),
};

const serviceName = z.string().min(1);

/**
 * A third-party service named by an import or by a URL host (patterns/third-party-services.rules.yaml).
 * An `import` rule matches the module or imported name of an import (`match.any` holds each package
 * fragment as a literal). A `url_host` rule matches a literal host fragment anywhere in a URL; `domains`
 * lists the same hosts as whole domains, for the callers that compare a host (a host equals a domain
 * or ends in `.domain`). A test keeps the two lists equal.
 */
const thirdPartyService = {
  settings: z.strictObject({
    /**
     * The confidence of an import finding that is weaker evidence: the import is in a test file, or the
     * package is a dev dependency in its manifest. The finding is kept, with this confidence.
     */
    lowered_confidence: z.strictObject({
      test_file: z.number().gt(0).lte(1),
      dev_dependency: z.number().gt(0).lte(1),
    }),
  }),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({
      role: z.literal("import"),
      service: serviceName,
      pattern_id: patternId,
      confidence: z.number().gt(0).lte(1),
    }),
    z.strictObject({
      role: z.literal("url_host"),
      service: serviceName,
      pattern_id: patternId,
      confidence: z.number().gt(0).lte(1),
      domains: z.array(z.string().min(1)).min(1),
    }),
  ]),
};

/**
 * Which service a URL, a model id or a Google API name means (patterns/third-party-routes.rules.yaml).
 * - `route_host`: a host that serves several products. `fallback_service` names the product when no
 *   path or hint rule of the host matches.
 * - `route_path` and `route_hint`: the URL path (no query) and the calling code's names. The rules of
 *   one `route` must all match, so a route with both tests is two rules.
 * - `path_route_path` and `path_route_hint`: the same for a URL whose host is only known at run time.
 *   Both tests are required.
 * - `llm_model_prefix`: the `provider/` part of a gateway model id (the text is lower case).
 * - `google_api`: the API name of `googleapiclient.discovery.build` (the text is lower case).
 */
const thirdPartyRoute = {
  settings: z.strictObject({}),
  outcome: z.discriminatedUnion("role", [
    z.strictObject({ role: z.literal("route_host"), host: z.string().min(1), fallback_service: serviceName.optional() }),
    z.strictObject({
      role: z.enum(["route_path", "route_hint"]),
      host: z.string().min(1),
      route: z.string().min(1),
      service_name: serviceName,
      sub_type: z.string().min(1).optional(),
    }),
    z.strictObject({
      role: z.enum(["path_route_path", "path_route_hint"]),
      route: z.string().min(1),
      service_name: serviceName,
      sub_type: z.string().min(1).optional(),
    }),
    z.strictObject({ role: z.literal("llm_model_prefix"), service_name: serviceName }),
    z.strictObject({ role: z.literal("google_api"), service_name: serviceName }),
  ]),
};

/** A shared hosting suffix (`*.run.app`): a host on it is someone's own service, never a vendor (patterns/platform-hosts.rules.yaml). */
const platformHost = {
  settings: z.strictObject({}),
  outcome: z.strictObject({ platform: z.string().min(1), name: z.string().min(1) }),
};

export const infrastructureKinds = {
  terraform_syntax: terraformSyntax,
  terraform_resource_type: terraformResourceType,
  cloudformation_resource_type: cloudformationResourceType,
  third_party_service: thirdPartyService,
  third_party_route: thirdPartyRoute,
  platform_host: platformHost,
} as const;
