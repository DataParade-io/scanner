/**
 * Shared third-party detection config loader.
 * Reads the third-party rule packs (known HTTP clients, services, routes and platform hosts).
 * Used by analyzers to detect external_api_call findings.
 */

import { type PatternId } from "../core/types/detection";
import { signalsOf } from "../data-flow/rule-signals";
import { getRuleEngine } from "../rules";

export interface ThirdPartyHttpClientConfig {
  clientId: string;
  patternId: PatternId;
  callRegexes: RegExp[];
  confidence: number;
  maximumDistinctHostsPerFile?: number;
}

export interface ThirdPartyServiceConfig {
  serviceName: string;
  patternId: PatternId;
  confidence: number;
  /** One regex per package fragment (a module specifier that contains it uses the service). Empty when the service has no import rule. */
  importPatterns: RegExp[];
  importRuleId?: string;
  /** One regex per `module.Name` form of an import (`atlassian.Confluence`). Empty when the service has no symbol rule. */
  symbolPatterns: RegExp[];
  symbolRuleId?: string;
  /** The hosts of the service as whole domains (`api.stripe.com`). */
  urlHostPatterns: string[];
  /** Regexes for a host fragment anywhere in a URL. Empty when the service has no host rule. */
  urlHostRegexes: RegExp[];
  urlHostRuleId?: string;
}

/**
 * One rule for a host shared by several products (DATAP-818). `path` is tested against the
 * URL path (no query); `hint` against the calling code's names (file path, class, function,
 * URL expression). The first rule whose tests all pass names the service. `ruleIds` are the
 * rules of the pack that stand for these tests.
 */
export interface ThirdPartyUrlRouteRule {
  path?: RegExp;
  hint?: RegExp;
  serviceName: string;
  /** Overrides the catalog subtype for this route (e.g. Instagram messaging vs publishing). */
  subType?: string;
  ruleIds: string[];
}

export interface ThirdPartyUrlRoute {
  host: string;
  rules: ThirdPartyUrlRouteRule[];
}

/** A service named by a lookup rule of the routes pack, and the rule. */
export interface ThirdPartyNamedService {
  serviceName: string;
  ruleId: string;
}

export interface ThirdPartyDetectionConfig {
  httpClients: ThirdPartyHttpClientConfig[];
  services: ThirdPartyServiceConfig[];
  urlRoutes: ThirdPartyUrlRoute[];
  /** Rules for URLs whose host is only known at runtime (`https://{shop}/api/mcp`): path and hint required. */
  urlPathRoutes: ThirdPartyUrlRouteRule[];
  /** Every service name that a route, model prefix or Google API rule gives (for the catalog check). */
  routeServiceNames: string[];
  /** Shared hosting suffixes (`*.run.app`): own services, never vendors (DATAP-818). */
  platformHosts: Array<{ pattern: RegExp; platform: string; name: string; ruleId: string }>;
  /** The confidence of an import finding in a test file, or of a dev dependency (settings of the third-party-services pack). */
  loweredConfidence: { testFile: number; devDependency: number };
}

let cached: ThirdPartyDetectionConfig | undefined;

export function clearThirdPartyDetectionConfigCache(): void {
  cached = undefined;
}

/**
 * The third-party tables are rule packs: `third-party-http-clients` (call patterns),
 * `third-party-services` (imports and hosts), `third-party-routes` (hosts that serve several
 * products, model prefixes, Google API names) and `platform-hosts`. The catalog that turns a
 * service name into a component is patterns/classifier/third-party.classifier.yaml.
 */
