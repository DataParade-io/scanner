/**
 * URL values of configuration files, by the key that code reads them with (DATAP-1031, round 3).
 *
 * `config('koel.services.lastfm.endpoint')` in a connector, `config.get('updateCheck:url')` in a service: the host is in a
 * configuration file, not in the file that makes the request. This module reads the configuration files of a scan (PHP
 * config arrays, JSON and YAML files; which paths count is a rule) into a map from key to URL. Which lines read a key, and
 * what a URL value is, are rules too (patterns/external-hosts.rules.yaml). Only the walk over the structure is code.
 */
import * as path from "path";
import { parse as parseYaml } from "yaml";

import type { FileInfo } from "../../core/types/file";
import { getRuleEngine } from "../../rules";
import { pythonModuleIndexGeneration, repoUrlConstantFiles } from "./source-module-index";

export interface ConfigUrlValue {
  file: string;
  line: number;
  url: string;
  path: string;
  ruleId: string;
}

let cache: { generation: number; byKey: Map<string, ConfigUrlValue[]> } | undefined;

/** `a:b` and `a.b` name the same key. */
export function normalizeConfigKey(key: string): string {
  return key.replace(/:/g, ".").toLowerCase();
}

function pack() {
  return getRuleEngine().pack("external-hosts", "external_host");
}

function urlOf(valueText: string): { url: string; path: string; ruleId: string } | undefined {
  const [match] = pack().matchString(valueText, { filter: (rule) => rule.outcome.role === "config_url_value" });
  if (!match || match.outcome.role !== "config_url_value") return undefined;
  return { url: match.outcome.url, path: match.outcome.path, ruleId: match.rule.id };
}

function add(map: Map<string, ConfigUrlValue[]>, key: string, file: string, line: number, valueText: string): void {
  const found = urlOf(valueText);
  if (!found) return;
  const normalized = normalizeConfigKey(key);
  const list = map.get(normalized) ?? [];
  list.push({ file, line, ...found });
  map.set(normalized, list);
}

/** The key path of every string value of a parsed JSON or YAML document, with the line unknown (1). */
function flatten(value: unknown, prefix: string, visit: (key: string, text: string) => void, depth = 0): void {
  if (depth > 12 || value === null) return;
  if (typeof value === "string") {
    if (prefix) visit(prefix, `"${value}"`);
    return;
  }
  if (typeof value !== "object" || Array.isArray(value)) return;
  for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
    flatten(child, prefix ? `${prefix}.${name}` : name, visit, depth + 1);
  }
}

const PHP_KEY_LINE = /^\s*["']([\w.-]+)["']\s*=>\s*(.*)$/;

/** A PHP config file that returns a nested array: the key path of each `'key' => value` line follows the brackets. */
function phpEntries(file: FileInfo, visit: (key: string, line: number, text: string) => void): void {
  const prefix = path.basename(file.path, ".php");
  const stack: string[] = [];
  file.content.split("\n").forEach((raw, index) => {
    const text = raw.trim();
    if (text.startsWith("//") || text.startsWith("*") || text.startsWith("/*") || text.startsWith("#")) return;
    const keyed = PHP_KEY_LINE.exec(text);
    if (keyed) {
      const [, key, value] = keyed;
      const unbalanced = (value.match(/\[/g) ?? []).length > (value.match(/\]/g) ?? []).length;
      if (/^array\(\s*$/.test(value) || (value.startsWith("[") && unbalanced)) {
        stack.push(key);
        return;
      }
      visit([prefix, ...stack, key].join("."), index + 1, value);
      return;
    }
    if (/^(?:\]|\))\s*[,;]?\s*$/.test(text) && stack.length > 0) stack.pop();
  });
}

/** Every URL value of the configuration files of the scan, by normalized key. Empty outside a scan. */
export function configUrlValues(): Map<string, ConfigUrlValue[]> {
  const generation = pythonModuleIndexGeneration();
  if (cache?.generation === generation) return cache.byKey;
  const byKey = new Map<string, ConfigUrlValue[]>();
  const rules = pack();
  for (const file of repoUrlConstantFiles()) {
    if (rules.matchString(file.path, { filter: (rule) => rule.outcome.role === "config_value_file" }).length === 0) continue;
    const ext = path.extname(file.path).toLowerCase();
    try {
      if (ext === ".php") {
        phpEntries(file, (key, line, text) => add(byKey, key, file.path, line, text));
      } else if (ext === ".json") {
        flatten(JSON.parse(file.content), "", (key, text) => add(byKey, key, file.path, 1, text));
      } else if (ext === ".yml" || ext === ".yaml") {
        flatten(parseYaml(file.content), "", (key, text) => add(byKey, key, file.path, 1, text));
      }
    } catch {
      // A file that does not parse holds no readable keys.
    }
  }
  cache = { generation, byKey };
  return byKey;
}
