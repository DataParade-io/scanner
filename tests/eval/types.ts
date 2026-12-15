/** Fixture evaluation types — aligns with tests/benchmark/schema.ts and ground-truth-schema.md */

import type {
  DataItemAnnotationCandidate,
  FlowAnnotationCanonical,
  FlowAnnotationCandidate,
} from "../benchmark/schema";
import type { AssertedFlowEndpoints } from "../../src/eval/canonical/graph/types";
import type { FlowAssertion } from "../../src/eval/canonical/types";
import type { Dfd3ElementKind, Dfd3KindScore } from "../../src/eval/canonical/dfd3-kind-metrics";
import type {
  AttributeMetricScore,
  OccurrenceAttributeValues,
  PairwiseGroupingScores,
  ScoredOccurrenceAttribute,
} from "../../src/eval/canonical/occurrence-attribute-metrics";

export type EvalCaseStatus = "positive" | "negative" | "ambiguous";

export type EvalLayer =
  | "components"
  | "data-flows"
  | "raw-hits"
  | "data-items"
  | "occurrences"
  | "data-actions";

export interface EvalSubject {
  /** Layer identity, e.g. `asset:database` or `third_party:stripe` */
  key: string;
  name?: string;
}

export interface EvalEvidence {
  file_path: string;
  start_line: number;
  end_line: number;
}

export interface EvalExpected {
  status: EvalCaseStatus;
  labels: string[];
  /**
   * Marks a known scanner miss for reporting. Still counted in recall metrics;
   * CI gating excludes documented gaps separately.
   */
  documentedGap?: boolean;
}

export interface EvalCase {
  id: string;
  fixture: string;
  layer: EvalLayer;
  subject: EvalSubject;
  evidence: EvalEvidence;
  /** All locations of a multi-location component (see AnnotationRecord.evidence_locations). */
  evidenceLocations?: EvalEvidence[];
  expected: EvalExpected;
  rationale: string;
  /**
   * Files exhaustively reviewed for this fixture. When set, scanner findings
   * with source locations in these files contribute to precision. Extra scanner
   * hits in this closed world are false positives; a missing vendor is not
   * recorded as a negative case.
   */
  exhaustiveScopeFiles?: string[];
  /**
   * Files a reviewer looked at for this layer that are not fully labelled, so they are not in
   * `exhaustiveScopeFiles` and do not count for precision. A case whose evidence is in one of
   * them still counts as read for recall, as it did before the scope was reviewed out.
   */
  recallScopeFiles?: string[];
  /**
   * Carries only `exhaustiveScopeFiles` for a fixture and layer that has a fully labelled scope but
   * no gold, so predictions in those files still count for precision. It is not an expectation and
   * is not counted as a case.
   */
  scopeOnly?: true;
  /**
   * Concept-scoped closed worlds for this fixture and layer: in `files`, findings
   * whose subject key is in `subjectKeys` count toward precision (KDATAP-ec05ea).
   */
  conceptScopes?: EvalConceptScope[];
  /** Promoted flow identity for data-flows scoring (KDATAP-7e5b94). */
  flow_canonical?: FlowAnnotationCanonical;
  /** Non-scoring flow migration audit block when carried through eval cases. */
  flowCandidate?: FlowAnnotationCandidate;
  /** Non-scoring data-item migration audit block when carried through eval cases. */
  dataItemCandidate?: DataItemAnnotationCandidate;
  /** Asserted occurrence attributes (occurrences layer only, KDATAP-8b2c8a). */
  occurrenceAttributes?: OccurrenceAttributeValues;
  /** Asserted DFD3 kind (components and data-flows layers, DATAP-1001). */
  dfd3Kind?: Dfd3ElementKind;
}

export interface EvalConceptScope {
  subjectKeys: string[];
  files: string[];
}

