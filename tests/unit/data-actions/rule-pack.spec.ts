import fs from "fs";
import os from "os";
import path from "path";

import { DATA_ACTION_RULE_LANGUAGES, dataActionPack } from "../../../src/data-actions";
import { loadRuleEngine } from "../../../src/rules";

function packWith(outcome: string): string {
  return `schema: rules/v1
pack: data-action
kind: data_action
version: 1
description: Demo.
settings: { enabled: false }
rules:
  - id: data-action/demo
    languages: [any]
    match: { any: ['logger'] }
    outcome: ${outcome}
    reason: Demo reason.
    fixtures:
      positive: [{ code: logger.info(x), outcome: {} }]
      negative: [{ code: other }]
`;
}

function load(text: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "da-pack-"));
  fs.writeFileSync(path.join(dir, "data-action.rules.yaml"), text);
  try {
    return loadRuleEngine(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("data-action rule pack", () => {
  const pack = dataActionPack();

  it("loads the canonical pack, enabled, with the known actions", () => {
    expect(pack.settings.enabled).toBe(true);
    expect(pack.rules.length).toBeGreaterThan(20);
    const actions = new Set(pack.rules.map((r) => r.outcome.action));
    for (const action of ["log", "transform", "delete", "relay"] as const) expect(actions.has(action)).toBe(true);

    const logRule = pack.rules.find((r) => r.outcome.require_pii_cooccurrence);
    expect(logRule?.outcome.action).toBe("log");
    const relayRule = pack.rules.find((r) => r.outcome.assert_relay_with_corroboration);
    expect(relayRule?.outcome.action).toBe("relay");
  });

  it("scopes rules to languages the scanner knows", () => {
    const known = new Set<string>(DATA_ACTION_RULE_LANGUAGES);
    for (const rule of pack.rules) {
      for (const language of rule.languages) {
        expect(language === "any" || known.has(language)).toBe(true);
      }
    }
    expect(pack.applicable({ language: "go" }).length).toBeGreaterThan(0);
    expect(pack.applicable({ language: "terraform" }).length).toBeGreaterThan(0);
    expect(pack.applicable({ language: "ruby" }).length).toBeGreaterThanOrEqual(6);
  });

  it("carries the kill-switch in the pack settings", () => {
    const engine = load(packWith("{ action: log }"));
    expect(engine.pack("data-action", "data_action").settings.enabled).toBe(false);
  });

  it("rejects an unknown action and a relay flag on another action", () => {
    expect(() => load(packWith("{ action: shred }"))).toThrow(/outcome\.action/);
    expect(() => load(packWith("{ action: log, assert_relay_with_corroboration: true }"))).toThrow(
      /assert_relay_with_corroboration needs action relay/,
    );
  });
});
