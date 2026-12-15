import type { RawFinding } from "../../core/types/detection";
import type { FileInfo } from "../../core/types/file";
import { entriesWithRules, regexesFor } from "../../analyzers/shared/detection-rules";
import { regexRuleField } from "../../rules/provenance";

/**
 * The `datasource` block of a Prisma schema declares the project's database and names its engine in `provider`
 * (components round 7). The block line and the provider line are locations of that database. The block and provider
 * rules and the provider-to-engine table are the `prisma_datasource` entry of patterns/db-clients.rules.yaml.
 */
export function detectPrismaDatasource(file: FileInfo): RawFinding[] {
  if (file.language !== "prisma") return [];
  const entry = entriesWithRules("db-clients", "db_client", "typescript").find((e) => e.entry.id === "prisma_datasource");
  if (!entry) return [];
  const blockRegexes = regexesFor(entry.rules, "datasource_block");
  const providerRegexes = regexesFor(entry.rules, "datasource_provider");
  const lines = (file.content ?? "").split("\n");
  const findings: RawFinding[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const block = blockRegexes.find((regex) => regex.test(lines[i]!));
    if (!block) continue;
    for (let j = i + 1; j < lines.length && !lines[j]!.trim().startsWith("}"); j += 1) {
      const providerRegex = providerRegexes.find((regex) => regex.test(lines[j]!));
      const provider = providerRegex?.exec(lines[j]!)?.[1]?.toLowerCase();
      if (!provider) continue;
      const databaseType = entry.entry.drivers?.[provider] ?? entry.entry.default_database_type ?? entry.entry.database_type;
      findings.push({
        pattern: entry.entry.pattern_id,
        name: databaseType,
        confidence: entry.entry.confidence,
        location: { filePath: file.path, startLine: i + 1, endLine: j + 1, code: lines[i]!.trim() },
        ...regexRuleField(block, providerRegex),
        properties: { client: entry.entry.id, databaseType, provider },
      });
      break;
    }
  }
  return findings;
}
