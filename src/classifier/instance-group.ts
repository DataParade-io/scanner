import type { RawFinding } from "../core/types/detection";
import type { DetectedComponent } from "../core/types/component";

/**
 * One component per instance of a store or service (components round 2).
 *
 * A detector that knows that two findings of one kind are two different things (the credentials
 * of two models, two database connections) adds `instanceKey` (a stable key) and `instanceName`
 * (what the instance is called) to the finding. The classifier then keeps them as separate
 * components instead of merging them into the one component of that kind. What an instance is,
 * for each framework, is decided by the detectors and their rule packs.
 */
export const INSTANCE_KEY_PROPERTY = "instanceKey";
export const INSTANCE_NAME_PROPERTY = "instanceName";

export interface Instance {
  key: string;
  name: string;
}

export function instanceProperties(instance: Instance): Record<string, unknown> {
  return { [INSTANCE_KEY_PROPERTY]: instance.key, [INSTANCE_NAME_PROPERTY]: instance.name };
}

function readInstance(properties: Record<string, unknown> | undefined): Instance | undefined {
  const key = properties?.[INSTANCE_KEY_PROPERTY];
  const name = properties?.[INSTANCE_NAME_PROPERTY];
  if (typeof key !== "string" || !key.trim() || typeof name !== "string" || !name.trim()) return undefined;
  return { key: key.trim(), name: name.trim() };
}

export function instanceOfFinding(finding: RawFinding): Instance | undefined {
  return readInstance(finding.properties);
}

export function instanceOfComponent(component: DetectedComponent): Instance | undefined {
  return readInstance(component.properties);
}
