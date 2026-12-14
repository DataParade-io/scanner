/**
 * Providers named by the model catalog of an AI gateway (DATAP-1031, round 4).
 *
 * The same holds for a list of provider names in the code of an application on an AI framework: `Lab::OpenAI, Lab::Anthropic` in
 * the settings of a Laravel application that calls its models through `laravel/ai`. The list is the set of providers the
 * application can route to; the choice among them is made at run time.
 *
 * A chat application that calls its models through the Vercel AI Gateway holds the models in a catalog: `id: "xai/grok-4"`,
 * `provider: "xai"`, `gatewayOrder: ["bedrock", "groq"]`. The call itself takes a model id from a variable, so no call site
 * names the provider. The catalog does: the provider part of a gateway model id is a vendor that receives the prompt.
 *
 * Which lines are model ids, provider fields and provider lists, and which file uses a gateway, is in
 * patterns/external-hosts.rules.yaml. Which words are providers is the `llm_model_prefix` rules of
 * patterns/third-party-routes.rules.yaml. A word that is not a provider names nothing.
 */
import type { RawFinding } from "../../core/types/detection";
import { lookupLlmModelPrefix } from "../../config/third-party-detection-config";
import { ruleIdField } from "../../rules/provenance";
import { getRuleEngine } from "../../rules";
import type { PatternContext } from "../engine";
import { createLocationFromLine } from "./helpers";

interface Mention {
  line: number;
  word: string;
  ruleId: string;
}

/** The provider words of one outcome: a single word, or the words of a list literal. */
function wordsOf(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim().split('"').join("").split("'").join("").split("`").join("").toLowerCase())
    .filter((word) => word.length > 0);
}

export function detectGatewayModelProviders(ctx: PatternContext): RawFinding[] {
  const content = ctx.strippedContent ?? ctx.file.content ?? "";
  const pack = getRuleEngine().pack("external-hosts", "external_host");
  // A file is read only when it names an AI gateway or an AI framework (the hints are a setting of the pack).
  if (!pack.settings.provider_list_hints.some((hint) => content.includes(hint))) return [];
  const lines = content.split("\n");
  const source = { path: ctx.file.path, lines };
  // A catalog is read only in a file that names a gateway: its own import, the gateway call, or the gateway host.
  if (pack.matchLines(source, { language: ctx.language, filter: (rule) => rule.outcome.role === "gateway_marker" }).length === 0) return [];
  const mentions: Mention[] = [];
  for (const match of pack.matchLines(source, { language: ctx.language, filter: (rule) => rule.outcome.role === "gateway_model_word" })) {
    if (match.outcome.role !== "gateway_model_word") continue;
    for (const word of wordsOf(match.outcome.words)) mentions.push({ line: match.evidence.startLine, word, ruleId: match.ruleId });
  }
  const findings: RawFinding[] = [];
  const seen = new Set<string>();
  for (const mention of mentions) {
    const service = lookupLlmModelPrefix(mention.word);
    if (!service) continue;
    const key = `${service.serviceName}:${mention.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      pattern: "external_api_call",
      name: service.serviceName,
      confidence: 0.7,
      location: createLocationFromLine(ctx.file, mention.line, lines[mention.line - 1]?.trim()),
      ...ruleIdField(mention.ruleId, service.ruleId ? [service.ruleId] : undefined),
      properties: { serviceName: service.serviceName, hostSource: "gateway_model", thirdPartySubType: "ai_provider" },
    });
  }
  return findings;
}
