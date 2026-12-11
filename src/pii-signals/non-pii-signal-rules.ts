import { getRuleEngine } from "../rules";

/**
 * A rule of the non-pii-signals pack (patterns/non-pii-signals.rules.yaml): words that show data
 * which is not personal data by itself (tokens, telemetry, usage metadata, content and files).
 * The CLI reads these for third-party data flows; the scanner itself does not use them yet.
 */
export interface NonPiiSignalRule {
  /** Id of the rule in the pack (`non-pii-signals/auth-token-artifacts`), for provenance (DATAP-1009). */
  ruleId: string;
  category: "auth_artifacts" | "usage_metadata" | "telemetry" | "content_files" | "identifiers";
  /** Labels for thirdPartyDataFlow.dataShared. */
  labels: string[];
  /** Capability tags for thirdPartyDataFlow.capabilities. */
  capabilities: string[];
  directionHint?: "outbound_to_third_party" | "inbound_from_third_party";
  patterns: RegExp[];
}

let cachedRules: NonPiiSignalRule[] | undefined;

export function loadNonPiiSignalRules(): NonPiiSignalRule[] {
  if (cachedRules) return cachedRules;
  const pack = getRuleEngine().pack("non-pii-signals", "non_pii_signal");
  cachedRules = pack.rules.map((rule) => ({
    ruleId: rule.id,
    category: rule.outcome.category,
    labels: [...rule.outcome.labels],
    capabilities: [...rule.outcome.capabilities],
    ...(rule.outcome.direction_hint ? { directionHint: rule.outcome.direction_hint } : {}),
    patterns: [...rule.regexes],
  }));
  return cachedRules;
}
