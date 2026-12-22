import type { CommentContext } from "../../pii-signals/comment-context";
import type { FileInfo, LanguageParserStats, RawFinding, ScanResult } from "../types";
import type { PathEligibilityOutcome } from "../../ingest/eligibility";
import type { ScanConfiguration } from "../types/config";
import type { RuleProvenance } from "../types/provenance";
import type { StoredField, StoredFieldCoverage } from "../types/stored-field";

export interface OrchestratorLedgerContext {
  ingestOutcomes: PathEligibilityOutcome[];
  allIngestedFiles: FileInfo[];
  processedFiles: FileInfo[];
  languageStats: LanguageParserStats[];
  config: ScanConfiguration;
}

export interface ScanOccurrence extends RuleProvenance {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  code?: string;
  labels: string[];
  /** `comment` when the match sits only in a comment or docstring (kept as context). */
  location?: "code" | "comment";
  /** Comments immediately around a code match. */
  commentContext?: CommentContext;
  /** Data item group, e.g. `pd:EmailAddress:customer`, when the scanner can tell. */
  group?: string;
  /** The evidence that named the group (see `PiiSignalHit.groupBasis`). */
  groupBasis?: string;
  /** The declared or record column holding the group together, when there is one. */
  groupColumn?: string;
  /** Same-file declaration of the mentioned name: its line and kind, or `unresolved`. */
  declaration?: { line: number; kind: string } | "unresolved";
}

export interface ScanDataItemGroup {
  /** Group id, e.g. `pd:EmailAddress:customer`. */
  id: string;
  occurrenceIds: string[];
}

export interface ScanDataItem extends RuleProvenance {
  id: string;
  occurrenceIds: string[];
  labels: string[];
  /**
   * The separate data items found under this concept, such as a member's email
   * and a staff user's email (KDATAP-c8a46a). Occurrences without a group are only
   * listed in `occurrenceIds`.
   */
  groups?: ScanDataItemGroup[];
}

export interface OrchestratorScanResult {
  scanResult: ScanResult;
  files: FileInfo[];
  findings: RawFinding[];
  occurrences: ScanOccurrence[];
  dataItems: ScanDataItem[];
  /** Every stored field the scanner read, with a state (KDATAP-ac0e6f). Set when personal-data layers are built. */
  storedFields?: StoredField[];
  /** How many stored fields there are, how many are classified, and what was not understood. */
  storedFieldCoverage?: StoredFieldCoverage;
  ledgerContext?: OrchestratorLedgerContext;
  /** graphify's code-structure graph for this scan, when it ran (KDATAP-49ff82). */
  structureGraph?: import("../../structure/graphify").StructureGraphInfo;
}
