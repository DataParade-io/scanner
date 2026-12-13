/**
 * Outbound calls to host literals (DATAP-1031).
 *
 * The client detectors name a vendor when the call goes through a client library that a pack
 * lists, and the TypeScript and Python resolvers follow constants for the calls they know. This
 * detector covers the rest in every language: a request call that takes a literal URL, a literal
 * URL that a client of the file is configured with (`BASE_URL`, `base_uri`, `apiUrl`), and a
 * literal mail server host.
 *
 * What counts as such a literal, and what does not (comments, documentation and licence links,
 * schema namespaces, code hosting links, generated and vendored files), is in
 * patterns/external-hosts.rules.yaml. This file only applies the rules. The vendor name comes from
 * the registered domain of the host: the catalog (third-party-services and third-party-routes
 * packs) names a host it knows, and any other host is named after its domain. First-party hosts
 * (organization domains, the domains the repository declares, local and placeholder hosts) report
 * nothing.
 */

import type { RawFinding } from "../../core/types/detection";
import { registrableDomainOf } from "../../classifier/external-url-third-party";
import { ruleIdField } from "../../rules/provenance";
import { getRuleEngine } from "../../rules";
import type { UnifiedPatternConfig } from "../config";
import type { PatternContext } from "../engine";
import { createLocationFromLine } from "./helpers";
import { DestinationRouter, remoteServiceName, remoteServiceProperties } from "./python-outbound-http";

type HostRoles = "request_call" | "endpoint_binding" | "mail_host";

interface HostHit {
  line: number;
  role: HostRoles;
  /** Scheme and host, then the static start of the path. */
  url: string;
  path: string;
  /** The name an endpoint binding binds. */
  name?: string;
  ruleId: string;
  confidence: number;
}

const CONFIDENCE: Record<HostRoles, number> = { request_call: 0.8, endpoint_binding: 0.75, mail_host: 0.7 };
const URL_SEPARATOR = "://";
const URL_ROLES: ReadonlySet<string> = new Set(["request_call", "endpoint_binding"]);
const NOT_A_CALL_ROLES: ReadonlySet<string> = new Set(["comment_line", "non_call_line"]);

const routers = new WeakMap<UnifiedPatternConfig, DestinationRouter>();

function routerFor(config: UnifiedPatternConfig): DestinationRouter {
  let router = routers.get(config);
  if (!router) {
    router = new DestinationRouter(config, []);
    routers.set(config, router);
  }
  return router;
}

interface FileHits {
  content: string;
  hits: HostHit[];
}

const fileCache = new Map<string, FileHits>();

function isIdentifierChar(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

/**
 * A URL bound to a name reaches a call when the name is used again in the file, or when the name
 * configures the base address of a client library (a rule). A default that nothing reads does not.
 */
function bindingIsUsed(
  lines: readonly string[],
  hit: HostHit,
  pack: { matchString(text: string, opts: { filter: (rule: { outcome: { role: string } }) => boolean }): unknown[] },
): boolean {
  const name = hit.name ?? "";
  if (pack.matchString(name, { filter: (rule) => rule.outcome.role === "client_config_name" }).length > 0) return true;
  let identifier = name.split(".").pop() ?? "";
  while (identifier.startsWith("@") || identifier.startsWith("$")) identifier = identifier.slice(1);
  if (identifier.length === 0) return true;
  return lines.some((line, index) => {
    if (index === hit.line - 1) return false;
    for (let at = line.indexOf(identifier); at !== -1; at = line.indexOf(identifier, at + 1)) {
      const before = at === 0 ? 0 : line.charCodeAt(at - 1);
      const after = at + identifier.length >= line.length ? 0 : line.charCodeAt(at + identifier.length);
      if (!isIdentifierChar(before) && !isIdentifierChar(after)) return true;
    }
    return false;
  });
}

const DOCSTRING_QUOTES: readonly string[] = ['"""', "'''"];

/**
 * The lines of a Python file inside a docstring: a triple-quoted string that starts a line, as a
 * statement of its own. It documents the code, so a URL in an example in it is not a call.
 */
function pythonDocstringLines(lines: readonly string[]): Set<number> {
  const inside = new Set<number>();
  let open: string | undefined;
  lines.forEach((line, index) => {
    const text = line.trim();
    let from = 0;
    if (open === undefined) {
      const bare = text.startsWith("r") || text.startsWith("R") ? text.slice(1) : text;
      const quote = DOCSTRING_QUOTES.find((candidate) => bare.startsWith(candidate));
      if (!quote) return;
      open = quote;
      from = text.length - bare.length + quote.length;
    }
    inside.add(index + 1);
    if (text.indexOf(open, from) !== -1) open = undefined;
  });
  return inside;
}

/** The host literals of a file that reach an outbound call, by line. Cached: every analyzer pass asks again. */
function hostHitsOf(ctx: PatternContext, content: string): HostHit[] {
  const key = `${ctx.language}\u0000${ctx.file.path}\u0000${content.length}`;
  const cached = fileCache.get(key);
  if (cached && cached.content === content) return cached.hits;

  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const language = ctx.language;
  const path = ctx.file.path;
  const hits: HostHit[] = [];
  if (pack.matchString(path, { filter: (rule) => rule.outcome.role === "non_source_path" }).length === 0) {
    const lines = content.split("\n");
    const urlLines: number[] = [];
    lines.forEach((line, index) => {
      if (line.includes(URL_SEPARATOR)) urlLines.push(index);
    });
    const candidates = [
      ...pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => URL_ROLES.has(rule.outcome.role) }),
      ...pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "mail_host" }),
    ];
    // Comments, documentation links, licences and namespaces are read only where a candidate is.
    const notCalls = new Set(
      pack
        .matchLines(
          { path, lines },
          { language, indexes: new Set(candidates.map((m) => m.evidence.startLine - 1)), filter: (rule) => NOT_A_CALL_ROLES.has(rule.outcome.role) },
        )
        .map((m) => m.evidence.startLine),
    );
    if (language === "python") for (const line of pythonDocstringLines(lines)) notCalls.add(line);
    let fileCalls: boolean | undefined;
    const makesRequests = (): boolean => {
      fileCalls ??= pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "request_shape" }).length > 0;
      return fileCalls;
    };
    const bindingHosts = new Set<string>();
    const bindings: HostHit[] = [];
    for (const match of candidates) {
      const outcome = match.outcome;
      if (outcome.role !== "request_call" && outcome.role !== "endpoint_binding" && outcome.role !== "mail_host") continue;
      if (notCalls.has(match.evidence.startLine)) continue;
      const base = { line: match.evidence.startLine, role: outcome.role, ruleId: match.ruleId, confidence: CONFIDENCE[outcome.role] };
      if (outcome.role === "mail_host") {
        hits.push({ ...base, url: `https://${outcome.host}`, path: "" });
        continue;
      }
      const hit: HostHit = { ...base, url: outcome.url, path: outcome.path, ...(outcome.role === "endpoint_binding" ? { name: outcome.name } : {}) };
      if (outcome.role === "request_call") hits.push(hit);
      else if (bindingIsUsed(lines, hit, pack)) {
        bindingHosts.add(outcome.url.toLowerCase());
        bindings.push(hit);
      }
    }
    // A file that binds many hosts is a list of links (partners, footer links), not integrations.
    if (bindings.length > 0 && bindingHosts.size <= pack.settings.max_binding_hosts_per_file && makesRequests()) hits.push(...bindings);
  }
  if (fileCache.size > 128) fileCache.clear();
  fileCache.set(key, { content, hits });
  return hits;
}

