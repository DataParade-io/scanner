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
import { loadThirdPartyDetectionConfig } from "../../config/third-party-detection-config";
import { ruleIdField } from "../../rules/provenance";
import { getRuleEngine } from "../../rules";
import { signalsOf } from "../../data-flow/rule-signals";
import type { UnifiedPatternConfig } from "../config";
import type { PatternContext } from "../engine";
import { createLocationFromLine } from "./helpers";
import { DestinationRouter, remoteServiceName, remoteServiceProperties } from "./python-outbound-http";
import { configUrlValues, normalizeConfigKey, settingsHostDefaults } from "./config-url-values";
import { detectGatewayModelProviders } from "./gateway-models";
import { detectConfigDrivers } from "./config-drivers";
import { clientAttributeHits, soapClientUseHits, type HopHit } from "./host-hops";
import { pythonModuleIndexGeneration, repoUrlConstantFiles } from "./source-module-index";

type HostRoles = "request_call" | "endpoint_binding" | "mail_host" | "oembed_endpoint" | "template_resource" | "dynamic_url";

interface HostHit {
  line: number;
  role: HostRoles;
  /** Scheme and host, then the static start of the path. */
  url: string;
  path: string;
  /** The name an endpoint binding binds. */
  name?: string;
  /** Reported only when the catalog names the host (no name derived from the domain). */
  catalogOnly?: boolean;
  ruleId: string;
  confidence: number;
}

const CONFIDENCE: Record<HostRoles, number> = { request_call: 0.8, endpoint_binding: 0.75, mail_host: 0.7, oembed_endpoint: 0.75, template_resource: 0.75, dynamic_url: 0.65 };
const URL_SEPARATOR = "://";
const MAIL_PROTOCOLS: readonly string[] = ["smtp", "imap", "pop3"];
const URL_ROLES: ReadonlySet<string> = new Set(["request_call", "endpoint_binding", "bare_literal", "oembed_endpoint"]);
/** Roles of a URL with a run-time part: a call that takes it, or code about a picture that builds it. */
const DYNAMIC_URL_ROLES: ReadonlySet<string> = new Set(["dynamic_call_arg", "dynamic_resource"]);
/** How far above a bare URL literal the method that returns it can start. */
const METHOD_LOOKBACK_LINES = 12;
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
  /** Every literal URL that a name binds (`BaseApiUrl => "https://..."`), used or not, requests in the file or not. */
  declared: HostHit[];
  /** True when the file has an HTTP client call. Read lazily: most files never ask. */
  makesRequests: () => boolean;
}

const fileCache = new Map<string, FileHits>();

function isIdentifierChar(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isClientConfigName(
  name: string,
  pack: { matchString(text: string, opts: { filter: (rule: { outcome: { role: string } }) => boolean }): unknown[] },
): boolean {
  return pack.matchString(name, { filter: (rule) => rule.outcome.role === "client_config_name" }).length > 0;
}

/** A method the HTTP client framework itself calls for a base address: the file needs no request call of its own. */
function isClientBaseMethod(
  name: string,
  pack: { matchString(text: string, opts: { filter: (rule: { outcome: { role: string } }) => boolean }): unknown[] },
): boolean {
  return pack.matchString(name, { filter: (rule) => rule.outcome.role === "client_base_method" }).length > 0;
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
  if (isClientConfigName(name, pack) || isClientBaseMethod(name, pack)) return true;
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

/**
 * The name of the method whose body ends with a lone URL literal: the nearest method definition
 * above it, within a few lines (blank lines and a lone opening brace skipped), when it is named like an address.
 */
function endpointMethodAbove(
  lines: readonly string[],
  literalLine: number,
  pack: { matchString(text: string, opts: { filter: (rule: { outcome: { role: string } }) => boolean }): Array<{ outcome: Record<string, unknown> }> },
): string | undefined {
  let looked = 0;
  for (let index = literalLine - 2; index >= 0 && looked < METHOD_LOOKBACK_LINES; index -= 1) {
    const text = lines[index].trim();
    if (text === "" || text === "{") continue;
    looked += 1;
    const [named] = pack.matchString(text, { filter: (rule) => rule.outcome.role === "endpoint_method" });
    if (named && typeof named.outcome.name === "string") return named.outcome.name;
    // The nearest method definition owns the literal; when it is not named like an address, there is no binding.
    if (pack.matchString(text, { filter: (rule) => rule.outcome.role === "method_definition" }).length > 0) return undefined;
  }
  return undefined;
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

function hostPack() {
  return getRuleEngine().pack("external-hosts", "external_host");
}
type HostPack = ReturnType<typeof hostPack>;

/**
 * The hosts that a markup template loads: script and frame tags, stylesheet and preconnect links, font-face rules, and the
 * URL strings inside an inline snippet loader (an analytics tag). Comment lines are left out; the other not-a-call lines
 * (image and font files, link tags) are exactly what a template loads, so they are not.
 */
function templateHits(path: string, language: string, lines: readonly string[], pack: HostPack): HostHit[] {
  const urlLines: number[] = [];
  lines.forEach((line, index) => {
    if (line.includes(URL_SEPARATOR)) urlLines.push(index);
  });
  if (urlLines.length === 0) return [];
  const hit = (match: { evidence: { startLine: number }; ruleId: string; outcome: Record<string, unknown> }): HostHit => ({
    line: match.evidence.startLine,
    role: "template_resource",
    ruleId: match.ruleId,
    confidence: CONFIDENCE.template_resource,
    url: String(match.outcome.url),
    path: String(match.outcome.path ?? ""),
  });
  const tagged = pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => rule.outcome.role === "template_resource" });
  const hits: HostHit[] = tagged.map((match) => hit(match as never));

  // Inline script blocks that load another script: every URL string in them is a script that the page fetches.
  const roleLines = (role: string): number[] =>
    pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === role }).map((match) => match.evidence.startLine);
  const opens = roleLines("inline_script_open");
  if (opens.length > 0) {
    const closes = roleLines("inline_script_close");
    const markers = roleLines("snippet_loader_marker");
    const urls = pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => rule.outcome.role === "snippet_loader_url" });
    for (const open of opens) {
      const close = closes.find((line) => line > open) ?? lines.length;
      if (!markers.some((line) => line > open && line < close)) continue;
      for (const match of urls) {
        if (match.evidence.startLine <= open || match.evidence.startLine >= close) continue;
        hits.push({ ...hit(match as never), role: "template_resource" });
      }
    }
  }
  return hits;
}

