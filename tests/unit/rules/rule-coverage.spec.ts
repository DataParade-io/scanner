/**
 * Rule coverage report (DATAP-1007). Scans every directory in tests/fixtures and prints, per fact
 * type, how many facts name the rules that produced them (`producedByRules`). The report never
 * fails: it tracks how far the rule system reaches. A fact without rules is made by TypeScript
 * code (a parser, a manifest) or by a table that is not a rule pack yet.
 *
 *   pnpm run rules:coverage
 */
import fs from "fs";
import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";

const FIXTURES = path.resolve(__dirname, "../../fixtures");

interface Tally {
  facts: number;
  withRules: number;
  /** Facts without rules, by a label that tells the kinds of fact apart. */
  without: Map<string, number>;
}

type Fact = { producedByRules?: unknown; [key: string]: unknown };

const FACT_TYPES = ["findings", "components", "dataFlows", "occurrences", "dataItems"] as const;
type FactType = (typeof FACT_TYPES)[number];

function labelOf(type: FactType, fact: Fact): string {
  if (type === "findings") return String(fact.pattern ?? "?");
  if (type === "components") return `${String(fact.type ?? "?")}/${String(fact.subType ?? "")}`;
  if (type === "dataFlows") return String(fact.type ?? "?");
  return String(fact.pattern ?? fact.type ?? fact.kind ?? "?");
}

function hasRules(fact: Fact): boolean {
  return Array.isArray(fact.producedByRules) && fact.producedByRules.length > 0;
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "-" : `${((part / whole) * 100).toFixed(1)}%`;
}

describe("rule coverage report (DATAP-1007)", () => {
  it("prints the share of facts with producedByRules per fact type", async () => {
    const tallies = new Map<FactType, Tally>(FACT_TYPES.map((t) => [t, { facts: 0, withRules: 0, without: new Map() }]));
    const failed: string[] = [];
    const targets = fs
      .readdirSync(FIXTURES)
      .filter((name) => fs.statSync(path.join(FIXTURES, name)).isDirectory())
      .sort();

    for (const name of targets) {
      try {
        const result = (await scan(path.join(FIXTURES, name), createDefaultScanConfiguration({ enableAiInference: false }))) as unknown as {
          scanResult: { components: Fact[]; dataFlows: Fact[] };
          findings?: Fact[];
          occurrences?: Fact[];
          dataItems?: Fact[];
        };
        const facts: Record<FactType, Fact[]> = {
          findings: result.findings ?? [],
          components: result.scanResult.components,
          dataFlows: result.scanResult.dataFlows,
          occurrences: result.occurrences ?? [],
          dataItems: result.dataItems ?? [],
        };
        for (const type of FACT_TYPES) {
          const tally = tallies.get(type)!;
          for (const fact of facts[type]) {
            tally.facts += 1;
            if (hasRules(fact)) tally.withRules += 1;
            else {
              const label = labelOf(type, fact);
              tally.without.set(label, (tally.without.get(label) ?? 0) + 1);
            }
          }
        }
      } catch (e) {
        failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const lines = ["", `Rule coverage on ${targets.length - failed.length} fixtures (facts with producedByRules)`, ""];
    lines.push(`${"fact type".padEnd(14)}${"facts".padStart(8)}${"with rules".padStart(12)}${"share".padStart(9)}`);
    for (const type of FACT_TYPES) {
      const t = tallies.get(type)!;
      lines.push(`${type.padEnd(14)}${String(t.facts).padStart(8)}${String(t.withRules).padStart(12)}${percent(t.withRules, t.facts).padStart(9)}`);
    }
    lines.push("", "Facts without rules, by kind (top 12 per fact type)");
    for (const type of FACT_TYPES) {
      const t = tallies.get(type)!;
      if (t.without.size === 0) continue;
      const top = [...t.without.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);
      lines.push(`  ${type}: ${top.map(([label, n]) => `${label} ${n}`).join(", ")}`);
    }
    if (failed.length > 0) lines.push("", "Fixtures that did not scan:", ...failed.map((f) => `  ${f}`));
    process.stdout.write(`${lines.join("\n")}\n`);

    expect(tallies.size).toBe(FACT_TYPES.length);
  }, 600_000);
});
