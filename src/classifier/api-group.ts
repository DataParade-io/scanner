import type { RawFinding } from "../core/types/detection";
import type { DetectedComponent } from "../core/types/component";

/**
 * One API component per controller or resource (components round 1).
 *
 * A route detector that knows which controller, resource or service class a route belongs to
 * adds two properties to its `express_route` finding: `apiGroup`, a stable lower-case key, and
 * `apiGroupName`, the display name. The classifier makes one component of the findings that
 * share a key. This module is the whole grouping mechanism; what a controller is, for each
 * framework, is decided by the detectors and their rule packs (patterns/routes.rules.yaml).
 */
export const API_GROUP_PROPERTY = "apiGroup";
export const API_GROUP_NAME_PROPERTY = "apiGroupName";

export interface ApiGroup {
  key: string;
  name: string;
}

function isUpper(ch: string): boolean {
  return ch >= "A" && ch <= "Z";
}

function isLower(ch: string): boolean {
  return ch >= "a" && ch <= "z";
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

/**
 * Words of a controller path or class name: `admin/site_settings` gives Admin, Site, Settings;
 * `GroupRepositoryInterface` gives Group, Repository, Interface. A run of capitals stays one word.
 */
export function wordsOfName(raw: string): string[] {
  const words: string[] = [];
  let current = "";
  const flush = (): void => {
    if (current) words.push(current);
    current = "";
  };
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (!isUpper(ch) && !isLower(ch) && !isDigit(ch)) {
      flush();
      continue;
    }
    const previous = i > 0 ? raw[i - 1]! : "";
    const next = i + 1 < raw.length ? raw[i + 1]! : "";
    const startsHump = isUpper(ch) && (isLower(previous) || isDigit(previous) || (isUpper(previous) && isLower(next)));
    if (startsHump) flush();
    current += ch;
  }
  flush();
  return words;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** `Issues API` for the controller path `issues`, `Admin Site Settings API` for `admin/site_settings`. */
export function apiGroupDisplayName(controllerPath: string, dropSuffixes: readonly string[] = []): string {
  const words = wordsOfName(controllerPath);
  const last = words[words.length - 1];
  if (last !== undefined && dropSuffixes.some((suffix) => suffix.toLowerCase() === last.toLowerCase()) && words.length > 1) {
    words.pop();
  }
  return `${words.map(capitalize).join(" ")} API`;
}

export function apiGroupProperties(group: ApiGroup): Record<string, unknown> {
  return { [API_GROUP_PROPERTY]: group.key, [API_GROUP_NAME_PROPERTY]: group.name };
}

export function apiGroupOfFinding(finding: RawFinding): ApiGroup | undefined {
  const key = finding.properties?.[API_GROUP_PROPERTY];
  const name = finding.properties?.[API_GROUP_NAME_PROPERTY];
  if (typeof key !== "string" || !key.trim() || typeof name !== "string" || !name.trim()) return undefined;
  return { key: key.trim(), name: name.trim() };
}

/** A component made from the routes of one controller or resource. It is not the application hub. */
export function isApiGroupComponent(component: DetectedComponent): boolean {
  const key = component.properties?.[API_GROUP_PROPERTY];
  return component.type === "asset" && component.subType === "api" && typeof key === "string" && key.trim().length > 0;
}
