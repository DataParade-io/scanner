/**
 * Shared third-party detection config loader.
 * Reads patterns/third-party.patterns.yaml (known HTTP clients and services).
 * Used by analyzers to detect external_api_call findings.
 */

import fs from "fs";
import path from "path";
import YAML from "yaml";

import {
  type PatternId,
  PATTERN_IDS,
} from "../core/types/detection";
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
  importFragments: string[];
  confidence: number;
  urlHostPatterns: string[];
}

/**
 * One rule for a host shared by several products (DATAP-818). `path` is tested against the
 * URL path (no query); `hint` against the calling code's names (file path, class, function,
 * URL expression). The first rule whose tests all pass names the service.
 */
export interface ThirdPartyUrlRouteRule {
  path?: RegExp;
  hint?: RegExp;
  serviceName: string;
  /** Overrides the catalog subtype for this route (e.g. Instagram messaging vs publishing). */
  subType?: string;
}

export interface ThirdPartyUrlRoute {
  host: string;
  rules: ThirdPartyUrlRouteRule[];
}

/** LLM gateway model prefix (`groq/llama-3.1-8b`) naming the provider (DATAP-818). */
export interface LlmModelPrefix {
  prefix: string;
  serviceName: string;
}

export interface ThirdPartyDetectionConfig {
  httpClients: ThirdPartyHttpClientConfig[];
  services: ThirdPartyServiceConfig[];
  urlRoutes: ThirdPartyUrlRoute[];
  /** Rules for URLs whose host is only known at runtime (`https://{shop}/api/mcp`): path and hint required. */
  urlPathRoutes: ThirdPartyUrlRouteRule[];
  llmModelPrefixes: LlmModelPrefix[];
  /** `googleapiclient.discovery.build("<api>", ...)` API name -> service (DATAP-818). */
  googleApiServices: Map<string, string>;
  /** Shared hosting suffixes (`*.run.app`): own services, never vendors (DATAP-818). */
  platformHosts: Array<{ pattern: RegExp; platform: string; name: string }>;
}

interface RawService {
  serviceName: string;
  patternId: string;
  importFragments?: string[];
  confidence?: number;
  url_host_patterns?: string[];
}

interface RawUrlRoute {
  host: string;
  rules?: Array<{ path?: string; hint?: string; serviceName: string; subType?: string }>;
}

interface RawConfig {
  services?: RawService[];
  url_routes?: RawUrlRoute[];
  url_path_routes?: Array<{ path?: string; hint?: string; serviceName: string; subType?: string }>;
  llm_model_prefixes?: Record<string, string>;
  google_api_services?: Record<string, string>;
  platform_hosts?: Array<{ pattern: string; platform: string; name?: string }>;
}

const DEFAULT_CONFIDENCE = 0.8;

function getConfigPath(): string {
  const parts = __dirname.split(path.sep);
  const distIndex = parts.lastIndexOf("dist");
  const cliRoot =
    distIndex !== -1
      ? parts.slice(0, distIndex).join(path.sep)
      : path.resolve(__dirname, "..", "..");
  return path.join(cliRoot, "patterns", "third-party.patterns.yaml");
}

function compileRegex(pattern: string): RegExp {
  try {
    return new RegExp(pattern);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`third-party-detection regex '${pattern}' invalid: ${msg}`);
  }
}

function validatePatternId(rawValue: unknown, context: string): PatternId {
  const id = String(rawValue);
  if (!PATTERN_IDS.includes(id as PatternId)) {
    throw new Error(`Invalid patternId '${rawValue}' in ${context}`);
  }
  return id as PatternId;
}

let cached: ThirdPartyDetectionConfig | undefined;

export function clearThirdPartyDetectionConfigCache(): void {
  cached = undefined;
}

export function loadThirdPartyDetectionConfig(): ThirdPartyDetectionConfig {
  if (cached) return cached;

  const configPath = getConfigPath();
  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Third-party detection config is required but could not be read from '${configPath}': ${message}`,
    );
  }

  const parsed = YAML.parse(raw) as RawConfig | undefined;
  if (!parsed || typeof parsed !== "object") {
    throw new Error(
      `Third-party detection config at '${configPath}' did not parse to an object.`,
    );
  }

  // The HTTP client rules are the third-party-http-clients rule pack.
  const httpClients: ThirdPartyHttpClientConfig[] = getRuleEngine()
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

  const services: ThirdPartyServiceConfig[] = [];
  if (Array.isArray(parsed.services)) {
    for (const svc of parsed.services) {
      const patternId = validatePatternId(
        svc.patternId,
        `third-party-detection.services['${svc.serviceName}']`,
      );
      const urlHostPatterns: string[] = Array.isArray(svc.url_host_patterns)
        ? svc.url_host_patterns.filter((p): p is string => typeof p === "string")
        : [];
      services.push({
        serviceName: svc.serviceName,
        patternId,
        importFragments: svc.importFragments ?? [],
        confidence: svc.confidence ?? DEFAULT_CONFIDENCE,
        urlHostPatterns,
      });
    }
  }

  const urlRoutes: ThirdPartyUrlRoute[] = [];
  if (Array.isArray(parsed.url_routes)) {
    for (const route of parsed.url_routes) {
      if (!route?.host || !Array.isArray(route.rules)) {
        throw new Error(`third-party-detection.url_routes entries need host and rules (${configPath}).`);
      }
      urlRoutes.push({
        host: route.host.toLowerCase(),
        rules: route.rules.map((rule) => {
          if (!rule.serviceName) {
            throw new Error(`third-party-detection.url_routes['${route.host}'] rule is missing serviceName.`);
          }
          return {
            serviceName: rule.serviceName,
            ...(rule.path ? { path: new RegExp(rule.path, "i") } : {}),
            ...(rule.hint ? { hint: new RegExp(rule.hint, "i") } : {}),
            ...(rule.subType ? { subType: rule.subType } : {}),
          };
        }),
      });
    }
  }

  const urlPathRoutes: ThirdPartyUrlRouteRule[] = (parsed.url_path_routes ?? []).map((rule) => {
    if (!rule.serviceName || !rule.path || !rule.hint) {
      throw new Error("third-party-detection.url_path_routes rules need path, hint and serviceName.");
    }
    return {
      serviceName: rule.serviceName,
      path: new RegExp(rule.path, "i"),
      hint: new RegExp(rule.hint, "i"),
      ...(rule.subType ? { subType: rule.subType } : {}),
    };
  });

  const llmModelPrefixes: LlmModelPrefix[] = Object.entries(parsed.llm_model_prefixes ?? {}).map(
    ([prefix, serviceName]) => ({ prefix: prefix.toLowerCase().replace(/\/$/, ""), serviceName: String(serviceName) }),
  );

  const googleApiServices = new Map(
    Object.entries(parsed.google_api_services ?? {}).map(([api, serviceName]) => [api.toLowerCase(), String(serviceName)]),
  );

  const platformHosts = (parsed.platform_hosts ?? []).map((entry) => ({
    pattern: compileRegex(entry.pattern),
    platform: String(entry.platform),
    name: String(entry.name ?? entry.platform),
  }));

  cached = { httpClients, services, urlRoutes, urlPathRoutes, llmModelPrefixes, googleApiServices, platformHosts };
  return cached;
}

/** Platform of a host on a shared hosting suffix (`gcp/cloud_run`), or undefined. */
export function platformOfHost(host: string): string | undefined {
  const h = host.toLowerCase();
  return loadThirdPartyDetectionConfig().platformHosts.find((entry) => entry.pattern.test(h))?.platform;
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
