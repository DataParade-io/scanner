import type { FileInfo } from "../../core/types/file";
import { signalHits } from "./detector-signals";
import {
  isReservedPlaceholderHost,
  normalizeOrganizationDomains,
  registrableDomainOf,
} from "../../classifier/external-url-third-party";
import { loadThirdPartyDetectionConfig, platformOfHost } from "../../config/third-party-detection-config";
import { normalizeOrganizationName } from "./git-remote-owner";
import { wordList } from "../../rules/word-list";

/**
 * Domains a repository declares as its own (DATAP-818), used as organization domains when
 * none are configured, so a website calling its company's API on another subdomain is a
 * first-party call and not a vendor named after the company.
 *
 * Conservative on purpose. Sources:
 * - `homepage` in a package.json;
 * - site URL settings in env example files and source code: `SITE_URL`, `APP_URL`,
 *   `WEBSITE_URL`, `PUBLIC_URL`, `CANONICAL_URL`, `FRONTEND_URL` (with `NEXT_PUBLIC_`,
 *   `VITE_`, `REACT_APP_`, `PUBLIC_` prefixes), assigned a literal https URL.
 * Never: code and package hosts (github.com ...), shared hosting platforms (*.run.app ...),
 * placeholder and local hosts, and hosts of catalog vendors. `BASE_URL`/`API_URL` are not
 * read: they usually hold a vendor's API. README links and CNAME files are not ingested.
 */
const NEVER_OWN = wordList("url-signals", "never_own_domain");

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function isCatalogVendorHost(host: string): boolean {
  return loadThirdPartyDetectionConfig().services.some((svc) =>
    svc.urlHostPatterns.some((p) => {
      const lower = p.toLowerCase();
      const pattern = lower.startsWith(".") ? lower.slice(1) : lower;
      return host === pattern || host.endsWith(`.${pattern}`);
    }),
  );
}

export function collectRepoDeclaredDomains(files: readonly FileInfo[]): string[] {
  const hosts = new Set<string>();
  for (const file of files) {
    const base = file.path.split("/").pop() ?? "";
    const content = file.content ?? "";
    if (base === "package.json") {
      try {
        const homepage = (JSON.parse(content) as { homepage?: unknown }).homepage;
        if (typeof homepage === "string") {
          const host = hostOf(homepage);
          if (host) hosts.add(host);
        }
      } catch {
        // Not JSON: ignore.
      }
      continue;
    }
    const isEnvExample = file.language === "env" || base.startsWith(".env.");
    const isSource = file.language === "typescript" || file.language === "javascript" || file.language === "python";
    if (!isEnvExample && !isSource) continue;
    if (!content.includes("_URL")) continue;
    for (const m of signalHits(content, "site_url_setting")) {
      const host = m.value ? hostOf(m.value) : undefined;
      if (host) hosts.add(host);
    }
  }
  const domains = new Set<string>();
  for (const host of hosts) {
    if (!host.includes(".") || isReservedPlaceholderHost(host) || platformOfHost(host) || isCatalogVendorHost(host)) continue;
    const domain = registrableDomainOf(host);
    if (NEVER_OWN.has(domain)) continue;
    domains.add(domain);
  }
  return [...domains].sort();
}

/**
 * Names the repository goes by: the name of its git remote and the `name` of a root package.json or
 * composer.json (`@calcom/web` -> `web` is not used; the unscoped root name is). A host whose
 * domain label is one of them, or whose registered domain is a name that has a dot (`cal.com`),
 * is the project's own service.
 */
export function collectRepoOwnNames(files: readonly FileInfo[], gitRemoteRepo?: string): { labels: string[]; domains: string[] } {
  const names = new Set<string>();
  if (gitRemoteRepo) names.add(gitRemoteRepo.toLowerCase());
  for (const file of files) {
    if (file.path !== "package.json" && file.path !== "composer.json") continue;
    try {
      const name = (JSON.parse(file.content ?? "") as { name?: unknown }).name;
      if (typeof name === "string" && !name.startsWith("@")) names.add(name.split("/").pop()!.toLowerCase());
    } catch {
      // Not JSON: ignore.
    }
  }
  const labels = new Set<string>();
  const domains = new Set<string>();
  for (const name of names) {
    const label = normalizeOrganizationName(name);
    if (label.length >= 4) labels.add(label);
    if (name.includes(".") && !NEVER_OWN.has(name)) domains.add(name);
  }
  return { labels: [...labels].sort(), domains: [...domains].sort() };
}

export function organizationDomainsConfiguredOrDeclaredByRepository(
  configuredOrganizationDomains: readonly string[] | undefined,
  files: readonly FileInfo[],
): string[] {
  const normalizedConfiguredDomains = normalizeOrganizationDomains(configuredOrganizationDomains);
  return normalizedConfiguredDomains.length > 0 ? normalizedConfiguredDomains : collectRepoDeclaredDomains(files);
}

/**
 * The `name` of every package.json and composer.json of the scan: the packages the repository
 * itself publishes or links as workspaces (`@calcom/app-store`). An import of one is the project's
 * own code, whatever the name says (`@calcom/app-store/stripepayment` is not Stripe).
 */
export function collectWorkspacePackageNames(files: readonly FileInfo[]): string[] {
  const names = new Set<string>();
  for (const file of files) {
    const base = file.path.split("/").pop() ?? "";
    if (base !== "package.json" && base !== "composer.json") continue;
    try {
      const name = (JSON.parse(file.content ?? "") as { name?: unknown }).name;
      if (typeof name === "string" && name.length > 0) names.add(name.toLowerCase());
    } catch {
      // Not JSON: ignore.
    }
  }
  return [...names].sort();
}

const NAMESPACE_KEYWORDS: readonly string[] = ["namespace ", "package "];

function isNamespaceNameCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 46;
}

/** The namespaces and packages the C#, Java and Kotlin files of the scan declare, from their `namespace` and `package` lines. */
export function collectRepoDeclaredNamespaces(files: readonly FileInfo[]): string[] {
  const namespaces = new Set<string>();
  for (const file of files) {
    if (file.language !== "csharp" && file.language !== "java" && file.language !== "kotlin") continue;
    for (const line of (file.content ?? "").split("\n")) {
      const text = line.trimStart();
      const keyword = NAMESPACE_KEYWORDS.find((candidate) => text.startsWith(candidate));
      if (!keyword) continue;
      let end = keyword.length;
      while (end < text.length && isNamespaceNameCharacter(text[end]!)) end += 1;
      const name = text.slice(keyword.length, end);
      if (name.includes(".")) namespaces.add(name.toLowerCase());
    }
  }
  return [...namespaces];
}
