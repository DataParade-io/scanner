import path from "path";

import type { DetectedComponent } from "../core/types/component";
import type { FileInfo } from "../core/types/file";
import type { DataActionAssignment } from "../core/types/data-action";
import { componentMayCarryDataActions } from "../core/types/data-action";
import {
  matchPiiSignalsInFile,
  type PiiSignalHit,
} from "../pii-signals/match-pii-signals";
import { dataActionPack, type DataActionRule } from "./rule-pack";

export interface DeriveFromPatternsOptions {
  /** Kill-switch override; when false, emit nothing regardless of the pack's `enabled` setting. */
  enabled?: boolean;
  /** Only rules for which this returns true (default: every rule of the pack). */
  filter?: (rule: DataActionRule) => boolean;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function pathsReferToSameFile(a: string, b: string): boolean {
  const na = normalizePath(a);
  const nb = normalizePath(b);
  if (na === nb) return true;
  if (na.endsWith("/" + nb) || nb.endsWith("/" + na)) return true;
  const baseA = path.posix.basename(na);
  const baseB = path.posix.basename(nb);
  if (baseA !== baseB) return false;
  return na.endsWith(nb) || nb.endsWith(na);
}

function componentsForHit(
  components: DetectedComponent[],
  filePath: string,
  line: number,
): DetectedComponent[] {
  const eligible = components.filter((c) => componentMayCarryDataActions(c.type));
  const withFile = eligible.filter((c) =>
    c.sourceLocations.some((loc) => pathsReferToSameFile(loc.filePath, filePath)),
  );
  if (withFile.length === 0) return [];

  const covering = withFile.filter((c) =>
    c.sourceLocations.some(
      (loc) =>
        pathsReferToSameFile(loc.filePath, filePath) &&
        loc.startLine <= line &&
        loc.endLine >= line,
    ),
  );
  return covering.length > 0 ? covering : withFile;
}

function piiLinesForFile(
  filePath: string,
  content: string,
): Set<number> {
  const hits: PiiSignalHit[] = matchPiiSignalsInFile({ filePath, content });
  return new Set(hits.map((hit) => hit.evidence.startLine));
}

function pushAssignment(
  proposed: Map<string, DataActionAssignment[]>,
  componentId: string,
  assignment: DataActionAssignment,
): void {
  const list = proposed.get(componentId) ?? [];
  list.push(assignment);
  proposed.set(componentId, list);
}

/**
 * Derive privacy verbs from file pattern rules (PRD §4.3.2).
 * `log` requires PII-signal co-occurrence on the same line.
 * `relay` from patterns is asserted only when the rule sets
 * `assert_relay_with_corroboration` (corroboration = rule id).
 */
export function deriveFromPatterns(
  components: DetectedComponent[],
  files: FileInfo[],
  options: DeriveFromPatternsOptions = {},
): Map<string, DataActionAssignment[]> {
  const pack = dataActionPack();
  const enabled = options.enabled ?? pack.settings.enabled;
  if (!enabled) {
    return new Map();
  }

  const proposed = new Map<string, DataActionAssignment[]>();

  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    const matches = pack.matchLines(
      { path: file.path, lines },
      { language: file.language, filter: options.filter },
    );
    if (matches.length === 0) continue;
    const piiLines = matches.some((m) => m.outcome.require_pii_cooccurrence)
      ? piiLinesForFile(file.path, file.content)
      : null;

    for (const match of matches) {
      const { outcome } = match;
      const lineNumber = match.evidence.startLine;
      const line = lines[lineNumber - 1] ?? "";
      if (outcome.require_pii_cooccurrence) {
        if (!piiLines || !piiLines.has(lineNumber)) {
          continue;
        }
      }

      const targets = componentsForHit(components, file.path, lineNumber);
      if (targets.length === 0) continue;

      for (const target of targets) {
        if (outcome.action === "relay") {
          if (!outcome.assert_relay_with_corroboration) {
            // Topology-only style: never assert absence without corroboration flag.
            pushAssignment(proposed, target.id, {
              action: "relay",
              source: "deterministic",
              confidence: 1,
              status: "candidate",
              producedByRules: [match.ruleId],
              evidence: {
                kind: "pattern_rule",
                description: `matched ${match.ruleId} without assert flag`,
                ruleId: match.ruleId,
              },
            });
            continue;
          }
          pushAssignment(proposed, target.id, {
            action: "relay",
            source: "deterministic",
            confidence: 1,
            status: "asserted",
            producedByRules: [match.ruleId],
            evidence: {
              kind: "pattern_rule",
              description: `proxy/passthrough pattern ${match.ruleId}`,
              ruleId: match.ruleId,
              corroboration: match.ruleId,
            },
          });
          continue;
        }

        pushAssignment(proposed, target.id, {
          action: outcome.action,
          qualifier: outcome.qualifier,
          source: "deterministic",
          confidence: 1,
          status: "asserted",
          producedByRules: [match.ruleId],
          evidence: [
            {
              filePath: file.path,
              startLine: lineNumber,
              endLine: lineNumber,
              code: line.trim().slice(0, 200),
            },
          ],
        });
      }
    }
  }

  return proposed;
}
