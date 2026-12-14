/**
 * Reads the language detection packs (patterns/routes, db-clients, auth-libraries,
 * serverless-handlers, external-apis, env-config .rules.yaml) for one language.
 *
 * A pack has entries (facts about a library) and rules (regexes). This module joins them: for
 * each entry of the language, in pack order, the rules that name it. The analyzers use it to
 * build their typed config. No regex is written here.
 */
import type { PatternId } from "../../core/types/detection";
import { getRuleEngine, type KindOutcome, type KindSettings, type LoadedPack, type Rule } from "../../rules";

export type SectionKind = "route" | "db_client" | "auth_library" | "serverless_handler" | "external_api" | "env_config";

type EntryOf<K extends SectionKind> = KindSettings<K>["entries"][number];
export type SectionRule<K extends SectionKind> = Rule<KindOutcome<K>>;

export interface EntryRules<K extends SectionKind> {
  entry: EntryOf<K>;
  rules: Array<SectionRule<K>>;
}

/** The entries of one language with their rules. Throws when a rule names an entry that does not exist. */
export function entriesWithRules<K extends SectionKind>(packId: string, kind: K, language: string): Array<EntryRules<K>> {
  const pack = getRuleEngine().pack(packId, kind) as LoadedPack<K>;
  const entries = (pack.settings.entries as Array<EntryOf<K> & { id: string; language: string }>).filter((e) => e.language === language);
  const rules = pack.rules.filter((r) => r.languages.includes(language));
  const known = new Set(entries.map((e) => e.id));
  for (const rule of rules) {
    const name = (rule.outcome as { entry: string }).entry;
    if (!known.has(name)) throw new Error(`Rule ${rule.id} names entry "${name}", which is not an entry of ${packId} for ${language}`);
  }
  return entries.map((entry) => ({
    entry,
    rules: rules.filter((r) => (r.outcome as { entry: string }).entry === (entry as { id: string }).id) as Array<SectionRule<K>>,
  }));
}

/** The compiled regexes of the rules with this role, in rule order. */
export function regexesFor<K extends SectionKind>(rules: ReadonlyArray<SectionRule<K>>, role: string): RegExp[] {
  return rules.filter((r) => (r.outcome as { role: string }).role === role).flatMap((r) => [...r.regexes]);
}

/** The rules with this role. */
export function rulesFor<K extends SectionKind>(rules: ReadonlyArray<SectionRule<K>>, role: string): Array<SectionRule<K>> {
  return rules.filter((r) => (r.outcome as { role: string }).role === role);
}

/**
 * The regexes of the rules that name a `route_kind`, by kind: the rules that read a router
 * declaration, a controller class or a file path instead of a route line (components round 2).
 * Kinds are free text chosen in the rule pack; a detector asks for the kinds it understands.
 */
export function regexesByRouteKind<K extends SectionKind>(rules: ReadonlyArray<SectionRule<K>>): Record<string, RegExp[]> {
  const byKind: Record<string, RegExp[]> = {};
  for (const rule of rules) {
    const kind = (rule.outcome as { route_kind?: string }).route_kind;
    if (!kind) continue;
    (byKind[kind] ??= []).push(...rule.regexes);
  }
  return byKind;
}

/** The environment variable names and config keys the env-config pack lists for a language. */
export function envConfigLists(language: string): {
  importantKeys: string[];
  configKeys: Array<{ name: string; patternId: PatternId; confidence: number }>;
} {
  const settings = getRuleEngine().pack("env-config", "env_config").settings;
  return {
    importantKeys: [...(settings.important_env_keys[language] ?? [])],
    configKeys: settings.config_keys
      .filter((k) => k.language === language)
      .map((k) => ({ name: k.name, patternId: k.pattern_id, confidence: k.confidence })),
  };
}