/** The last name of a property path, without a sigil: `_ecbSettings.EcbLink` is `EcbLink`, `$url` is `url`. */
function lastNameOf(expression: string): string {
  let name = expression;
  for (const separator of ["->", "::", "."]) {
    const at = name.lastIndexOf(separator);
    if (at !== -1) name = name.slice(at + separator.length);
  }
  while (name.startsWith("$") || name.startsWith("@")) name = name.slice(1);
  return name;
}

/** The names that request calls of the file take as their first argument. */
function requestArgumentNames(path: string, language: string, lines: readonly string[], pack: HostPack): Set<string> {
  const names = new Set<string>();
  for (const match of pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "request_argument" })) {
    if (match.outcome.role === "request_argument") names.add(lastNameOf(match.outcome.expr));
  }
  return names;
}

/**
 * A literal URL bound to a name that a request call of the same file takes as its argument (`EcbLink = "https://..."` and
 * `GetStreamAsync(settings.EcbLink)`, `$url = 'http://...'` and `wp_remote_post( $url )`) is the address that the call requests.
 * Only for the languages whose own detectors do not follow constants (the rule says which).
 */
function namedLiteralHits(path: string, language: string, lines: readonly string[], urlLines: readonly number[], pack: HostPack, calls: boolean): HostHit[] {
  if (!calls) return [];
  const literals = pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => rule.outcome.role === "named_literal" });
  if (literals.length === 0) return [];
  const taken = requestArgumentNames(path, language, lines, pack);
  const hits: HostHit[] = [];
  for (const match of literals) {
    const outcome = match.outcome;
    if (outcome.role !== "named_literal" || !taken.has(lastNameOf(outcome.name))) continue;
    const line = lines[match.evidence.startLine - 1] ?? "";
    if (pack.matchString(line, { filter: (rule) => rule.outcome.role === "comment_line" || rule.outcome.role === "link_line" }).length > 0) continue;
    hits.push({
      line: match.evidence.startLine,
      role: "endpoint_binding",
      ruleId: match.ruleId,
      confidence: CONFIDENCE.endpoint_binding,
      url: outcome.url,
      path: outcome.path,
      name: outcome.name,
    });
  }
  // A file that binds many hosts is a list of links, not integrations.
  return new Set(hits.map((hit) => hit.url.toLowerCase())).size <= pack.settings.max_binding_hosts_per_file ? hits : [];
}

/**
 * A request call whose URL has a placeholder as its whole host (`HTTParty.get("https://#{@domain}/api/v2#{path}")` in a file that
 * names one fixed domain as a host suffix (`"#{name}.freshdesk.com"`, `\.freshdesk\.com\z`): the domain is the host.
 */
function dynamicHostHits(path: string, language: string, lines: readonly string[], urlLines: readonly number[], pack: HostPack): HostHit[] {
  const calls = pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => rule.outcome.role === "dynamic_host_call" });
  if (calls.length === 0) return [];
  const domains = new Set<string>();
  for (const match of pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "host_suffix" })) {
    if (match.outcome.role !== "host_suffix") continue;
    const text = lines[match.evidence.startLine - 1] ?? "";
    if (pack.matchString(text, { filter: (rule) => rule.outcome.role === "comment_line" }).length > 0) continue;
    domains.add(match.outcome.host.split("\\").join("").toLowerCase());
  }
  if (domains.size !== 1) return [];
  const [domain] = [...domains];
  return calls.map((match) => ({
    line: match.evidence.startLine,
    role: "request_call" as const,
    ruleId: match.ruleId,
    confidence: CONFIDENCE.request_call,
    url: `https://${domain}`,
    path: "",
  }));
}

/**
 * A literal URL on a public CDN in a script or component file (a JSX `src="https://cdn.jsdelivr.net/..."`, a property that holds a
 * script URL) is a script, a stylesheet or a font that the visitor's browser loads. Comments and links are left out; a `<link>` tag is
 * a stylesheet or a preconnect and is not a link to a page. The same holds for a literal on the host of a hosted edition of a
 * self-hostable product (`self-hostable-services` pack), in any file that reads its settings.
 */
function cdnLiteralHits(path: string, language: string, lines: readonly string[], urlLines: readonly number[], pack: HostPack): HostHit[] {
  const hits: HostHit[] = [];
  for (const match of pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => rule.outcome.role === "url_literal" })) {
    const outcome = match.outcome;
    if (outcome.role !== "url_literal") continue;
    const literalHost = hostOf(outcome.url);
    // The host of a hosted edition of a self-hostable product (Elastic Cloud) is a vendor wherever the literal stands: no self-hosted server has that name.
    if (!matchesRole(literalHost, "public_cdn_host") && !signalsOf("self-hostable-services").has(literalHost, "hosted_endpoint")) continue;
    const line = lines[match.evidence.startLine - 1] ?? "";
    if (pack.matchString(line, { filter: (rule) => rule.outcome.role === "comment_line" }).length > 0) continue;
    // A line that holds only the URL is an item of a list of links (the import rules read the module imported from a URL).
    if (pack.matchString(line, { filter: (rule) => rule.outcome.role === "bare_literal" }).length > 0) continue;
    if (!line.includes("<link") && pack.matchString(line, { filter: (rule) => rule.outcome.role === "link_line" }).length > 0) continue;
    hits.push({ line: match.evidence.startLine, role: "template_resource", ruleId: match.ruleId, confidence: CONFIDENCE.template_resource, url: outcome.url, path: outcome.path });
  }
  return hits;
}

