import type { EvalCase, EvalConceptScope, EvalLayer } from "../eval/types";
import type {
  AnnotationRecord,
  BenchmarkLayer,
  ConceptScopeRecord,
  LayerScopeRecord,
  ReviewState,
} from "./schema";
import { normalizeBenchmarkLayer } from "./schema";

export interface ToEvalCasesOptions {
  includeProposed?: boolean;
  reviewStates?: ReviewState[];
  layerScopes?: Map<BenchmarkLayer, LayerScopeRecord>;
  conceptScopes?: Map<BenchmarkLayer, ConceptScopeRecord[]>;
}

const DEFAULT_REVIEW_STATES: ReviewState[] = ["accepted"];

function resolveReviewStates(options: ToEvalCasesOptions): ReviewState[] {
  if (options.reviewStates) {
    return options.reviewStates;
  }
  if (options.includeProposed) {
    return ["accepted", "proposed", "needs_adjudication"];
  }
  return DEFAULT_REVIEW_STATES;
}

function isIncludedReviewState(
  reviewState: AnnotationRecord["provenance"]["review_state"],
  allowedStates: ReviewState[],
): boolean {
  return allowedStates.includes(reviewState);
}

const LAYER_MAP: Record<AnnotationRecord["layer"], EvalLayer> = {
  components: "components",
  data_flows: "data-flows",
  raw_hits: "raw-hits",
  occurrences: "occurrences",
  data_items: "data-items",
  data_actions: "data-actions",
  pii_signals: "occurrences",
  mentions: "occurrences",
};

function toEvalLayer(layer: AnnotationRecord["layer"]): EvalLayer {
  const mapped = LAYER_MAP[layer];
  if (!mapped) {
    throw new Error(`Unsupported annotation layer '${layer}' for eval conversion`);
  }
  return mapped;
}

function acceptedLayerScopeFiles(
  layer: BenchmarkLayer,
  layerScopes: Map<BenchmarkLayer, LayerScopeRecord> | undefined,
): string[] | undefined {
  if (!layerScopes) {
    return undefined;
  }
  const record = layerScopes.get(normalizeBenchmarkLayer(layer));
  if (!record || record.provenance.review_state !== "accepted") {
    return undefined;
  }
  if (record.exhaustive_scope_files.length === 0) {
    return undefined;
  }
  return [...record.exhaustive_scope_files];
}

/**
 * A data_flows scope rejected in review because its files are not fully labelled (owner decision
 * 2026-12-14: precision counts only fully labelled files). Its files stay readable for recall.
 */
function reviewedOutScopeFiles(
  layer: BenchmarkLayer,
  layerScopes: Map<BenchmarkLayer, LayerScopeRecord> | undefined,
): string[] | undefined {
  const canonical = normalizeBenchmarkLayer(layer);
  const record = layerScopes?.get(canonical);
  if (canonical !== "data_flows" || !record || record.provenance.review_state !== "rejected") {
    return undefined;
  }
  return record.exhaustive_scope_files.length > 0 ? [...record.exhaustive_scope_files] : undefined;
}

/** Concept scopes whose review state is included in this run (provisional runs include proposed). */
function includedConceptScopes(
  layer: BenchmarkLayer,
  conceptScopes: Map<BenchmarkLayer, ConceptScopeRecord[]> | undefined,
  allowedStates: ReviewState[],
): EvalConceptScope[] | undefined {
  const records = conceptScopes?.get(normalizeBenchmarkLayer(layer)) ?? [];
  const included = records
    .filter((record) => allowedStates.includes(record.provenance.review_state))
    .filter((record) => record.exhaustive_scope_files.length > 0)
    .map((record) => ({ subjectKeys: [...record.subject_keys], files: [...record.exhaustive_scope_files] }));
  return included.length > 0 ? included : undefined;
}

export function annotationToEvalCase(
  annotation: AnnotationRecord,
  fixture: string,
  options: ToEvalCasesOptions = {},
): EvalCase | null {
  const allowedStates = resolveReviewStates(options);
  if (!isIncludedReviewState(annotation.provenance.review_state, allowedStates)) {
    return null;
  }

  const scopeFiles = acceptedLayerScopeFiles(annotation.layer, options.layerScopes);
  const recallScopeFiles = reviewedOutScopeFiles(annotation.layer, options.layerScopes);
  const conceptScopes = includedConceptScopes(annotation.layer, options.conceptScopes, allowedStates);

  return {
    id: annotation.id,
    fixture,
    layer: toEvalLayer(annotation.layer),
    subject: {
      key: annotation.subject.key,
      ...(annotation.subject.name !== undefined ? { name: annotation.subject.name } : {}),
    },
    evidence: {
      file_path: annotation.evidence.file_path,
      start_line: annotation.evidence.start_line,
      end_line: annotation.evidence.end_line,
    },
    ...(annotation.evidence_locations !== undefined
      ? { evidenceLocations: annotation.evidence_locations.map((location) => ({ ...location })) }
      : {}),
    expected: {
      status: annotation.expected.status,
      labels: [...annotation.expected.labels],
    },
    rationale: annotation.rationale,
    ...(scopeFiles !== undefined ? { exhaustiveScopeFiles: scopeFiles } : {}),
    ...(recallScopeFiles !== undefined ? { recallScopeFiles } : {}),
    ...(conceptScopes !== undefined ? { conceptScopes } : {}),
    ...(annotation.flow_canonical !== undefined
      ? { flow_canonical: annotation.flow_canonical }
      : {}),
    ...(annotation.candidate?.kind === "flow"
      ? { flowCandidate: annotation.candidate }
      : {}),
    ...(annotation.candidate?.kind === "data_item"
      ? { dataItemCandidate: annotation.candidate }
      : {}),
    ...(annotation.occurrence_attributes !== undefined
      ? { occurrenceAttributes: annotation.occurrence_attributes }
      : {}),
    ...(annotation.dfd3_attributes?.dfd3_kind !== undefined ? { dfd3Kind: annotation.dfd3_attributes.dfd3_kind } : {}),
  };
}

/**
 * A data_flows scope accepted as fully labelled whose files hold no flow (owner decision
 * 2026-12-14: precision counts every prediction in fully labelled files). With no gold there is no
 * case to carry the scope, so this case carries it alone.
 */
export function scopeOnlyEvalCase(
  layer: BenchmarkLayer,
  fixture: string,
  cases: EvalCase[],
  layerScopes: Map<BenchmarkLayer, LayerScopeRecord> | undefined,
): EvalCase | null {
  const evalLayer = toEvalLayer(layer);
  if (normalizeBenchmarkLayer(layer) !== "data_flows" || cases.some((evalCase) => evalCase.layer === evalLayer)) {
    return null;
  }
  const scopeFiles = acceptedLayerScopeFiles(layer, layerScopes);
  if (scopeFiles === undefined) {
    return null;
  }
  return {
    id: `${fixture}::${layer}-scope`,
    fixture,
    layer: evalLayer,
    subject: { key: `scope:${layer}` },
    evidence: { file_path: scopeFiles[0]!, start_line: 1, end_line: 1 },
    expected: { status: "negative", labels: [] },
    rationale: "Fully labelled scope with no gold.",
    exhaustiveScopeFiles: scopeFiles,
    scopeOnly: true,
  };
}

export function annotationsToEvalCases(
  annotations: AnnotationRecord[],
  fixture: string,
  options: ToEvalCasesOptions = {},
): EvalCase[] {
  return annotations.flatMap((annotation) => {
    const evalCase = annotationToEvalCase(annotation, fixture, options);
    return evalCase === null ? [] : [evalCase];
  });
}