export function loadThirdPartyDetectionConfig(): ThirdPartyDetectionConfig {
  if (cached) return cached;

  const engine = getRuleEngine();
  const httpClients: ThirdPartyHttpClientConfig[] = engine
    .pack("third-party-http-clients", "http_client_call")
    .rules.map((rule) => ({
      clientId: rule.outcome.client_id,
      patternId: rule.outcome.pattern_id,
      callRegexes: [...rule.regexes],
      confidence: rule.outcome.confidence,
      ...(rule.outcome.max_distinct_hosts_per_file !== undefined
        ? { maximumDistinctHostsPerFile: rule.outcome.max_distinct_hosts_per_file }
        : {}),
    }));

  // A service is its import rule and its url_host rule; services keep the order of their first rule.
  const servicesByName = new Map<string, ThirdPartyServiceConfig>();
  const serviceFor = (name: string, patternId: PatternId, confidence: number): ThirdPartyServiceConfig => {
    let service = servicesByName.get(name);
    if (!service) {
      service = { serviceName: name, patternId, confidence, importPatterns: [], symbolPatterns: [], urlHostPatterns: [], urlHostRegexes: [] };
      servicesByName.set(name, service);
    }
    return service;
  };
  const servicePack = engine.pack("third-party-services", "third_party_service");
  for (const rule of servicePack.rules) {
    const outcome = rule.outcome;
    const service = serviceFor(outcome.service, outcome.pattern_id, outcome.confidence);
    if (outcome.role === "import") {
      service.importPatterns = [...rule.regexes];
      service.importRuleId = rule.id;
    } else if (outcome.role === "import_symbol") {
      service.symbolPatterns = [...rule.regexes];
      service.symbolRuleId = rule.id;
    } else {
      service.urlHostPatterns = [...outcome.domains];
      service.urlHostRegexes = [...rule.regexes];
      service.urlHostRuleId = rule.id;
    }
  }
  const services = [...servicesByName.values()];

  const routePack = engine.pack("third-party-routes", "third_party_route");
  const urlRoutes: ThirdPartyUrlRoute[] = [];
  const pathRoutes = new Map<string, ThirdPartyUrlRouteRule>();
  const hostRoutes = new Map<string, { route: ThirdPartyUrlRoute; byRoute: Map<string, ThirdPartyUrlRouteRule>; fallback?: ThirdPartyUrlRouteRule }>();
  const routeServiceNames: string[] = [];
  for (const rule of routePack.rules) {
    const outcome = rule.outcome;
    switch (outcome.role) {
      case "route_host": {
        const route: ThirdPartyUrlRoute = { host: outcome.host, rules: [] };
        hostRoutes.set(outcome.host, {
          route,
          byRoute: new Map(),
          ...(outcome.fallback_service ? { fallback: { serviceName: outcome.fallback_service, ruleIds: [rule.id] } } : {}),
        });
        urlRoutes.push(route);
        break;
      }
      case "route_path":
      case "route_hint": {
        const entry = hostRoutes.get(outcome.host);
        if (!entry) throw new Error(`third-party-routes: rule ${rule.id} names host ${outcome.host}, which has no route_host rule before it`);
        let routeRule = entry.byRoute.get(outcome.route);
        if (!routeRule) {
          routeRule = { serviceName: outcome.service_name, ...(outcome.sub_type ? { subType: outcome.sub_type } : {}), ruleIds: [] };
          entry.byRoute.set(outcome.route, routeRule);
          entry.route.rules.push(routeRule);
        }
        routeRule[outcome.role === "route_path" ? "path" : "hint"] = rule.regexes[0];
        routeRule.ruleIds.push(rule.id);
        break;
      }
      case "path_route_path":
      case "path_route_hint": {
        let routeRule = pathRoutes.get(outcome.route);
        if (!routeRule) {
          routeRule = { serviceName: outcome.service_name, ...(outcome.sub_type ? { subType: outcome.sub_type } : {}), ruleIds: [] };
          pathRoutes.set(outcome.route, routeRule);
        }
        routeRule[outcome.role === "path_route_path" ? "path" : "hint"] = rule.regexes[0];
        routeRule.ruleIds.push(rule.id);
        break;
      }
      case "llm_model_prefix":
      case "google_api":
      case "path_signature":
        routeServiceNames.push(outcome.service_name);
        break;
    }
  }
  // A host rule's fallback names the product when none of its path or hint rules match.
  for (const entry of hostRoutes.values()) if (entry.fallback) entry.route.rules.push(entry.fallback);
  for (const [route, rule] of pathRoutes) {
    if (!rule.path || !rule.hint) throw new Error(`third-party-routes: path route "${route}" needs a path rule and a hint rule`);
  }
  const urlPathRoutes = [...pathRoutes.values()];

  const platformHosts = engine.pack("platform-hosts", "platform_host").rules.map((rule) => ({
    pattern: rule.regexes[0]!,
    platform: rule.outcome.platform,
    name: rule.outcome.name,
    ruleId: rule.id,
  }));

  for (const route of urlRoutes) for (const rule of route.rules) routeServiceNames.push(rule.serviceName);
  for (const rule of urlPathRoutes) routeServiceNames.push(rule.serviceName);

  const lowered = servicePack.settings.lowered_confidence;
  cached = {
    httpClients,
    services,
    urlRoutes,
    urlPathRoutes,
    routeServiceNames,
    platformHosts,
    loweredConfidence: { testFile: lowered.test_file, devDependency: lowered.dev_dependency },
  };
  return cached;
}