/** The host literals of a file that reach an outbound call, by line. Cached: every analyzer pass asks again. */
function hostHitsOf(path: string, language: string, content: string): FileHits {
  const key = `${language}\u0000${path}\u0000${content.length}`;
  const cached = fileCache.get(key);
  if (cached && cached.content === content) return cached;

  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const hits: HostHit[] = [];
  const declared: HostHit[] = [];
  let fileCalls: boolean | undefined;
  let linesOfFile: string[] = [];
  const makesRequests = (): boolean => {
    fileCalls ??= pack.matchLines({ path, lines: linesOfFile }, { language, filter: (rule) => rule.outcome.role === "request_shape" }).length > 0;
    return fileCalls;
  };
  const nonSource = pack.matchString(path, { filter: (rule) => rule.outcome.role === "non_source_path" }).length > 0;
  // An installer or a seed file holds the default settings of the application: its bindings are known to the code that reads
  // the same name, but the file calls no one itself.
  const defaultsOnly = nonSource && pack.matchString(path, { filter: (rule) => rule.outcome.role === "settings_default_path" }).length > 0;
  if (!nonSource || defaultsOnly) {
    const lines = content.split("\n");
    linesOfFile = lines;
    const urlLines: number[] = [];
    lines.forEach((line, index) => {
      if (line.includes(URL_SEPARATOR)) urlLines.push(index);
    });
    if (
      pack.matchString(path, { filter: (rule) => rule.outcome.role === "template_path" }).length > 0 &&
      pack.matchString(path, { filter: (rule) => rule.outcome.role === "email_template_path" }).length === 0
    ) {
      const commentLines = new Set(
        pack.matchLines({ path, lines }, { language: "template", indexes: urlLines, filter: (rule) => rule.outcome.role === "comment_line" }).map((m) => m.evidence.startLine),
      );
      const found = templateHits(path, language, lines, pack).filter((candidate) => !commentLines.has(candidate.line));
      const distinct = new Set(found.map((candidate) => candidate.url.toLowerCase()));
      if (distinct.size <= pack.settings.max_template_hosts_per_file) hits.push(...found);
    }
    const candidates = [
      ...pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => URL_ROLES.has(rule.outcome.role) || DYNAMIC_URL_ROLES.has(rule.outcome.role) }),
      ...(MAIL_PROTOCOLS.some((protocol) => content.includes(protocol))
        ? pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "mail_host" || rule.outcome.role === "mail_host_literal" })
        : []),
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
    const bindingHosts = new Set<string>();
    const bindings: HostHit[] = [];
    /** Bindings whose name sets the base address of a client library: the client makes the requests, not this file. */
    const configured: HostHit[] = [];
    const providerEndpoints: HostHit[] = [];
    for (const match of candidates) {
      const outcome = match.outcome;
      if (
        outcome.role !== "request_call" &&
        outcome.role !== "endpoint_binding" &&
        outcome.role !== "bare_literal" &&
        outcome.role !== "oembed_endpoint" &&
        outcome.role !== "dynamic_call_arg" &&
        outcome.role !== "dynamic_resource" &&
        outcome.role !== "mail_host" &&
        outcome.role !== "mail_host_literal"
      ) {
        continue;
      }
      if (outcome.role === "dynamic_call_arg" || outcome.role === "dynamic_resource") {
        // A URL with a run-time part that a call takes, or that code about a picture builds. A name that says the line is a picture
        // (the image rule of non-call-line) is what the second role is for, so only comments and links stop it.
        const line = lines[match.evidence.startLine - 1] ?? "";
        if (pack.matchString(line, { filter: (rule) => rule.outcome.role === "link_line" || rule.outcome.role === "comment_line" }).length > 0) continue;
        if (outcome.role === "dynamic_call_arg" && matchesRole(outcome.name, "non_call_function")) continue;
        hits.push({ line: match.evidence.startLine, role: "dynamic_url", ruleId: match.ruleId, confidence: CONFIDENCE.dynamic_url, url: outcome.url, path: outcome.path });
        continue;
      }
      if (notCalls.has(match.evidence.startLine)) continue;
      if (outcome.role === "mail_host_literal") {
        hits.push({ line: match.evidence.startLine, role: "mail_host", ruleId: match.ruleId, confidence: CONFIDENCE.mail_host, url: `https://${outcome.host}`, path: "", catalogOnly: true });
        continue;
      }
      if (outcome.role === "mail_host") {
        hits.push({ line: match.evidence.startLine, role: "mail_host", ruleId: match.ruleId, confidence: CONFIDENCE.mail_host, url: `https://${outcome.host}`, path: "" });
        continue;
      }
      // A lone URL literal binds the name of the method above it, when that method is named like an address.
      const boundName = outcome.role === "bare_literal" ? endpointMethodAbove(lines, match.evidence.startLine, pack) : undefined;
      if (outcome.role === "bare_literal" && boundName === undefined) continue;
      const role: HostRoles = outcome.role === "bare_literal" ? "endpoint_binding" : outcome.role;
      // `const analyticsUrl = env('X_URL', 'https://...')`: the variable is what the rest of the file uses.
      const alias =
        role === "endpoint_binding" ? pack.matchString(lines[match.evidence.startLine - 1] ?? "", { filter: (rule) => rule.outcome.role === "binding_alias" })[0] : undefined;
      const aliasName = alias?.outcome.role === "binding_alias" ? alias.outcome.name : undefined;
      const hit: HostHit = {
        line: match.evidence.startLine,
        role,
        ruleId: match.ruleId,
        confidence: CONFIDENCE[role],
        url: outcome.url,
        path: outcome.path,
        ...(role === "endpoint_binding" ? { name: aliasName ?? boundName ?? (outcome.role === "endpoint_binding" ? outcome.name : "") } : {}),
      };
      if (role === "request_call") hits.push(hit);
      else if (role === "oembed_endpoint") providerEndpoints.push(hit);
      else {
        declared.push(hit);
        if (bindingIsUsed(lines, hit, pack)) {
          bindingHosts.add(outcome.url.toLowerCase());
          (isClientBaseMethod(hit.name ?? "", pack) ? configured : bindings).push(hit);
        }
      }
    }
    // A file that binds many hosts is a list of links (partners, footer links), not integrations.
    if (bindingHosts.size <= pack.settings.max_binding_hosts_per_file) {
      hits.push(...configured);
      if (bindings.length > 0 && makesRequests()) hits.push(...bindings);
    }
    // The provider table of an embed handler lists many hosts by design; the file must make requests to use it.
    if (providerEndpoints.length > 0 && makesRequests()) hits.push(...providerEndpoints);
    if (urlLines.length > 0) {
      hits.push(...namedLiteralHits(path, language, lines, urlLines, pack, makesRequests()));
      hits.push(...dynamicHostHits(path, language, lines, urlLines, pack));
      hits.push(...cdnLiteralHits(path, language, lines, urlLines, pack));
    }
    if (defaultsOnly) {
      hits.length = 0;
      // The one thing an installer default does that reaches a host: embed code with a script tag that the application renders into its pages.
      for (const match of pack.matchLines({ path, lines }, { language, indexes: urlLines, filter: (rule) => rule.outcome.role === "embedded_script" })) {
        if (match.outcome.role !== "embedded_script") continue;
        hits.push({ line: match.evidence.startLine, role: "template_resource", ruleId: match.ruleId, confidence: CONFIDENCE.template_resource, url: match.outcome.url, path: match.outcome.path });
      }
    }
  }
  if (fileCache.size > 128) fileCache.clear();
  const result: FileHits = { content, hits, declared, makesRequests };
  fileCache.set(key, result);
  return result;
}

