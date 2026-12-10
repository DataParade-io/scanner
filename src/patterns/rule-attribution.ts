/**
 * Names the rules behind pattern findings (DATAP-1009). The language detectors read compiled
 * regexes from the section packs (routes, db-clients, auth-libraries, serverless-handlers,
 * external-apis, env-config) and the http-client pack. A detector turns a regex match into a
 * RawFinding without keeping the rule. This module runs once over the findings of one file:
 * a finding gets a rule when the rule yields the finding's pattern, applies to the file's
 * language, and its regex matches the lines the finding cites (or the file path, for a
 * `file_path` rule). The result is the same for every detector, so no detector tracks rules.
 */
import type { RawFinding } from "../core/types/detection";
import { getRuleEngine, mergeRuleIds, type Rule } from "../rules";

interface Candidate {
  rule: Rule<unknown>;
  onPath: boolean;
}

const SECTION_PACKS = [
  ["routes", "route"],
  ["db-clients", "db_client"],
  ["auth-libraries", "auth_library"],
  ["serverless-handlers", "serverless_handler"],
  ["external-apis", "external_api"],
  ["env-config", "env_config"],
] as const;

const LANGUAGE_FAMILY: Record<string, string[]> = {
  javascript: ["typescript", "javascript"],
  typescript: ["typescript", "javascript"],
  java: ["jvm", "java"],
  kotlin: ["jvm", "kotlin"],
  c: ["cpp", "c"],
  cpp: ["cpp", "c"],
};

let byPattern: Map<string, Candidate[]> | undefined;

function candidatesByPattern(): Map<string, Candidate[]> {
  if (byPattern) return byPattern;
  const map = new Map<string, Candidate[]>();
  const add = (patternId: string, candidate: Candidate): void => {
    const list = map.get(patternId);
    if (list) list.push(candidate);
    else map.set(patternId, [candidate]);
  };
  const engine = getRuleEngine();
  for (const [packId, kind] of SECTION_PACKS) {
    const pack = engine.pack(packId, kind);
    const patternOfEntry = new Map<string, string>();
    for (const entry of pack.settings.entries as Array<{ id: string; language: string; pattern_id: string }>) {
      patternOfEntry.set(`${entry.language}:${entry.id}`, entry.pattern_id);
    }
    for (const rule of pack.rules) {
      const outcome = rule.outcome as { entry: string; role: string };
      for (const language of rule.languages) {
        const patternId = patternOfEntry.get(`${language}:${outcome.entry}`);
        if (patternId) add(patternId, { rule: rule as Rule<unknown>, onPath: outcome.role === "file_path" });
      }
    }
  }
  const http = engine.pack("third-party-http-clients", "http_client_call");
  for (const rule of http.rules) add(rule.outcome.pattern_id, { rule: rule as Rule<unknown>, onPath: false });
  byPattern = map;
  return map;
}

function splitLines(text: string): string[] {
  return text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

function appliesToLanguage(rule: Rule<unknown>, language: string): boolean {
  if (rule.languages.includes("any")) return true;
  const family = LANGUAGE_FAMILY[language] ?? [language];
  return family.some((name) => rule.languages.includes(name));
}

/** Adds `producedByRules` to the findings of one file, from the rules whose regex matches their evidence. */
export function attributeFindingRules(
  findings: RawFinding[],
  file: { path: string; content?: string },
  language: string,
  normalizedPath: string | undefined,
  strippedContent: string | undefined,
): void {
  if (findings.length === 0) return;
  const index = candidatesByPattern();
  let lines: string[] | undefined;
  let strippedLines: string[] | undefined;
  for (const finding of findings) {
    const candidates = index.get(finding.pattern);
    if (!candidates || finding.location.filePath !== file.path) continue;
    lines ??= splitLines(file.content ?? "");
    if (strippedContent !== undefined) strippedLines ??= splitLines(strippedContent);
    const texts = new Set<string>();
    const from = Math.max(1, finding.location.startLine);
    const to = Math.max(from, finding.location.endLine);
    for (let line = from; line <= to && line - from < 40; line += 1) {
      const raw = lines[line - 1];
      if (raw !== undefined) texts.add(raw);
      const stripped = strippedLines?.[line - 1];
      if (stripped !== undefined) texts.add(stripped);
    }
    if (finding.location.code) texts.add(finding.location.code);
    const evidence = [...texts];
    const ids: string[] = [];
    for (const { rule, onPath } of candidates) {
      if (!appliesToLanguage(rule, language)) continue;
      const subjects = onPath ? [normalizedPath ?? file.path, file.path] : evidence;
      if (rule.regexes.some((re) => subjects.some((text) => re.test(text)))) ids.push(rule.id);
    }
    const merged = mergeRuleIds(finding, ids);
    if (merged) finding.producedByRules = merged;
  }
}