function namedService(text: string, role: "llm_model_prefix" | "google_api" | "path_signature"): ThirdPartyNamedService | undefined {
  const match = getRuleEngine()
    .pack("third-party-routes", "third_party_route")
    .firstString(text, { filter: (rule) => rule.outcome.role === role });
  const outcome = match?.outcome;
  return match && outcome && (outcome.role === "llm_model_prefix" || outcome.role === "google_api" || outcome.role === "path_signature")
    ? { serviceName: outcome.service_name, ruleId: match.rule.id }
    : undefined;
}

/** The provider of an LLM gateway model prefix (`groq` in `groq/llama-3.1-8b`). The prefix is lower case (DATAP-818). */
export function lookupLlmModelPrefix(prefix: string): ThirdPartyNamedService | undefined {
  return namedService(prefix, "llm_model_prefix");
}

/** The vendor whose API alone uses a URL path (`/api/public/otel/v1/traces` is Langfuse). */
export function lookupPathSignature(path: string): ThirdPartyNamedService | undefined {
  return namedService(path, "path_signature");
}

/** The Google product of a `googleapiclient.discovery.build("<api>", ...)` API name, in lower case (DATAP-818). */
export function lookupGoogleApiService(api: string): ThirdPartyNamedService | undefined {
  return namedService(api, "google_api");
}

/** Platform of a host on a shared hosting suffix (`gcp/cloud_run`), or undefined. */
export function platformOfHost(host: string): string | undefined {
  const h = host.toLowerCase();
  return loadThirdPartyDetectionConfig().platformHosts.find((entry) => entry.pattern.test(h))?.platform;
}

/** The `platform-hosts` rule that names the platform of a host, as `producedByRules`. Undefined when the host is on none. */
export function platformRuleIds(host: string): string[] | undefined {
  const h = host.toLowerCase();
  const entry = loadThirdPartyDetectionConfig().platformHosts.find((candidate) => candidate.pattern.test(h));
  return entry ? [entry.ruleId] : undefined;
}

/**
 * Display name for a service on a shared hosting platform: the first host label without
 * project numbers, deploy hashes or region codes, plus the platform
 * (`mom-skipify-328574824807.us-central1.run.app` -> "mom-skipify (Cloud Run)").
 */
export function platformServiceDisplayName(host: string): string | undefined {
  const h = host.toLowerCase();
  const entry = loadThirdPartyDetectionConfig().platformHosts.find((e) => e.pattern.test(h));
  if (!entry) return undefined;
  const suffixes = signalsOf("url-signals");
  let label = h.split(".")[0] ?? h;
  // Cloud Run `service-<hash>-<region code>`, then a project number, then a deploy hash.
  for (const signal of ["strip_regional_hash", "strip_project_number", "strip_deploy_hash"]) {
    label = suffixes.value(label, signal) ?? label;
  }
  return `${label || h} (${entry.name})`;
}
