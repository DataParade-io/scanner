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
   * Third parties only. True when the only evidence is a dependency manifest: the project declares
   * the package, no code that calls it was found. Such a component has no data flows. Absent
   * (never false) when the vendor is called, so existing consumers see no change.
   */
  declaredOnly?: boolean;
  /**
   * Code evidence for STRIDE statuses on processes and data stores (DATAP-977): rate-limit
   * middleware, SQL built from request input. Absent when nothing was seen.
   */
  controls?: FlowControlEvidence[];
}

