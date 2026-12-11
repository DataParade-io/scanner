/**
 * Shared actor-detection config. The regexes and the actor each one stands for live in the
 * actor-signals rule pack (patterns/actor-signals.rules.yaml). This module reads the pack
 * into the rules the pattern engine runs: one per actor, with the file path filters resolved.
 * Used by analyzers to emit actor-related RawFindings (web_actor, service_actor).
 */
import type { PatternId } from "../core/types/detection";
import { getRuleEngine, type LoadedPack, type Rule } from "../rules";

export interface ActorRule {
  id: string;
  patternId: PatternId;
  name: string;
  filePathRegex?: RegExp;
  excludeFilePathRegex?: RegExp;
  contentRegex?: RegExp;
  confidence: number;
  properties: Record<string, unknown>;
}

export interface ActorDetectionConfig {
  rules: ActorRule[];
}

type ActorPackRule = Rule<ReturnType<typeof actorPack>["rules"][number]["outcome"]>;

function actorPack(): LoadedPack<"actor_signal"> {
  return getRuleEngine().pack("actor-signals", "actor_signal");
}

let cached: ActorDetectionConfig | undefined;

export function clearActorDetectionConfigCache(): void {
  cached = undefined;
}

function regexOf(rule: ActorPackRule): RegExp {
  if (rule.regexes.length !== 1) {
    throw new Error(`actor-signals rule ${rule.id} needs exactly one regex (it has ${rule.regexes.length})`);
  }
  return rule.regexes[0]!;
}

export function loadActorDetectionConfig(): ActorDetectionConfig {
  if (cached) return cached;
  const pack = actorPack();

  const fileFilter = (rule: ActorPackRule, name: string): RegExp => {
    const filter = pack.rule(`${pack.id}/${name}`);
    if (!filter || filter.outcome.input !== "file_path") {
      throw new Error(`actor-signals rule ${rule.id} names ${name}, which is not a file_path rule of the pack`);
    }
    return regexOf(filter);
  };

  const rules: ActorRule[] = [];
  for (const rule of pack.rules) {
    const { actor, input } = rule.outcome;
    if (!actor) continue;
    const own = regexOf(rule);
    rules.push({
      id: rule.id,
      patternId: actor.pattern_id,
      name: actor.name,
      filePathRegex:
        input === "file_path" ? own : rule.outcome.in_files ? fileFilter(rule, rule.outcome.in_files) : undefined,
      excludeFilePathRegex: rule.outcome.not_in_files ? fileFilter(rule, rule.outcome.not_in_files) : undefined,
      contentRegex: input === "content" ? own : undefined,
      confidence: actor.confidence,
      properties: actor.properties,
    });
  }
  cached = { rules };
  return cached;
}