interface UrlConstant {
  file: string;
  url: string;
  path: string;
  ruleId: string;
}

let urlConstantsCache: { generation: number; byName: Map<string, UrlConstant[]> } | undefined;

/** The shortest name that is taken as one constant of the repository. Shorter names (`url`, `host`) are local variables. */
const MIN_CONSTANT_NAME_LENGTH = 6;

/** A constant is named in capitals (`API_URL`) or in Pascal case (`BaseApiUrl`); a hash key or a local variable (`server_url`) is not one. */
function startsWithCapital(name: string): boolean {
  const first = name.charCodeAt(0);
  return first >= 65 && first <= 90;
}

/**
 * The URL constants of the whole scan, by name: `OmnisendDefaults.BaseApiUrl => "https://api.omnisend.com/v3"` is `BaseApiUrl`.
 * A request file in the same language that uses the name sends requests to that host, though the host literal is in a
 * constants class beside it (C#, Java, Kotlin, PHP, Ruby, Go; the TypeScript and Python detectors follow constants themselves).
 */
function urlConstants(): Map<string, UrlConstant[]> {
  const generation = pythonModuleIndexGeneration();
  if (urlConstantsCache?.generation === generation) return urlConstantsCache.byName;
  const byName = new Map<string, UrlConstant[]>();
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const languages = new Set(pack.settings.url_constant_languages);
  for (const file of repoUrlConstantFiles()) {
    if (!languages.has(file.language)) continue;
    for (const binding of hostHitsOf(file.path, file.language, file.content ?? "").declared) {
      const name = (binding.name ?? "").split(".").pop() ?? "";
      if (name.length < MIN_CONSTANT_NAME_LENGTH || !startsWithCapital(name)) continue;
      const key = `${file.language}\u0000${name}`;
      const list = byName.get(key) ?? [];
      list.push({ file: file.path, url: binding.url, path: binding.path, ruleId: binding.ruleId });
      byName.set(key, list);
    }
  }
  urlConstantsCache = { generation, byName };
  return byName;
}

/** The leading directories that two paths share. */
function sharedDirectories(a: string, b: string): number {
  const left = a.split("/").slice(0, -1);
  const right = b.split("/").slice(0, -1);
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) shared += 1;
  return shared;
}

/** The definitions of a name in the files that share the most directories with the use file, when they share at least two. */
function nearestDefinitions(usePath: string, definitions: readonly UrlConstant[], minimumShared = 2): UrlConstant[] {
  const best = Math.max(...definitions.map((definition) => sharedDirectories(usePath, definition.file)));
  return best < minimumShared ? [] : definitions.filter((definition) => sharedDirectories(usePath, definition.file) === best);
}

/**
 * Hits for the uses of repository URL constants in a file that makes requests. A name counts only when
 * every definition of it names one host, and the definition is in another file (a file reports its own).
 */
