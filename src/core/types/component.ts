import type { FlowControlEvidence } from "./data-flow";
import type { SourceLocation } from "./file";
import type { RuleProvenance } from "./provenance";

export type ComponentType = "asset" | "actor" | "third_party";

export interface DetectedFromRef {
  pattern: string;
  sourceLocation?: SourceLocation;
}

export interface DetectedComponent extends RuleProvenance {
  id: string;
  name: string;
  type: ComponentType;
  subType?: string;
  description?: string;
  confidence: number;
  detectedFrom: DetectedFromRef[];
  sourceLocations: SourceLocation[];
  properties: Record<string, unknown>;
  dataFlowIds?: string[];
  /**
   * Code evidence for STRIDE statuses on processes and data stores (DATAP-977): rate-limit
   * middleware, SQL built from request input. Absent when nothing was seen.
   */
  controls?: FlowControlEvidence[];
}

