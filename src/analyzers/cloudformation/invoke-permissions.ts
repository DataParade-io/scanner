import { signalsOf } from "../../data-flow/rule-signals";

/**
 * Which functions of the same template a function may invoke, as its own policies say (DATAP-1086).
 *
 * The answer is undefined when the template does not settle it: a role or a policy from
 * elsewhere, a wildcard, or no grant at all. Only a complete list can rule an invocation out.
 */

type Properties = Record<string, unknown>;

const signals = () => signalsOf("cloudformation-signals");

function asList(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function isObject(value: unknown): value is Properties {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The resources that a policy lets the function invoke, or undefined when the policy cannot be read in full. */
function resourcesInvocableByPolicy(policy: unknown): unknown[] | undefined {
  if (typeof policy === "string") return signals().has(policy, "policy_of_unknown_invoke_scope") ? undefined : [];
  // A reference or a condition (`!Ref SharedPolicy`, `!If [...]`) stands for a policy that is not here.
  if (!isObject(policy) || Object.keys(policy).some((key) => key === "Ref" || key.startsWith("Fn::"))) return undefined;

  const resources: unknown[] = [];
  const samInvokePolicy = policy.LambdaInvokePolicy;
  if (samInvokePolicy !== undefined) {
    if (!isObject(samInvokePolicy)) return undefined;
    resources.push(samInvokePolicy.FunctionName);
  }
  for (const statement of asList(policy.Statement)) {
    if (!isObject(statement) || Object.keys(statement).some((key) => key.startsWith("Fn::"))) return undefined;
    if (statement.Effect !== "Allow") continue;
    if (statement.NotAction !== undefined) return undefined;
    const allowsInvoke = asList(statement.Action).some((action) => typeof action === "string" && signals().has(action, "lambda_invoke_action"));
    if (!allowsInvoke) continue;
    if (statement.NotResource !== undefined) return undefined;
    resources.push(...asList(statement.Resource));
  }
  return resources;
}

export function logicalIdsAFunctionMayInvoke(
  functionProperties: Properties,
  logicalIdsReferencedBy: (value: unknown) => ReadonlySet<string>,
): string[] | undefined {
  if (functionProperties.Role !== undefined) return undefined;
  const invocable = new Set<string>();
  for (const policy of asList(functionProperties.Policies)) {
    const resources = resourcesInvocableByPolicy(policy);
    if (!resources) return undefined;
    for (const resource of resources) {
      const referenced = logicalIdsReferencedBy(resource);
      if (referenced.size === 0) return undefined;
      for (const logicalId of referenced) invocable.add(logicalId);
    }
  }
  return invocable.size > 0 ? [...invocable].sort() : undefined;
}
