import type { PersonalDataEvalLayer, PersonalDataFinding } from "../../../eval-layers/collect-personal-data-findings";
import { buildScannerFinding } from "../record-factory";
import { ruleIdToAncestry, ruleIdToConceptLeaf } from "../concept-map";
import type { CanonicalLayer, CanonicalScannerFinding, ObservedTokenCandidate } from "../types";
import { resolveScannerAdapterMapVersion } from "./manifest";

const LAYER_BY_EVAL: Record<PersonalDataEvalLayer, CanonicalLayer> = {
  "raw-hits": "raw-hits",
  occurrences: "occurrences",
  "data-items": "data-items",
};

const RULE_ID_PREFIXES = ["raw_hit:", "occurrence:", "data_item:"] as const;

export function extractPersonalDataRuleId(subjectKey: string): string {
  const trimmed = subjectKey.trim();
  for (const prefix of RULE_ID_PREFIXES) {
    if (trimmed.toLowerCase().startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length);
      if (prefix === "occurrence:") {
        // `occurrence:<prefix>:<Name>:<file>:<line>`: the rule id is a CURIE, so it ends at
        // the second colon.
        const rule = /^[^:]+:[^:]+/.exec(rest);
        return rule ? rule[0] : rest;
      }
      return rest;
    }
  }
  throw new Error(`Personal data subject key missing known prefix: '${subjectKey}'`);
}

/** Gold and eval pairing use concept identity; scanner subject keys may include file+line. */
export function personalDataConceptIdentityKey(
  layer: PersonalDataEvalLayer,
  ruleId: string,
): string {
  switch (layer) {
    case "occurrences":
      return `occurrence:${ruleId}`;
    case "raw-hits":
      return `raw_hit:${ruleId}`;
    case "data-items":
      return `data_item:${ruleId}`;
    default:
      throw new Error(`Unsupported personal-data eval layer: ${layer}`);
  }
}

function labelObservedTokens(labels: readonly string[]): ObservedTokenCandidate[] {
  if (labels.length === 0) {
    return [];
  }
  return labels.map((label) => ({
    value: label,
    evidenceRef: 0,
    provenance: "scanner-rule-labels",
    validationState: "unverified" as const,
  }));
}

export function adaptPersonalDataFinding(
  finding: PersonalDataFinding,
  layer: PersonalDataEvalLayer,
  adapterMapVersion: string = resolveScannerAdapterMapVersion(),
): CanonicalScannerFinding {
  // The taxonomy's spelling of the rule's concept (`pd:EmailAddress`), whatever the key's case.
  const ruleId = ruleIdToConceptLeaf(extractPersonalDataRuleId(finding.subjectKey));
  const conceptLeaf = ruleId;
  const conceptAncestry = ruleIdToAncestry(ruleId);
  const observedTokenCandidates = labelObservedTokens(finding.labels);

  return buildScannerFinding({
    layer: LAYER_BY_EVAL[layer],
    identityKey: personalDataConceptIdentityKey(layer, ruleId),
    conceptLeaf,
    conceptAncestry,
    evidenceLocations: finding.evidenceLocations.map((location) => ({
      file_path: location.filePath,
      start_line: location.startLine,
      end_line: location.endLine,
    })),
    observedTokenCandidates:
      observedTokenCandidates.length > 0 ? observedTokenCandidates : undefined,
    adapterMapVersion,
  });
}
