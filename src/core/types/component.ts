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
   * Third parties only. True when every call site of the vendor loads a script, a stylesheet or a font from a public
   * CDN (jsDelivr, cdnjs, unpkg, Google Hosted Libraries, Google Fonts): the visitor's browser sends its IP address and
   * the page URL to the CDN operator. Absent (never false) on every other component, so existing consumers see no change.
   */
  cdn?: boolean;
  /**
   * Third parties only. True when every call site of the vendor sends to a service that the maintainers of the scanned project
   * run for every deployment (update check, telemetry, licence check, hub) on the project's own domain. The operator who
   * deploys the software is a different party from its maintainers, so the service is a third party for the operator. Absent
   * (never false) on every other component, so existing consumers see no change.
   */
  ownService?: boolean;
  /**
   * Code evidence for STRIDE statuses on processes and data stores (DATAP-977): rate-limit
   * middleware, SQL built from request input. Absent when nothing was seen.
   */
  controls?: FlowControlEvidence[];
}

