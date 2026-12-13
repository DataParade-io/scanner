import type { RawFinding } from "../../core/types/detection";

/**
 * Flags the third-party findings that a manifest detector made: the project declares the package,
 * and nothing here calls it. A third party whose findings all carry the flag is reported as
 * declared only (`DetectedComponent.declaredOnly`). Findings of other patterns (datasource
 * configs, frameworks) stay as they are.
 */
export function markDeclaredDependencies(manifestFindings: RawFinding[]): RawFinding[] {
  return manifestFindings.map((finding) =>
    finding.pattern === "external_api_call" ? { ...finding, declaredDependency: true } : finding,
  );
}