function constantUseHits(path: string, language: string, content: string, own: FileHits): HostHit[] {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  if (!pack.settings.url_constant_languages.includes(language)) return [];
  const byName = urlConstants();
  if (byName.size === 0) return [];
  const lines = content.split("\n");
  // A file without a request call still hands a settings constant to a client (`CheckerClient(host=settings.CHECKER_HOST)`).
  const settingsReads = new Map<string, number>();
  const makesRequests = own.makesRequests();
  if (!makesRequests) {
    for (const match of pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "settings_read" })) {
      if (match.outcome.role === "settings_read" && !settingsReads.has(match.outcome.name)) settingsReads.set(match.outcome.name, match.evidence.startLine);
    }
    if (settingsReads.size === 0) return [];
  }
  const uses: HostHit[] = [];
  for (const [key, allDefinitions] of byName) {
    if (!key.startsWith(`${language}\u0000`)) continue;
    let definitions = allDefinitions;
    const name = key.slice(language.length + 1);
    if (!content.includes(name)) continue;
    if (definitions.some((definition) => definition.file === path)) continue;
    let hosts = new Set(definitions.map((definition) => hostOf(definition.url)));
    // A name that several files bind to different hosts is the base address of per-request classes (`BaseUrl` of each API
    // request) when it is a base address name: the request file talks to every one of the classes of its own plugin or
    // package, the definitions that share the longest directory prefix with it.
    let perRequest = false;
    if (hosts.size > 1 && isClientConfigName(name, pack)) {
      const nearest = nearestDefinitions(path, definitions);
      const nearHosts = new Set(nearest.map((definition) => hostOf(definition.url)));
      if (nearest.length > 0 && nearHosts.size <= pack.settings.max_per_request_hosts) {
        definitions = nearest;
        hosts = nearHosts;
        perRequest = true;
      }
    }
    // Two packages bind the same name (`BaseApiUrl` of two plugins): the definition of the package of the file that uses it is the one.
    if (hosts.size > 1 && !perRequest) {
      const samePackage = nearestDefinitions(path, definitions, pack.settings.same_package_directories);
      if (new Set(samePackage.map((definition) => hostOf(definition.url))).size === 1) {
        definitions = samePackage;
        hosts = new Set(samePackage.map((definition) => hostOf(definition.url)));
      }
    }
    if (hosts.size !== 1 && !perRequest) continue;
    const at = makesRequests ? lines.findIndex((line) => usesIdentifier(line, name)) + 1 : (settingsReads.get(name) ?? 0);
    if (at === 0) continue;
    const reported = new Set<string>();
    for (const definition of definitions) {
      const host = hostOf(definition.url);
      if (reported.has(host)) continue;
      reported.add(host);
      uses.push({ line: at, role: "endpoint_binding", url: definition.url, path: definition.path, name, ruleId: definition.ruleId, confidence: CONFIDENCE.endpoint_binding });
    }
  }
  return uses;
}

/**
 * Hits for the reads of configuration keys whose value is a URL (`config('koel.services.lastfm.endpoint')`). The configuration
 * file itself reports nothing; the file that reads the key reports the host, at the line of the read. A key counts only when
 * every definition of it names one host.
 */
function configReadHits(path: string, language: string, content: string): HostHit[] {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  if (pack.matchString(path, { filter: (rule) => rule.outcome.role === "config_value_file" }).length > 0) return [];
  if (!content.includes("config")) return [];
  const values = configUrlValues();
  if (values.size === 0) return [];
  const lines = content.split("\n");
  const reads = pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "config_read" });
  const uses: HostHit[] = [];
  const seen = new Set<string>();
  for (const read of reads) {
    if (read.outcome.role !== "config_read") continue;
    const key = normalizeConfigKey(read.outcome.property ? `${read.outcome.key}.${read.outcome.property}` : read.outcome.key);
    const definitions = values.get(key);
    if (!definitions || seen.has(key)) continue;
    if (new Set(definitions.map((definition) => hostOf(definition.url))).size !== 1) continue;
    seen.add(key);
    const [definition] = definitions;
    uses.push({ line: read.evidence.startLine, role: "endpoint_binding", url: definition.url, path: definition.path, name: read.outcome.key, ruleId: definition.ruleId, confidence: CONFIDENCE.endpoint_binding });
  }
  return uses;
}

/**
 * Hits for the reads of a setting whose default is a bare host, where the read puts the setting in the host position of a
 * URL (`"https://#{SiteSetting.gravatar_base_url}/avatar"`). The settings file reports nothing; the reading file reports
 * the host at the line of the read. A setting counts only when every default of the name is one host.
 */
function settingsHostReadHits(path: string, language: string, content: string): HostHit[] {
  if (!content.includes("etting")) return [];
  const defaults = settingsHostDefaults();
  if (defaults.size === 0) return [];
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const lines = content.split("\n");
  const uses: HostHit[] = [];
  const seen = new Set<string>();
  for (const read of pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "settings_host_read" })) {
    if (read.outcome.role !== "settings_host_read") continue;
    const name = read.outcome.name.toLowerCase();
    const definitions = defaults.get(name);
    if (!definitions || seen.has(name)) continue;
    if (new Set(definitions.map((definition) => hostOf(definition.url))).size !== 1) continue;
    seen.add(name);
    const [definition] = definitions;
    uses.push({ line: read.evidence.startLine, role: "endpoint_binding", url: definition.url, path: "", name: read.outcome.name, ruleId: definition.ruleId, confidence: CONFIDENCE.endpoint_binding });
  }
  return uses;
}

/**
 * A script or frame tag of a view whose `src` is a constant of the repository (`<script src="@PayPalCommerceDefaults.ApplePayScriptUrl">`)
 * loads the host that the constant holds. The constants are the URL constants of the repository in the language of the code behind
 * the view; a name counts only when every definition of it names one host.
 */
