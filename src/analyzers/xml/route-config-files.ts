import fs from "fs/promises";
import * as path from "path";

import type { RawFinding } from "../../core/types/detection";
import { apiGroupDisplayName, apiGroupProperties } from "../../classifier/api-group";
import { regexRuleField } from "../../rules/provenance";
import { entriesWithRules, regexesFor, rulesFor } from "../shared/detection-rules";
import { budgetStateFromOptions, type ManifestScanBudgetOptions } from "../shared/manifest-budgets";
import { walkForManifests } from "../shared/manifest-fs";

/**
 * Route declarations in XML files: the Magento `etc/webapi.xml` of a module (components round 1).
 * XML is not an ingested language, so these files are read from the scan root the way manifests
 * are. A `<route>` is one route; the `<service class>` inside it names the service class that
 * serves it, and all routes of a service class are one API component. The shapes are rules in
 * patterns/routes.rules.yaml (language xml).
 */

const LANGUAGE = "xml";

interface XmlRouteConfig {
  id: string;
  patternId: RawFinding["pattern"];
  confidence: number;
  filePathRegex: RegExp;
  routeOpen: RegExp;
  url: RegExp;
  method: RegExp;
  serviceClass: RegExp;
}

function onlyRegex(regexes: Array<{ routeKind?: string; regex: RegExp }>, kind: string, what: string): RegExp {
  const found = regexes.find((entry) => entry.routeKind === kind);
  if (!found) throw new Error(`XML route rule packs: ${what} has no ${kind} regex`);
  return found.regex;
}

function loadConfigs(): XmlRouteConfig[] {
  return entriesWithRules("routes", "route", LANGUAGE).map(({ entry, rules }) => {
    const patterns = rulesFor(rules, "route_pattern").flatMap((rule) =>
      rule.regexes.map((regex) => ({ regex, routeKind: rule.outcome.route_kind })),
    );
    const filePathRegex = regexesFor(rules, "file_path")[0];
    if (!filePathRegex) throw new Error(`XML route rule packs: ${entry.id} has no file path`);
    return {
      id: entry.id,
      patternId: entry.pattern_id,
      confidence: entry.confidence,
      filePathRegex,
      routeOpen: onlyRegex(patterns, "route_open", entry.id),
      url: onlyRegex(patterns, "url_attribute", entry.id),
      method: onlyRegex(patterns, "method_attribute", entry.id),
      serviceClass: onlyRegex(patterns, "service_class", entry.id),
    };
  });
}

function lastSegment(className: string): string {
  const parts = className.split("\\").filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? className;
}

/** The route findings of one XML route file, as `{ relativePath, content }`. */
export function detectXmlRouteFindings(relativePath: string, content: string, config: XmlRouteConfig): RawFinding[] {
  const findings: RawFinding[] = [];
  const lines = content.split("\n");
  let pending: { line: number; text: string; url?: string; method?: string } | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i]!;
    if (config.routeOpen.test(text)) {
      pending = {
        line: i + 1,
        text: text.trim(),
        url: config.url.exec(text)?.[1],
        method: config.method.exec(text)?.[1]?.toUpperCase(),
      };
    }
    const service = config.serviceClass.exec(text);
    if (!service?.[1] || !pending) continue;

    const key = service[1].toLowerCase();
    const name = apiGroupDisplayName(lastSegment(service[1]), ["Interface"]);
    findings.push({
      pattern: config.patternId,
      name,
      confidence: config.confidence,
      location: { filePath: relativePath, startLine: pending.line, endLine: pending.line, code: pending.text },
      ...regexRuleField(config.routeOpen, config.serviceClass),
      properties: {
        framework: "magento",
        httpMethods: pending.method ? [pending.method] : [],
        ...(pending.url ? { path: pending.url } : {}),
        routeKind: "webapi",
        ...apiGroupProperties({ key, name }),
      },
    });
    pending = undefined;
  }
  return findings;
}

export async function detectXmlRouteConfigFiles(rootPath: string, opts?: ManifestScanBudgetOptions): Promise<RawFinding[]> {
  const configs = loadConfigs();
  if (configs.length === 0) return [];

  const rootDir = path.resolve(rootPath);
  const matches: string[] = [];
  const state = budgetStateFromOptions(opts);
  const toPosix = (value: string): string => value.split(path.sep).join("/");
  await walkForManifests(rootDir, matches, {
    rootDir,
    state,
    excludePaths: opts?.excludePaths,
    isManifestFile: (_entry, entryPath) =>
      configs.some((config) => config.filePathRegex.test(toPosix(path.relative(rootDir, entryPath)))),
  });

  const findings: RawFinding[] = [];
  for (const absolutePath of matches.sort()) {
    const relativePath = toPosix(path.relative(rootDir, absolutePath));
    let raw: string;
    try {
      raw = await fs.readFile(absolutePath, "utf8");
    } catch {
      continue;
    }
    for (const config of configs) {
      if (!config.filePathRegex.test(relativePath)) continue;
      findings.push(...detectXmlRouteFindings(relativePath, raw, config));
    }
  }
  return findings;
}
