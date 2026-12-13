import type { DetectedComponent } from "../core/types/component";

/**
 * The `declaredOnly` field of a component made from several. A vendor is declared only (a
 * manifest names it, nothing calls it) only while every part is: one part with call evidence
 * makes the merged component a called vendor. Returns the field to spread after the merged
 * fields, so a part's own `declaredOnly` never leaks through `...base`.
 */
export function mergedDeclaredOnly(parts: readonly DetectedComponent[]): { declaredOnly?: true } {
  return parts.length > 0 && parts.every((part) => part.declaredOnly === true) ? { declaredOnly: true } : {};
}

/** A copy of the component without `declaredOnly`: for `...base` spreads that then add `mergedDeclaredOnly`. */
export function withoutDeclaredOnly(component: DetectedComponent): DetectedComponent {
  const { declaredOnly: _declaredOnly, ...rest } = component;
  return rest;
}
