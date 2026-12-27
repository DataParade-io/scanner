import type { DetectedComponent } from "../core/types/component";
import { isHttpRouteLabel } from "./naming";
import { isTerraformUtilityResourceType } from "../analyzers/terraform/terraform-utility-resource";
import { loadPropertyDetectionConfig } from "../config/property-detection-config";
import {
  PREFERRED_WEB_APP_FRAMEWORKS,
  SERVER_FRAMEWORK_HINTS,
} from "../patterns/frontend-frameworks";
import { wordList } from "../rules/word-list";
import { isApiGroupComponent } from "./api-group";

export { PREFERRED_WEB_APP_FRAMEWORKS };

/**
 * Thin / single-endpoint API surfaces that should not be treated as the primary
 * application hub (e.g. one handler named "POST /foo").
 */
export function isSingleRouteApiAsset(component: DetectedComponent): boolean {
  if (component.type !== "asset" || component.subType !== "api") {
    return false;
  }

  const name = (component.name || "").trim();
  if (!name) return false;

  const lower = name.toLowerCase();

  if (lower === "route handler") {
    return true;
  }

  if (lower.startsWith("nest_controller")) {
    return true;
  }

  if (isHttpRouteLabel(lower)) {
    return true;
  }

  return false;
}

/**
 * Outbound HTTP client calls to absolute URLs (e.g. fetch("https://api.vendor/..."))
 * classified as api assets — not the project's own HTTP API surface.
 */
export function isOutboundExternalHttpApiAsset(
  component: DetectedComponent,
): boolean {
  if (component.type !== "asset" || component.subType !== "api") {
    return false;
  }

  const url =
    typeof component.properties?.url === "string"
      ? component.properties.url.trim()
      : "";
  if (!/^https?:\/\//i.test(url)) {
    return false;
  }

  const fw = component.properties?.framework;
  if (typeof fw === "string" && fw.trim().length > 0) {
    return false;
  }

  return true;
}

/**
 * Terraform resources from utility providers (names, time sleeps, etc.) are not
 * application entrypoints; they should not win isMainApplication when that is
 * the only "application" subtype asset in a section.
 */
export function isTerraformUtilityInfrastructureAsset(
  component: DetectedComponent,
): boolean {
  const rt = component.properties?.resource_type;
  if (typeof rt !== "string" || !rt.trim()) return false;
  return isTerraformUtilityResourceType(rt);
}

/** Exact Terraform resource types that must never win "main application" in IaC scans. */
/** Frameworks (ids of patterns/routes.rules.yaml) without an application object that holds routes. */
const ROUTE_TABLE_FRAMEWORKS = wordList("detector-signals", "route_table_framework");

const TERRAFORM_STRUCTURAL_RESOURCE_TYPES = wordList("terraform-signals", "structural_resource_type");

const TERRAFORM_STRUCTURAL_RESOURCE_PREFIXES = [
  "aws_iam_",
  "aws_default_",
] as const;

/**
 * Networking / IAM / orchestration / data-plane stores from Terraform should not
 * become the product "main app" when no real service code exists — use the injected
 * placeholder instead.
 */
export function isTerraformStructuralInfrastructureAsset(
  component: DetectedComponent,
): boolean {
  const rt = component.properties?.resource_type;
  if (typeof rt !== "string" || !rt.trim()) return false;
  const t = rt.trim().toLowerCase();
  if (TERRAFORM_STRUCTURAL_RESOURCE_TYPES.has(t)) return true;
  return TERRAFORM_STRUCTURAL_RESOURCE_PREFIXES.some((p) => t.startsWith(p));
}

/**
 * Terraform resource/data blocks in the diagram are infrastructure, not the
 * product application hub (e.g. `kubernetes_deployment.*`, `aws_s3_bucket.*`).
 */
export function isTerraformGraphResourceAsset(
  component: DetectedComponent,
): boolean {
  if (component.type !== "asset") return false;
  const addr = component.properties?.terraform_address;
  if (typeof addr !== "string" || !addr.trim()) return false;
  return !addr.trim().startsWith("provider.");
}

/**
 * `module.vpc` / `module.frontend` call shells: not the product application.
 */
