import type { FileInfo, SourceLocation } from "../../core/types/file";
import { literalsRegex } from "../../rules/call-names";
import { regexRuleField, ruleIdField } from "../../rules/provenance";
import type { RuleProvenance } from "../../core/types/provenance";
import type { ImportLike, PatternContext } from "../engine";
import type { UnifiedPatternConfig } from "../config";

/** 1-based inclusive span for an import. Missing or invalid lines fall back to 1. */
export function evidenceLineRange(imp: ImportLike): {
  startLine: number;
  endLine: number;
} {
  const startLine =
    typeof imp.startLine === "number" &&
    Number.isInteger(imp.startLine) &&
    imp.startLine >= 1
      ? imp.startLine
      : 1;
  const endLine =
    typeof imp.endLine === "number" &&
    Number.isInteger(imp.endLine) &&
    imp.endLine >= startLine
      ? imp.endLine
      : startLine;
  return { startLine, endLine };
}

/** Keep the first location for each start:end span. Identical spans collapse; different lines do not. */
export function dedupeLocations(
  locations: readonly SourceLocation[],
): SourceLocation[] {
  const seen = new Set<string>();
  const deduped: SourceLocation[] = [];
  for (const location of locations) {
    const key = `${location.startLine}:${location.endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(location);
  }
  return deduped;
}

/** True for an import that another file declares for this one (a C# `global using`). */
export function isDeclaredElsewhere(imp: ImportLike, filePath: string): boolean {
  return imp.declaredIn !== undefined && imp.declaredIn !== filePath;
}

export function locationsForMatchingImports(
  file: FileInfo,
  imports: readonly ImportLike[] | undefined,
  predicate: (imp: ImportLike) => boolean,
): SourceLocation[] {
  const locations: SourceLocation[] = [];
  for (const imp of imports ?? []) {
    if (isDeclaredElsewhere(imp, file.path)) continue;
    if (!predicate(imp)) continue;
    const span = evidenceLineRange(imp);
    locations.push({
      filePath: file.path,
      startLine: span.startLine,
      endLine: span.endLine,
    });
  }
  return dedupeLocations(locations);
}

export function locationsForContentRegexes(
  file: FileInfo,
  content: string,
  regexes: readonly RegExp[],
): SourceLocation[] {
  return dedupeLocations(contentRegexHits(file, content, regexes).map((hit) => hit.location));
}

/** A line that a regex matched, with the rules that own the regexes that matched it (DATAP-1009). */
export interface ContentRegexHit extends RuleProvenance {
  location: SourceLocation;
}

export function contentRegexHits(
  file: FileInfo,
  content: string,
  regexes: readonly RegExp[],
): ContentRegexHit[] {
  const hits: ContentRegexHit[] = [];
  for (const regex of regexes) {
    for (const { line, match } of findLineMatches(content, regex)) {
      hits.push({ location: createLocationFromLine(file, line, match[0]), ...regexRuleField(regex) });
    }
  }
  return hits;
}

/** The rules of the hits on the same lines as `location`, or `{}` when no regex hit it. */
export function ruleFieldAtLocation(hits: readonly ContentRegexHit[], location: SourceLocation): RuleProvenance {
  return ruleIdField(
    ...hits
      .filter((hit) => hit.location.startLine === location.startLine && hit.location.endLine === location.endLine)
      .map((hit) => hit.producedByRules),
  );
}

export function locationsForSubstrings(
  file: FileInfo,
  content: string,
  needles: readonly string[],
): SourceLocation[] {
  const usable = needles.filter((needle) => needle.length > 0);
  if (usable.length === 0) return [];
  return locationsForContentRegexes(file, content, [literalsRegex(usable)]);
}

/**
 * Evidence spans when any were found. Line 1 is only the fallback for a
 * signal that has no statement to cite.
 */
export function spansOrFileStart(
  file: FileInfo,
  locations: readonly SourceLocation[],
): SourceLocation[] {
  const deduped = dedupeLocations(locations);
  if (deduped.length > 0) return deduped;
  return [createLocationFromLine(file, 1)];
}

/** Prefer comment-stripped source when the analyzer supplies it. */
export function sourceOf(ctx: PatternContext): string {
  return ctx.strippedContent ?? ctx.file.content ?? "";
}

export function createLocationFromLine(
  file: FileInfo,
  line: number,
  code?: string,
): SourceLocation {
  return {
    filePath: file.path,
    startLine: line,
    endLine: line,
    code,
  };
}

export function findLineMatches(
  content: string,
  regex: RegExp,
): { line: number; match: RegExpMatchArray }[] {
  return findLinesWhere(content, (lineText) => lineText.match(regex) ?? undefined).map(({ line, value }) => ({
    line,
    match: value,
  }));
}

/** The first read of each line that is not a comment line; `read` returns undefined for no match. */
export function findLinesWhere<T>(
  content: string,
  read: (lineText: string) => T | undefined,
): { line: number; value: T }[] {
  const results: { line: number; value: T }[] = [];
  for (const { line, text } of linesOutsideComments(content)) {
    const value = read(text);
    if (value !== undefined) results.push({ line, value });
  }
  return results;
}

/** The lines of the last content read. Detectors ask for the same file once per pattern, many times in a row. */
let lastLines: { content: string; lines: ReadonlyArray<{ line: number; text: string }> } | undefined;

function linesOutsideComments(content: string): ReadonlyArray<{ line: number; text: string }> {
  if (lastLines?.content !== content) {
    const lines = content
      .split(/\r?\n/)
      .map((text, index) => ({ line: index + 1, text }))
      .filter(({ text }) => {
        const trimmed = text.trimStart();
        return !trimmed.startsWith("//") && !trimmed.startsWith("/*") && !trimmed.startsWith("*");
      });
    lastLines = { content, lines };
  }
  return lastLines.lines;
}

export function findFirstLineMatch(
  content: string,
  regex: RegExp | undefined,
): { line: number; code: string } | undefined {
  if (!regex) return undefined;
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (regex.test(lineText)) {
      return { line: i + 1, code: lineText };
    }
  }
  return undefined;
}

/** The host rule of one third-party service: a URL that matches any of its regexes names the service. */
export interface ThirdPartyUrlHostRule {
  serviceName: string;
  regexes: readonly RegExp[];
  ruleId?: string;
}

export function buildThirdPartyUrlHostPatterns(
  config: UnifiedPatternConfig,
): ThirdPartyUrlHostRule[] {
  return config.thirdParty.services
    .filter((svc) => svc.urlHostRegexes.length > 0)
    .map((svc) => ({ serviceName: svc.serviceName, regexes: svc.urlHostRegexes, ruleId: svc.urlHostRuleId }));
}

/** The first service, in catalog order, whose host rule matches the URL, with the rule. */
export function inferServiceFromUrl(
  url: string | undefined,
  urlHostPatterns: readonly ThirdPartyUrlHostRule[],
): { serviceName: string; ruleId?: string } | undefined {
  if (!url || urlHostPatterns.length === 0) return undefined;
  for (const { regexes, serviceName, ruleId } of urlHostPatterns) {
    if (regexes.some((regex) => regex.test(url))) {
      return { serviceName, ruleId };
    }
  }
  return undefined;
}
