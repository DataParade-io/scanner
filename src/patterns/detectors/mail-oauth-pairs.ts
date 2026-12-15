import type { RawFinding } from "../../core/types/detection";
import { getRuleEngine } from "../../rules";
import { ruleIdField } from "../../rules/provenance";
import type { PatternContext } from "../engine";

const PACK = "mail-oauth-pairs";

/**
 * A file that logs in to a mail server with an OAuth token and imports the identity library of a mail vendor (Google.Apis.Auth,
 * MSAL) uses that vendor's mail service (DATAP-1046). The vendor is not in the host or in an import of a mail client: the token
 * comes from the identity library, and the mail library only carries it. One finding per import of the library, at the import.
 */
export function detectMailOAuthPairs(ctx: PatternContext): RawFinding[] {
  const imports = ctx.imports ?? [];
  if (imports.length === 0) return [];
  const pack = getRuleEngine().pack(PACK, "span_signal");
  const bySignal = pack.byOutcome("signal");
  const libraryRules = bySignal.get("mail_oauth_library") ?? [];
  const markerRules = bySignal.get("mail_oauth_marker") ?? [];
  const found = imports
    .filter((imp) => !imp.typeOnly)
    .map((imp) => ({ imp, rule: pack.firstStringIn(libraryRules, imp.module) }))
    .filter((hit) => hit.rule?.outcome.value !== undefined);
  if (found.length === 0) return [];
  if (!pack.firstStringIn(markerRules, ctx.file.content ?? "")) return [];
  return found.map(({ imp, rule }) => {
    const service = rule?.outcome.value ?? "";
    return {
      pattern: "external_api_call" as const,
      name: service,
      confidence: 0.85,
      location: { filePath: ctx.file.path, startLine: imp.startLine ?? 1, endLine: imp.endLine ?? imp.startLine ?? 1 },
      ...ruleIdField(rule?.rule.id),
      properties: { client: service, serviceName: service, sdkPackage: imp.module },
    };
  });
}
