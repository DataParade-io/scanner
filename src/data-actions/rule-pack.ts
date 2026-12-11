import type { FileLanguage } from "../core/types/file";
import { getRuleEngine, type KindOutcome, type LoadedPack, type Rule } from "../rules";

/** Languages a data-action pattern rule may target (mirrors FileLanguage). */
export const DATA_ACTION_RULE_LANGUAGES = [
  "typescript",
  "javascript",
  "python",
  "php",
  "java",
  "kotlin",
  "csharp",
  "go",
  "cpp",
  "rust",
  "terraform",
  "json",
  "yaml",
  "env",
  "dockerfile",
  "ruby",
] as const satisfies readonly FileLanguage[];

export type DataActionRuleLanguage = (typeof DATA_ACTION_RULE_LANGUAGES)[number];

export type DataActionOutcome = KindOutcome<"data_action">;
export type DataActionRule = Rule<DataActionOutcome>;

/** The data-action rule pack (patterns/data-action.rules.yaml). */
export function dataActionPack(): LoadedPack<"data_action"> {
  return getRuleEngine().pack("data-action", "data_action");
}