export interface LayerFinding {
  key: string;
  labels: string[];
  sourceFilePaths: string[];
  sourceLines: Array<{
    file_path: string;
    start_line: number;
    end_line: number;
  }>;
  /**
   * When set, scoring only compares this finding to cases of the same layer.
   * Untagged findings (fixture adapters) participate in every layer of the
   * score call — fixture tests score one layer at a time.
   */
  layer?: EvalLayer;
  flowEndpoints?: AssertedFlowEndpoints;
  flowAssertion?: FlowAssertion;
  /** Attributes the scanner reports on a occurrence finding, when it emits them. */
  occurrenceAttributes?: OccurrenceAttributeValues;
  /** The DFD3 kind the scanner gives a component or data flow finding (DATAP-1001). */
  dfd3Kind?: Dfd3ElementKind;
  /** Data flows only, for mismatch files: the scanner components at both ends and the rules behind the flow. Never scored. */
  flowDisplay?: FlowFindingDisplay;
}

export interface FlowFindingDisplay {
  source: { name: string; type: string; subType?: string };
  target: { name: string; type: string; subType?: string };
  relationship?: string;
  rules?: string[];
}

export interface FixtureScanResult {
  fixture: string;
  findings: LayerFinding[];
  /** @deprecated Use eligibilityLedgers; not used by score.ts */
  scannedFiles: string[];
  eligibilityLedgers?: Partial<Record<EvalLayer, import("./eligibility/types").LayerEligibilityLedger>>;
}

export interface EvalScoreDenominators {
  evaluablePositives: number;
  matchedPositives: number;
  matchedWithCorrectLabels: number;
  matchedAncestorCategory: number;
  negativeCases: number;
  negativeCasesPassed: number;
  exhaustiveScopedFindings: number;
  exhaustiveScopedMatches: number;
}

export type MetricComputabilityState =
  | "no_reviewed_scope"
  | "reviewed_scope_unprocessed"
  | "processed_scope_zero_predictions"
  | "migration_incomplete_or_not_ready"
  | "unscorable_provenance"
  | "computable";

export interface ScopeDenominators {
  reviewedScopeFileCount: number;
  processedScopeFileCount: number;
}

export interface MetricScore {
  state: MetricComputabilityState;
  value: number | null;
  numerator: number;
  denominator: number;
}

export type HeadlineMetricKind =
  | "recall"
  | "ancestorCategoryRecall"
  | "precision"
  | "negativeCasePassRate";

export interface MetricComputability {
  scope: ScopeDenominators;
  metrics: Record<HeadlineMetricKind, MetricScore>;
  locationlessFindingCount: number;
}

export interface EvalScores {
  /** Null when there are no evaluable (read) positive cases */
  recall: number | null;
  /** Null when there are no evaluable positive cases; separate from exact-concept recall */
  ancestorCategoryRecall: number | null;
  /** Null when no positives matched */
  labelAccuracy: number | null;
  /** Null when there are no evaluable (read) positive cases */
  correctLabelRecall: number | null;
  /** Null when no exhaustive scope produced scoped findings */
  precision: number | null;
  /** Null when there are no evaluable (read) negative cases */
  negativeCasePassRate: number | null;
  unreadCount: number;
  denominators: EvalScoreDenominators;
  metricComputability: MetricComputability;
  /** Occurrences layer only: per-attribute accuracy over matched pairs whose gold asserts it. */
  occurrenceAttributes?: Record<ScoredOccurrenceAttribute, AttributeMetricScore>;
  /** Occurrences layer only: pairwise declaration-grouping precision and recall. */
  grouping?: PairwiseGroupingScores;
  /** Components and data-flows layers: DFD3 kind accuracy over matched pairs whose gold asserts it (DATAP-1001). */
  dfd3Kind?: Dfd3KindScore;
}

export interface EvalCaseResult {
  caseId: string;
  fixture: string;
  unread: boolean;
  matched: boolean;
  labelsCorrect: boolean;
  negativeClean: boolean;
  documentedGap: boolean;
}

export interface EvalScoreReport {
  scores: EvalScores;
  caseResults: EvalCaseResult[];
}
