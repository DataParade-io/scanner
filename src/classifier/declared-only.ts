import type { DetectedComponent } from "../core/types/component";

/**
 * The `declaredOnly`, `cdn` and `ownService` fields of a component made from several. A vendor is declared only (a
 * manifest names it, nothing calls it) only while every part is: one part with call evidence
 * makes the merged component a called vendor. The same holds for `cdn`: one part that is reached
 * another way (an API call to the same vendor) makes the merged component a normal vendor.
 * Returns the fields to spread after the merged fields, so a part's own flags never leak through `...base`.
 */
export function mergedDeclaredOnly(parts: readonly DetectedComponent[]): { declaredOnly?: true; cdn?: true; ownService?: true } {
  return {
    ...(parts.length > 0 && parts.every((part) => part.declaredOnly === true) ? { declaredOnly: true as const } : {}),
    ...(parts.length > 0 && parts.every((part) => part.cdn === true) ? { cdn: true as const } : {}),
    ...(parts.length > 0 && parts.every((part) => part.ownService === true) ? { ownService: true as const } : {}),
  };
}

/** A copy of the component without `declaredOnly`, `cdn` and `ownService`: for `...base` spreads that then add `mergedDeclaredOnly`. */
export function withoutDeclaredOnly(component: DetectedComponent): DetectedComponent {
  const { declaredOnly: _declaredOnly, cdn: _cdn, ownService: _ownService, ...rest } = component;
  return rest;
}