function templateConstantHits(path: string, language: string, content: string): HostHit[] {
  if (!content.includes("src=")) return [];
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  if (pack.matchString(path, { filter: (rule) => rule.outcome.role === "template_path" }).length === 0) return [];
  if (pack.matchString(path, { filter: (rule) => rule.outcome.role === "email_template_path" }).length > 0) return [];
  const lines = content.split("\n");
  const hits: HostHit[] = [];
  for (const match of pack.matchLines({ path, lines }, { language, filter: (rule) => rule.outcome.role === "template_constant" })) {
    if (match.outcome.role !== "template_constant") continue;
    const name = match.outcome.name.split(".").pop() ?? "";
    const definition = pack.settings.template_constant_languages.map((codeBehind) => resolveUrlConstant(name, codeBehind)).find((found) => found !== undefined);
    if (!definition) continue;
    hits.push({ line: match.evidence.startLine, role: "template_resource", ruleId: match.ruleId, confidence: CONFIDENCE.template_resource, url: definition.url, path: definition.path, name });
  }
  return hits;
}

/** The URL constant of the repository that a name stands for in a language, when every definition of it names one host. */
function resolveUrlConstant(name: string, language: string): { url: string; path: string; ruleId: string } | undefined {
  const definitions = urlConstants().get(`${language}\u0000${name}`);
  if (!definitions || definitions.length === 0 || new Set(definitions.map((definition) => hostOf(definition.url))).size !== 1) return undefined;
  const [definition] = definitions;
  return { url: definition.url, path: definition.path, ruleId: definition.ruleId };
}

function hopHits(path: string, language: string, content: string, own: FileHits): HostHit[] {
  const toHit = (hop: HopHit): HostHit => ({ line: hop.line, role: "endpoint_binding", url: hop.url, path: hop.path, name: hop.name, ruleId: hop.ruleId, confidence: CONFIDENCE.endpoint_binding });
  const hops: HopHit[] = [...soapClientUseHits(path, language, content)];
  if (own.makesRequests()) hops.push(...clientAttributeHits(path, language, content, resolveUrlConstant));
  return hops.map(toHit);
}