/** Languages whose own detectors follow a URL from its definition to the call: they report the call, not the definition. */
const RESOLVING_LANGUAGES: ReadonlySet<string> = new Set(["typescript", "javascript", "python"]);

function reportedHosts(existing: readonly RawFinding[], filePath: string): Set<string> {
  const hosts = new Set<string>();
  for (const f of existing) {
    if (f.pattern !== "external_api_call" || f.location.filePath !== filePath) continue;
    const props = f.properties ?? {};
    const host = typeof props.host === "string" ? props.host : typeof props.url === "string" ? hostOf(props.url) : "";
    if (host) hosts.add(host.toLowerCase());
  }
  return hosts;
}

function coveredBy(existing: readonly RawFinding[], filePath: string, line: number): boolean {
  return existing.some(
    (f) =>
      f.pattern === "external_api_call" &&
      f.location.filePath === filePath &&
      line >= f.location.startLine &&
      line <= f.location.endLine &&
      (typeof f.properties?.serviceName === "string" || typeof f.properties?.url === "string"),
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isNonVendorHost(host: string): boolean {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  return pack.matchString(host, { filter: (rule) => rule.outcome.role === "non_vendor_host" }).length > 0;
}

export function detectExternalHostLiterals(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
  existing: readonly RawFinding[],
): RawFinding[] {
  const isScript = ctx.language === "typescript" || ctx.language === "javascript";
  if (isScript && !ctx.includeThirdPartyHttpLinePatterns) return [];
  const content = ctx.strippedContent ?? ctx.file.content ?? "";
  if (!content.includes("http") && !content.includes("smtp") && !content.includes("imap") && !content.includes("pop3")) return [];

  const hits = hostHitsOf(ctx, content);
  if (hits.length === 0) return [];
  const router = routerFor(config);
  const lines = content.split("\n");
  const findings: RawFinding[] = [];
  const seen = new Set<string>();
  const alreadyReported = RESOLVING_LANGUAGES.has(ctx.language) ? reportedHosts(existing, ctx.file.path) : new Set<string>();
  for (const hit of hits) {
    if (coveredBy(existing, ctx.file.path, hit.line)) continue;
    if (alreadyReported.has(hostOf(hit.url))) continue;
    if (isNonVendorHost(hostOf(hit.url))) continue;
    const routed = router.route(`${hit.url}${hit.path}`, ctx.file.path.toLowerCase(), true);
    if (routed === "unknown") continue;
    const location = createLocationFromLine(ctx.file, hit.line, lines[hit.line - 1]?.trim());
    if ("remote" in routed) {
      if (routed.remote.firstParty) continue;
      const key = `remote:${routed.remote.host}:${hit.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        pattern: "external_api_call",
        name: remoteServiceName(routed.remote),
        confidence: hit.confidence,
        location,
        ...ruleIdField(hit.ruleId, routed.ruleIds),
        properties: remoteServiceProperties(routed.remote, hit.url, {}),
      });
      continue;
    }
    const key = `${routed.serviceName}:${hit.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const host = hostOf(hit.url);
    findings.push({
      pattern: "external_api_call",
      name: routed.serviceName,
      confidence: hit.confidence,
      location,
      ...ruleIdField(hit.ruleId, routed.ruleIds),
      properties: {
        serviceName: routed.serviceName,
        url: hit.url,
        host,
        registeredDomain: registrableDomainOf(host),
        hostSource: hit.role,
        ...(routed.subType ? { thirdPartySubType: routed.subType } : {}),
      },
    });
  }
  return findings;
}
