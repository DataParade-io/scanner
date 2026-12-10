/**
 * Regex strings inside YAML data tables (DATAP-1004 gap 2).
 *
 * third-party.patterns.yaml and terraform.patterns.yaml stay data tables, but a regex in a table
 * must not be untested. Each regex string has a fixture entry next to the table with a text it
 * matches and a text it does not. This test collects the regexes of the tables with the flags the
 * loaders use, and fails on a regex without a fixture, a fixture without a regex, an invalid
 * regex, or an example that the regex gets wrong.
 */
import fs from "fs";
import path from "path";
import YAML from "yaml";

import { scannerRoot } from "../../../src/rules/inline-regex";

type Sections = Record<string, Array<{ regex: string; flags?: string }>>;

interface FixtureEntry {
  regex: string;
  flags?: string;
  positive: string[];
  negative: string[];
}

const patternsDir = path.join(scannerRoot(), "patterns");
const readYaml = <T>(file: string): T => YAML.parse(fs.readFileSync(path.join(patternsDir, file), "utf8")) as T;
const unique = (items: Array<{ regex: string; flags?: string }>): Array<{ regex: string; flags?: string }> => [
  ...new Map(items.map((item) => [`${item.regex}\u0000${item.flags ?? ""}`, item])).values(),
];

/** The regexes of third-party.patterns.yaml. The flags are the ones of third-party-detection-config.ts. */
function thirdPartyRegexes(): Sections {
  const table = readYaml<{
    url_routes?: Array<{ rules?: Array<{ path?: string; hint?: string }> }>;
    url_path_routes?: Array<{ path: string; hint: string }>;
    platform_hosts?: Array<{ pattern: string }>;
  }>("third-party.patterns.yaml");
  const routeRules = (table.url_routes ?? []).flatMap((route) => route.rules ?? []);
  return {
    "url_routes.path": routeRules.filter((r) => r.path).map((r) => ({ regex: r.path!, flags: "i" })),
    "url_routes.hint": routeRules.filter((r) => r.hint).map((r) => ({ regex: r.hint!, flags: "i" })),
    "url_path_routes.path": (table.url_path_routes ?? []).map((r) => ({ regex: r.path, flags: "i" })),
    "url_path_routes.hint": (table.url_path_routes ?? []).map((r) => ({ regex: r.hint, flags: "i" })),
    "platform_hosts.pattern": (table.platform_hosts ?? []).map((r) => ({ regex: r.pattern })),
  };
}

/** The regexes of terraform.patterns.yaml. The flags are the ones of terraform-detection-config.ts. */
function terraformRegexes(): Sections {
  const table = readYaml<{
    syntax?: { block_line_probe_regex?: string; block_patterns?: Array<{ regex: string }> };
    reference_patterns?: Array<{ regex: string; flags?: string }>;
    satellite_resource_rules?: Array<{ child_resource_type_regex: string; parent_address_from_body_line: { regex: string } }>;
    resource_type_hints?: Array<{ resource_type_regex: string }>;
    provider_service_names?: Array<{ provider_key_regex: string }>;
  }>("terraform.patterns.yaml");
  return {
    "syntax.block_line_probe_regex": table.syntax?.block_line_probe_regex ? [{ regex: table.syntax.block_line_probe_regex }] : [],
    "syntax.block_patterns.regex": (table.syntax?.block_patterns ?? []).map((p) => ({ regex: p.regex })),
    "reference_patterns.regex": (table.reference_patterns ?? []).map((p) => ({ regex: p.regex, flags: p.flags ?? "gi" })),
    "satellite_resource_rules.child_resource_type_regex": (table.satellite_resource_rules ?? []).map((r) => ({ regex: r.child_resource_type_regex })),
    "satellite_resource_rules.parent_line_regex": (table.satellite_resource_rules ?? []).map((r) => ({ regex: r.parent_address_from_body_line.regex })),
    "resource_type_hints.resource_type_regex": (table.resource_type_hints ?? []).map((h) => ({ regex: h.resource_type_regex })),
    "provider_service_names.provider_key_regex": (table.provider_service_names ?? []).map((p) => ({ regex: p.provider_key_regex, flags: "i" })),
  };
}

/** A regex without the g and y flags, so that `test` keeps no state between texts. */
const compile = (regex: string, flags?: string): RegExp => new RegExp(regex, (flags ?? "").replace(/[gy]/g, ""));

function checkTable(tableFile: string, fixtureFile: string, tables: Sections): void {
  const fixtures = readYaml<{ tables: Record<string, FixtureEntry[]> }>(fixtureFile).tables;

  it("lists no table that the YAML does not have", () => {
    expect(Object.keys(fixtures).sort()).toEqual(Object.keys(tables).filter((name) => tables[name].length > 0).sort());
  });

  for (const [name, regexes] of Object.entries(tables)) {
    const entries = fixtures[name] ?? [];

    it(`${name}: every regex of ${tableFile} has a fixture, and no fixture is left over`, () => {
      const inTable = unique(regexes).map((r) => `${r.regex} /${r.flags ?? ""}`).sort();
      const inFixtures = entries.map((e) => `${e.regex} /${e.flags ?? ""}`).sort();
      expect(inFixtures).toEqual(inTable);
    });

    for (const entry of entries) {
      it(`${name}: ${entry.regex}`, () => {
        const re = compile(entry.regex, entry.flags);
        expect(entry.positive.length).toBeGreaterThan(0);
        for (const text of entry.positive) expect({ text, matches: re.test(text) }).toEqual({ text, matches: true });
        // A catch-all regex (.*) cannot have a negative example.
        if (entry.regex !== ".*") expect(entry.negative.length).toBeGreaterThan(0);
        for (const text of entry.negative) expect({ text, matches: re.test(text) }).toEqual({ text, matches: false });
      });
    }
  }
}

describe("third-party.patterns.yaml regex fixtures (DATAP-1004)", () => {
  checkTable("third-party.patterns.yaml", "third-party.patterns.fixtures.yaml", thirdPartyRegexes());
});

describe("terraform.patterns.yaml regex fixtures (DATAP-1004)", () => {
  checkTable("terraform.patterns.yaml", "terraform.patterns.fixtures.yaml", terraformRegexes());

  for (const file of ["aws", "azure", "kubernetes"].map((provider) => `${provider}-terraform-service-hints.generated.json`)) {
    it(`${file}: every generated hint is a literal prefix, and the prefix matches only that prefix`, () => {
      const hints = (JSON.parse(fs.readFileSync(path.join(patternsDir, file), "utf8")) as { hints: Array<{ resource_type_regex: string }> }).hints;
      expect(hints.length).toBeGreaterThan(0);
      for (const hint of hints) {
        const shape = /^\^([a-z0-9_]+_)$/.exec(hint.resource_type_regex);
        expect({ regex: hint.resource_type_regex, literalPrefix: shape !== null }).toEqual({ regex: hint.resource_type_regex, literalPrefix: true });
        const re = compile(hint.resource_type_regex);
        const prefix = shape![1];
        expect(re.test(`${prefix}x`)).toBe(true);
        expect(re.test(`x${prefix}`)).toBe(false);
      }
    });
  }
});
