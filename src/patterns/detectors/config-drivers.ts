/**
 * Vendors selected by a driver, a provider or a package name (DATAP-1031, round 5).
 *
 * A framework often chooses the vendor in configuration, not in a call: an Active Storage service of type `GCS`, a Laravel
 * broadcasting connection with the driver `pusher`, `Socialite::driver('google')`, an OmniAuth provider, a table that maps a
 * configured storage driver to its package. The code can route to the vendor; whether a deployment does is a setting. These
 * lines are reported at the line of the choice, with the property `selection: config`.
 *
 * Which lines name a driver, which files hold a framework configuration and which vendor a word means are rules
 * (patterns/external-hosts.rules.yaml, patterns/third-party-routes.rules.yaml). A string that starts with a placeholder and
 * continues with a path whose first part only one vendor's API uses (Langfuse `/api/public/otel/v1/traces`) names that vendor
 * the same way. This file applies the rules.
 */
import type { RawFinding } from "../../core/types/detection";
import { lookupPathSignature } from "../../config/third-party-detection-config";
import { ruleIdField } from "../../rules/provenance";
import { getRuleEngine } from "../../rules";
import type { FileInfo } from "../../core/types/file";
import { createLocationFromLine } from "./helpers";

interface DriverSource {
  path: string;
  language: string;
  content: string;
}

/** The contexts of the configuration paths that a file path matches, plus `any` (rules for every file). */
function contextsOf(path: string): Set<string> {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const contexts = new Set<string>(["any"]);
  for (const match of pack.matchString(path, { filter: (rule) => rule.outcome.role === "driver_config_path" })) {
    if (match.outcome.role === "driver_config_path") contexts.add(match.outcome.context);
  }
  return contexts;
}

export function detectConfigDrivers(source: DriverSource, file: FileInfo): RawFinding[] {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const lines = source.content.split("\n");
  const contexts = contextsOf(source.path);
  const findings: RawFinding[] = [];
  const seen = new Set<string>();
  const snippet = (line: number): string | undefined => lines[line - 1]?.trim();

  for (const match of pack.matchLines({ path: source.path, lines }, { language: source.language, filter: (rule) => rule.outcome.role === "driver_selection" })) {
    const outcome = match.outcome;
    if (outcome.role !== "driver_selection" || !contexts.has(outcome.context)) continue;
    const line = match.evidence.startLine;
    if (pack.matchString(lines[line - 1] ?? "", { filter: (rule) => rule.outcome.role === "comment_line" }).length > 0) continue;
    const key = `${outcome.service_name}:${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      pattern: "external_api_call",
      name: outcome.service_name,
      confidence: 0.6,
      location: createLocationFromLine(file, line, snippet(line)),
      ...ruleIdField(match.ruleId),
      properties: { serviceName: outcome.service_name, hostSource: "config_driver", selection: "config", ...(outcome.sub_type ? { thirdPartySubType: outcome.sub_type } : {}) },
    });
  }

  if (source.content.includes("/api/")) {
    for (const match of pack.matchLines({ path: source.path, lines }, { language: source.language, filter: (rule) => rule.outcome.role === "placeholder_path" })) {
      if (match.outcome.role !== "placeholder_path") continue;
      const named = lookupPathSignature(match.outcome.path);
      if (!named) continue;
      const line = match.evidence.startLine;
      const key = `${named.serviceName}:${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        pattern: "external_api_call",
        name: named.serviceName,
        confidence: 0.7,
        location: createLocationFromLine(file, line, snippet(line)),
        ...ruleIdField(match.ruleId, named.ruleId ? [named.ruleId] : undefined),
        properties: { serviceName: named.serviceName, hostSource: "path_signature" },
      });
    }
  }
  return findings;
}
