import fs from "fs";
import path from "path";
import YAML from "yaml";
import { z } from "zod";
import { requirePersonalDataConcept } from "./personal-data-taxonomy";

const piiSignalRuleSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["identifiers", "profile_data", "credentials"]),
  name_words: z.array(z.string().regex(/^[a-z0-9]+$/)).min(1),
  patterns: z.array(z.string().min(1)).default([]),
});

const piiSignalCatalogSchema = z.object({
  pii_signal_rules: z.array(piiSignalRuleSchema).default([]),
});

/**
 * A detector rule. Its `id` is the personal-data type it detects: a concept CURIE from
 * patterns/personal-data-taxonomy.yaml (`pd:EmailAddress`), used unchanged as the data item
 * id and the occurrence label.
 */

export interface PiiSignalRule {
  id: string;
  category: "identifiers" | "profile_data" | "credentials";
  /** Lower-case words a source identifier uses for the type, in order (`phone`, `number`). */
  nameWords: string[];
  patterns: RegExp[];
}

let cachedRules: PiiSignalRule[] | undefined;

export function clearPiiSignalRulesCacheForTest(): void {
  cachedRules = undefined;
}

function getPiiSignalRulesPath(): string {
  const parts = __dirname.split(path.sep);
  const distIndex = parts.lastIndexOf("dist");
  const cliRoot =
    distIndex !== -1
      ? parts.slice(0, distIndex).join(path.sep)
      : path.resolve(__dirname, "..", "..");
  return path.join(cliRoot, "patterns", "pii-signals.rules.yaml");
}

export function loadPiiSignalRules(): PiiSignalRule[] {
  if (cachedRules) return cachedRules;
  const configPath = getPiiSignalRulesPath();

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `PII signal rules are required but could not be read from '${configPath}': ${message}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = YAML.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `PII signal rules at '${configPath}' could not be parsed as YAML: ${message}`,
    );
  }

  let normalized: z.infer<typeof piiSignalCatalogSchema>;
  try {
    normalized = piiSignalCatalogSchema.parse(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `PII signal rules at '${configPath}' failed schema validation: ${message}`,
    );
  }

  const seen = new Set<string>();
  cachedRules = normalized.pii_signal_rules.map((rule) => {
    const id = rule.id.trim();
    requirePersonalDataConcept(id);
    if (seen.has(id)) {
      throw new Error(`PII signal rules at '${configPath}': two rules detect '${id}'; one rule per type`);
    }
    seen.add(id);
    return {
      id,
      category: rule.category,
      nameWords: rule.name_words,
      patterns: rule.patterns.map((pattern) => new RegExp(pattern, "i")),
    };
  });
  return cachedRules;
}


/**
 * The words a source identifier uses for a rule's type (`pd:EmailAddress` -> `email`). Name
 * heuristics match compound identifiers by these words, never by the type's CURIE.
 */
export function ruleNameWords(ruleId: string): string[] {
  const rule = loadPiiSignalRules().find((candidate) => candidate.id === ruleId);
  if (!rule) throw new Error(`No PII signal rule detects '${ruleId}'`);
  return rule.nameWords;
}