function usesIdentifier(line: string, identifier: string): boolean {
  for (let at = line.indexOf(identifier); at !== -1; at = line.indexOf(identifier, at + 1)) {
    const before = at === 0 ? 0 : line.charCodeAt(at - 1);
    const after = at + identifier.length >= line.length ? 0 : line.charCodeAt(at + identifier.length);
    if (!isIdentifierChar(before) && !isIdentifierChar(after)) return true;
  }
  return false;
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

function matchesRole(text: string, role: string): boolean {
  return getRuleEngine().pack("external-hosts", "external_host").matchString(text, { filter: (rule) => rule.outcome.role === role }).length > 0;
}

/**
 * A host that names no vendor (schemas, licences, documentation), or a code host or registry reached by a link. A code host
 * counts when the name that binds it says it is an API base (`base_api_url = "https://gitlab.com"`) or the path is an API path.
 */
function isNonVendorHost(hit: HostHit): boolean {
  const host = hostOf(hit.url);
  if (matchesRole(host, "non_vendor_host")) return true;
  if (!matchesRole(host, "code_host")) return false;
  return !(matchesRole(hit.name ?? "", "api_base_name") || matchesRole(hit.path, "api_path"));
}

/**
 * The name of a service that the project's maintainers run for every installation, when a request goes to the project's own
 * domain and the host or the path says it is such a service (telemetry, update check, licence, hub). The name is the project's
 * domain label, plus the suffix a host rule gives (`hub`).
 */
function ownServiceName(hit: HostHit): string | undefined {
  const host = hostOf(hit.url);
  if (!host) return undefined;
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  // A literal that a request call takes, or that sets the base address of a client. A default of a setting (`url: ENV.fetch('FRONTEND_URL', 'https://app.example.org')`) is the operator's own host.
  const isCall = hit.role === "request_call" || (hit.role === "endpoint_binding" && isClientConfigName(hit.name ?? "", pack));
  const hostRule = pack.matchString(host, { filter: (rule) => rule.outcome.role === "own_service_host" && (rule.outcome.literal_call !== true || isCall) && (rule.outcome.provider_endpoint !== true || hit.role === "oembed_endpoint") })[0];
  if (!hostRule && !matchesRole(hit.path, "own_service_path")) return undefined;
  if (hostRule?.outcome.role === "own_service_host" && hostRule.outcome.service_name) return hostRule.outcome.service_name;
  const label = (registrableDomainOf(host).split(".")[0] ?? "").split("-").join("_");
  if (!label) return undefined;
  const suffix = hostRule?.outcome.role === "own_service_host" ? hostRule.outcome.suffix : undefined;
  const tld = hostRule?.outcome.role === "own_service_host" && hostRule.outcome.tld_in_name === true ? (registrableDomainOf(host).split(".").pop() ?? "") : "";
  const name = tld ? `${label}_${tld}` : label;
  return suffix ? `${name}_${suffix}` : name;
}

/** The words of a name in lower case: `slackSettings.url` is slack, settings, url; `SLACK_WEBHOOK_URL` is slack, webhook, url. */
function wordsOfName(expression: string): string[] {
  const words: string[] = [];
  let current = "";
  const flush = (): void => {
    if (current !== "") words.push(current.toLowerCase());
    current = "";
  };
  const isUpper = (code: number): boolean => code >= 65 && code <= 90;
  const isLower = (code: number): boolean => code >= 97 && code <= 122;
  const isDigit = (code: number): boolean => code >= 48 && code <= 57;
  for (let index = 0; index < expression.length; index += 1) {
    const code = expression.charCodeAt(index);
    if (!isUpper(code) && !isLower(code) && !isDigit(code)) {
      flush();
      continue;
    }
    if (isUpper(code)) {
      const before = index > 0 ? expression.charCodeAt(index - 1) : 0;
      const after = index + 1 < expression.length ? expression.charCodeAt(index + 1) : 0;
      // A new word starts at a capital that follows a lower case letter or a digit, and at the last capital of a run before a lower case letter.
      if (isLower(before) || isDigit(before) || (isUpper(before) && isLower(after))) flush();
    }
    current += expression[index];
  }
  flush();
  return words;
}

let vendorNamesCache: Set<string> | undefined;

/** The names of the vendors of the catalog (the services of the services pack, and the services that routes name). */
function catalogVendorNames(): Set<string> {
  if (!vendorNamesCache) {
    const config = loadThirdPartyDetectionConfig();
    vendorNamesCache = new Set([...config.services.map((service) => service.serviceName), ...config.routeServiceNames]);
  }
  return vendorNamesCache;
}

/** The shortest word of a setting name that can name a vendor. */
const MIN_VENDOR_WORD_LENGTH = 3;

/**
 * A request call whose address is a name with a vendor in it (`requests.post(settings.SLACK_WEBHOOK_URL)`, `this.request(slackSettings.url)`)
 * sends the request to that vendor: the address is a setting, and the setting is named after the vendor it belongs to. Only the vendors
 * of the catalog count, and not the words that are also everyday words (`ambiguous_vendor_word`).
 */
function vendorWordFindings(ctx: PatternContext, content: string, existing: readonly RawFinding[]): RawFinding[] {
  const hasProxy = content.includes("_PROXY") || content.includes("_proxy");
  if (!content.includes("(") && !hasProxy) return [];
  const own = hostHitsOf(ctx.file.path, ctx.language, content);
  const callsMade = own.makesRequests();
  if (!callsMade && !hasProxy) return [];
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const lines = content.split("\n");
  const vendors = catalogVendorNames();
  const findings: RawFinding[] = [];
  const seen = new Set<string>();
  const roles = new Set<string>([...(callsMade ? ["request_argument"] : []), ...(hasProxy ? ["proxy_assignment"] : [])]);
  for (const match of pack.matchLines({ path: ctx.file.path, lines }, { language: ctx.language, filter: (rule) => roles.has(rule.outcome.role) })) {
    if (match.outcome.role !== "request_argument" && match.outcome.role !== "proxy_assignment") continue;
    const line = match.evidence.startLine;
    if (coveredBy(existing, ctx.file.path, line)) continue;
    if (pack.matchString(lines[line - 1] ?? "", { filter: (rule) => rule.outcome.role === "comment_line" }).length > 0) continue;
    const words = wordsOfName(match.outcome.expr);
    // The name that a request takes must say it is an address; the name that sets a proxy is an address by its place.
    if (match.outcome.role === "request_argument" && !words.some((word) => matchesRole(word, "address_word"))) continue;
    const candidates = [...words, ...words.slice(1).map((word, index) => `${words[index]}_${word}`)];
    for (const word of candidates) {
      if (word.length < MIN_VENDOR_WORD_LENGTH || !vendors.has(word) || matchesRole(word, "ambiguous_vendor_word")) continue;
      const key = `${word}:${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        pattern: "external_api_call",
        name: word,
        confidence: 0.6,
        location: createLocationFromLine(ctx.file, line, lines[line - 1]?.trim()),
        ...ruleIdField(match.ruleId),
        properties: { serviceName: word, hostSource: "setting_name" },
      });
    }
  }
  return findings;
}

/**
 * A read of a configuration key in a section named after a vendor (`config.get('tinybird:tracker')`) means the application is set up
 * for that vendor. The file needs no request call: it reads the settings that the integration uses. Only vendors of the catalog count.
 */
function configSectionFindings(ctx: PatternContext, content: string, existing: readonly RawFinding[]): RawFinding[] {
  if (!content.includes(".get(")) return [];
  const lines = content.split("\n");
  const vendors = catalogVendorNames();
  const seen = new Set<string>();
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const findings: RawFinding[] = [];
  for (const match of pack.matchLines({ path: ctx.file.path, lines }, { language: ctx.language, filter: (rule) => rule.outcome.role === "config_vendor_section" })) {
    if (match.outcome.role !== "config_vendor_section") continue;
    const line = match.evidence.startLine;
    const word = match.outcome.name.toLowerCase();
    if (word.length < MIN_VENDOR_WORD_LENGTH || !vendors.has(word) || matchesRole(word, "ambiguous_vendor_word")) continue;
    if (coveredBy(existing, ctx.file.path, line)) continue;
    if (pack.matchString(lines[line - 1] ?? "", { filter: (rule) => rule.outcome.role === "comment_line" }).length > 0) continue;
    const key = `${word}:${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      pattern: "external_api_call",
      name: word,
      confidence: 0.6,
      location: createLocationFromLine(ctx.file, line, lines[line - 1]?.trim()),
      ...ruleIdField(match.ruleId),
      properties: { serviceName: word, hostSource: "setting_name" },
    });
  }
  return findings;
}

/**
 * A source file named after a vendor of the catalog (`email/azure_acs.go`) that makes requests, with no host that the other detectors found
 * in it, talks to that vendor: the host is a setting of the operator (a provider class posts to its configured endpoint). Only vendors of
 * the catalog count, and not the everyday words that are vendor names too.
 */
function vendorFileFindings(ctx: PatternContext, content: string, existing: readonly RawFinding[]): RawFinding[] {
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  const rule = pack.matchString(ctx.file.path, { filter: (candidate) => candidate.outcome.role === "vendor_named_file" })[0];
  if (!rule) return [];
  if (pack.matchString(ctx.file.path, { filter: (candidate) => candidate.outcome.role === "non_source_path" }).length > 0) return [];
  const vendors = catalogVendorNames();
  // A vendor already found in the file stands; a library that the file calls (`net_http_call`) is not a vendor.
  const named = (f: RawFinding): boolean => typeof f.properties?.serviceName === "string" && vendors.has(f.properties.serviceName.toLowerCase());
  if (existing.some((f) => f.pattern === "external_api_call" && f.location.filePath === ctx.file.path && named(f))) return [];
  const own = hostHitsOf(ctx.file.path, ctx.language, content);
  if (!own.makesRequests()) return [];
  const lines = content.split("\n");
  // A provider that calls its endpoint only when the operator sets one has another way by default: the vendor is a choice, not the provider.
  if (pack.matchLines({ path: ctx.file.path, lines }, { language: ctx.language, filter: (candidate) => candidate.outcome.role === "optional_endpoint_guard" }).length > 0) return [];
  const call = pack.matchLines({ path: ctx.file.path, lines }, { language: ctx.language, filter: (candidate) => candidate.outcome.role === "request_shape" })[0];
  if (!call) return [];
  const base = (ctx.file.path.split("/").pop() ?? "").split(".")[0] ?? "";
  const words = wordsOfName(base);
  const word = words.find((candidate) => candidate.length >= MIN_VENDOR_WORD_LENGTH && vendors.has(candidate) && !matchesRole(candidate, "ambiguous_vendor_word"));
  if (!word) return [];
  const line = call.evidence.startLine;
  return [
    {
      pattern: "external_api_call",
      name: word,
      confidence: 0.6,
      location: createLocationFromLine(ctx.file, line, lines[line - 1]?.trim()),
      ...ruleIdField(rule.rule.id),
      properties: { serviceName: word, hostSource: "file_name" },
    },
  ];
}

export function detectExternalHostLiterals(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
  existing: readonly RawFinding[],
): RawFinding[] {
  const found = detectHostLiteralFindings(ctx, config, existing);
  // A file that names its vendor and makes requests, with no host found anywhere in it, talks to that vendor.
  if (found.length > 0) return found;
  return vendorFileFindings(ctx, ctx.strippedContent ?? ctx.file.content ?? "", existing);
}

function detectHostLiteralFindings(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
  existing: readonly RawFinding[],
): RawFinding[] {
  const isScript = ctx.language === "typescript" || ctx.language === "javascript";
  if (isScript && !ctx.includeThirdPartyHttpLinePatterns) return [];
  const content = ctx.strippedContent ?? ctx.file.content ?? "";
  // The model catalog of an AI gateway names the providers that receive the prompts.
  const gateway = [
    ...detectGatewayModelProviders(ctx),
    ...detectConfigDrivers({ path: ctx.file.path, language: ctx.language, content }, ctx.file),
  ];
  gateway.push(...vendorWordFindings(ctx, content, existing), ...configSectionFindings(ctx, content, existing));
  // A file with no URL and no read of a setting or a constant has nothing to report.
  const mentionsUrl = content.includes("http") || MAIL_PROTOCOLS.some((protocol) => content.includes(protocol));
  // A class that holds a host handed in by its constructor, and a line that constructs a client, need no URL of their own.
  const mentionsClient = content.includes("class ") || content.includes("new ") || content.includes(".new(");
  if (!mentionsUrl && !mentionsClient && !content.includes("config") && !content.includes("etting") && urlConstants().size === 0) return gateway;

  const own = hostHitsOf(ctx.file.path, ctx.language, content);
  const hits = [
    ...own.hits,
    ...constantUseHits(ctx.file.path, ctx.language, content, own),
    ...configReadHits(ctx.file.path, ctx.language, content),
    ...settingsHostReadHits(ctx.file.path, ctx.language, content),
    ...templateConstantHits(ctx.file.path, ctx.language, content),
    ...hopHits(ctx.file.path, ctx.language, content, own),
  ];
  if (hits.length === 0) return gateway;
  const router = routerFor(config);
  const lines = content.split("\n");
  const findings: RawFinding[] = [...gateway];
  const seen = new Set<string>();
  const alreadyReported = RESOLVING_LANGUAGES.has(ctx.language) ? reportedHosts(existing, ctx.file.path) : new Set<string>();
  for (const hit of hits) {
    if (coveredBy(existing, ctx.file.path, hit.line)) continue;
    if (alreadyReported.has(hostOf(hit.url))) continue;
    if (isNonVendorHost(hit)) continue;
    const routed = router.route(`${hit.url}${hit.path}`, ctx.file.path.toLowerCase(), true);
    if (routed === "unknown") continue;
    if (hit.catalogOnly && ("remote" in routed || ("derived" in routed && routed.derived))) continue;
    const location = createLocationFromLine(ctx.file, hit.line, lines[hit.line - 1]?.trim());
    // A public CDN (a script, a stylesheet or a font) is a vendor that the visitor's browser sends its address and page to.
    const cdn = matchesRole(hostOf(hit.url), "public_cdn_host") ? { cdn: true } : {};
    if ("remote" in routed) {
      if (routed.remote.firstParty) {
        // The project's own domain: the operator's deployment is not a vendor, but a service that the maintainers run for every
        // installation (telemetry, update check, licence, hub) is a third party for the operator.
        const own = ownServiceName(hit);
        if (own) {
          const ownKey = `own:${own}:${hit.line}`;
          if (!seen.has(ownKey)) {
            seen.add(ownKey);
            const host = hostOf(hit.url);
            findings.push({
              pattern: "external_api_call",
              name: own,
              confidence: hit.confidence,
              location,
              ...ruleIdField(hit.ruleId, routed.ruleIds),
              properties: { serviceName: own, url: hit.url, host, registeredDomain: registrableDomainOf(host), hostSource: hit.role, ownService: true },
            });
          }
        }
        continue;
      }
      const key = `remote:${routed.remote.host}:${hit.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        pattern: "external_api_call",
        name: remoteServiceName(routed.remote),
        confidence: hit.confidence,
        location,
        ...ruleIdField(hit.ruleId, routed.ruleIds),
        properties: { ...remoteServiceProperties(routed.remote, hit.url, {}), ...cdn },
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
        ...cdn,
        ...(routed.subType ? { thirdPartySubType: routed.subType } : {}),
      },
    });
  }
  return findings;
}