export function isTerraformModuleCallShellAsset(
  component: DetectedComponent,
): boolean {
  if (component.type !== "asset") return false;
  const addr = component.properties?.terraform_address;
  if (typeof addr !== "string" || !addr.trim() || !addr.startsWith("module.")) {
    return false;
  }
  const rt = component.properties?.resource_type;
  if (typeof rt === "string" && rt.trim() && rt.trim() !== "unknown") {
    return false;
  }
  return true;
}

export function isExcludedFromMainApplicationHub(
  component: DetectedComponent,
): boolean {
  return (
    isSingleRouteApiAsset(component) ||
    // One controller or resource is a part of the application, not the application (components round 1).
    isApiGroupComponent(component) ||
    isOutboundExternalHttpApiAsset(component) ||
    isTerraformGraphResourceAsset(component) ||
    isTerraformUtilityInfrastructureAsset(component) ||
    isTerraformStructuralInfrastructureAsset(component) ||
    isTerraformModuleCallShellAsset(component)
  );
}

/**
 * APIs that hold only the routes that no controller claims, in a section whose controllers have more
 * routes. Such a rest is a part of the application, not the application (a page component among fifty
 * controller routes). This holds only for frameworks without an application object: in Express or Flask,
 * the routes outside a router are on the application itself.
 */
export function routesBesideControllers(components: DetectedComponent[]): ReadonlySet<DetectedComponent> {
  const routes = (component: DetectedComponent): number => component.detectedFrom.filter((ref) => ref.pattern === "express_route").length;
  const sectionOf = (component: DetectedComponent): string => String(component.properties?.section_id ?? "");
  const inControllers = new Map<string, number>();
  for (const component of components) {
    if (!isApiGroupComponent(component)) continue;
    inControllers.set(sectionOf(component), (inControllers.get(sectionOf(component)) ?? 0) + routes(component));
  }
  const rest = new Set<DetectedComponent>();
  for (const component of components) {
    if (component.type !== "asset" || component.subType !== "api" || isApiGroupComponent(component)) continue;
    if (!ROUTE_TABLE_FRAMEWORKS.has(String(component.properties?.framework ?? ""))) continue;
    const own = routes(component);
    if (own === 0 || own !== component.detectedFrom.length) continue;
    if ((inControllers.get(sectionOf(component)) ?? 0) > own) rest.add(component);
  }
  return rest;
}

function getFrameworkPriorityForMainSelection(
  component: DetectedComponent,
): number {
  const value = component.properties.framework;
  const frameworks: string[] = [];

  if (typeof value === "string") {
    frameworks.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) {
      if (typeof v === "string") {
        frameworks.push(v);
      }
    }
  }

  if (frameworks.length === 0) return 100;

  let best = 100;
  for (const raw of frameworks) {
    const fw = raw.toLowerCase();
    if (PREFERRED_WEB_APP_FRAMEWORKS.has(fw)) {
      best = Math.min(best, 0);
    } else if (SERVER_FRAMEWORK_HINTS.has(fw)) {
      best = Math.min(best, 1);
    } else {
      best = Math.min(best, 2);
    }
  }

  return best;
}

/**
 * Index of the asset that should be the main application hub, or -1 if none.
 * Uses the same rules as enhanceComponents (subtype allowlist, exclusions, then
 * framework priority).
 */
export function pickMainApplicationAssetIndex(
  components: DetectedComponent[],
): number {
  const { mainAppSubtypes } = loadPropertyDetectionConfig().enhance;

  const candidates: { index: number; frameworkPriority: number }[] = [];
  const beside = routesBesideControllers(components);

  for (let i = 0; i < components.length; i++) {
    const c = components[i];
    if (
      c.type === "asset" &&
      c.subType !== undefined &&
      mainAppSubtypes.has(c.subType) &&
      !isExcludedFromMainApplicationHub(c) &&
      !beside.has(c)
    ) {
      candidates.push({
        index: i,
        frameworkPriority: getFrameworkPriorityForMainSelection(c),
      });
    }
  }

  if (candidates.length === 0) {
    return -1;
  }

  candidates.sort((a, b) => {
    if (a.frameworkPriority !== b.frameworkPriority) {
      return a.frameworkPriority - b.frameworkPriority;
    }
    return a.index - b.index;
  });

  return candidates[0].index;
}
