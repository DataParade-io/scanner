/**
 * Identifier-token aliases for PII signal matching.
 *
 * Maps normalized source tokens (field names, parameter names, schema columns)
 * to existing rule ids from patterns/pii-signals.rules.yaml.
 *
 * Base entries align with EVIDENCE_ALIAS_TO_RULE in
 * tests/eval/canonical/compat/data-item-migration.ts; extensions cover
 * compound tokens that line-regex rules miss (user_email, user_pass, fax, …).
 */
import { signalsOf } from "../data-flow/rule-signals";
import { loadPiiSignalRules } from "./pii-signal-rules";
import { wordList } from "../rules/word-list";

/** Context tests on names and lines (patterns/pii-name-heuristics.rules.yaml). */
const nameSignals = () => signalsOf("pii-name-heuristics");

let cachedAliases: Readonly<Record<string, string>> | undefined;

/**
 * Normalized identifier -> the concept it names, from the `aliases` of patterns/pii-signals.rules.yaml.
 * Whole identifiers only; a name that ends in `_<alias>` is found by `suffixAliasRuleId`.
 */
export function piiSignalAliases(): Readonly<Record<string, string>> {
  if (!cachedAliases) {
    const table: Record<string, string> = {};
    for (const rule of loadPiiSignalRules()) for (const alias of rule.aliases) table[alias] = rule.id;
    cachedAliases = table;
  }
  return cachedAliases;
}

/** Tokens that map to password only in password-field context. */
export const CONTEXT_GATED_PASSWORD_TOKENS = new Set(["plain"]);

/** Tokens that map to address only when the line looks like a field declaration. */
export const CONTEXT_GATED_ADDRESS_TOKENS = new Set(["address"]);

const IDENTIFIER_TOKEN_RE = /(?<![a-zA-Z0-9_])(\$)?([a-zA-Z_][a-zA-Z0-9_]*)/g;

export function normalizeIdentifierToken(token: string): string {
  return token.trim().toLowerCase().replace(/-/g, "_");
}

/** Split camelCase / PascalCase identifiers into lower-case parts. */
export function splitCamelCaseParts(token: string): readonly string[] {
  // The same identifiers come back on line after line, and several tests split each one.
  let parts = splitTokens.get(token);
  if (!parts) {
    parts = token
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
      .split("_")
      .filter(Boolean)
      .map((part) => part.toLowerCase());
    if (token.length <= SPLIT_TOKEN_CHARS) {
      if (splitTokens.size >= SPLIT_TOKENS) splitTokens.clear();
      splitTokens.set(token, parts);
    }
  }
  return parts;
}

const splitTokens = new Map<string, readonly string[]>();
/** Limits on what the cache keeps, so that a large repository does not fill the memory. */
const SPLIT_TOKENS = 50_000;
const SPLIT_TOKEN_CHARS = 100;

/** Lookup keys for a single identifier token (whole token + camelCase parts). */
export function identifierLookupKeys(token: string): string[] {
  const keys = new Set<string>();
  const normalized = normalizeIdentifierToken(token);
  keys.add(normalized);
  keys.add(normalized.replace(/_/g, ""));

  const snake = splitCamelCaseParts(token).join("_");
  keys.add(snake);
  keys.add(snake.replace(/_/g, ""));

  for (const part of splitCamelCaseParts(token)) {
    keys.add(part);
  }

  return [...keys];
}

export function lookupAliasRuleId(normalizedKey: string): string | undefined {
  return piiSignalAliases()[normalizedKey];
}

/**
 * True when a bare `address` token appears to name a declared field, not a
 * property access such as `aws_db_instance.main.address`.
 */
export function isBareAddressFieldDeclaration(
  line: string,
  tokenStartIndex: number,
): boolean {
  const before = line.slice(0, tokenStartIndex);
  if (before.trimEnd().endsWith(".")) {
    return false;
  }

  return nameSignals().has(line, "address_field_declaration");
}

export interface LineIdentifierToken {
  token: string;
  startIndex: number;
}

/** Extract identifier tokens from a source line (supports optional `$` prefix). */
export function extractLineIdentifierTokens(line: string): LineIdentifierToken[] {
  const tokens: LineIdentifierToken[] = [];
  IDENTIFIER_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IDENTIFIER_TOKEN_RE.exec(line)) !== null) {
    const token = match[2];
    if (!token) {
      continue;
    }
    tokens.push({
      token,
      startIndex: match.index + (match[1]?.length ?? 0),
    });
  }
  return tokens;
}

/** True when `Plain` names a password value inside a password field module. */
export function isPlainPasswordFieldDeclaration(line: string, filePath: string): boolean {
  if (!signalsOf("source-paths").has(filePath, "password_module_path")) {
    return false;
  }
  return nameSignals().has(line, "plain_declaration");
}

let cachedSuffixAliases: ReadonlyMap<string, { ruleId: string; order: number }> | undefined;

/** Aliases a name may end in (`_<alias>`), in table order; context-gated tokens are left out. */
function suffixAliases(): ReadonlyMap<string, { ruleId: string; order: number }> {
  if (!cachedSuffixAliases) {
    const table = new Map<string, { ruleId: string; order: number }>();
    let order = 0;
    for (const [aliasKey, ruleId] of Object.entries(piiSignalAliases())) {
      order += 1;
      if (CONTEXT_GATED_ADDRESS_TOKENS.has(aliasKey) || CONTEXT_GATED_PASSWORD_TOKENS.has(aliasKey)) continue;
      table.set(aliasKey, { ruleId, order });
    }
    cachedSuffixAliases = table;
  }
  return cachedSuffixAliases;
}

let cachedLongestSuffixAlias = 0;
function longestSuffixAlias(): number {
  if (cachedLongestSuffixAlias === 0) {
    for (const key of suffixAliases().keys()) cachedLongestSuffixAlias = Math.max(cachedLongestSuffixAlias, key.length);
  }
  return cachedLongestSuffixAlias;
}

/**
 * The first alias (in table order) that equals the token or that the token ends in as
 * `_<alias>`. Looks up the token and each of its `_` suffixes instead of scanning the
 * whole alias table per token, which cost O(aliases) per identifier on every long line.
 */
function suffixAliasRuleId(normalizedToken: string): string | undefined {
  const aliases = suffixAliases();
  let best: { ruleId: string; order: number } | undefined;
  let from = 0;
  // Only a suffix as short as the longest alias can match: for a longer token start at the first `_`
  // boundary that leaves such a suffix, so one very long identifier costs a linear scan, not a copy per `_`.
  const longest = longestSuffixAlias();
  if (normalizedToken.length > longest) {
    const boundary = normalizedToken.indexOf("_", normalizedToken.length - longest - 1);
    if (boundary === -1) return undefined;
    from = boundary + 1;
  }
  while (from <= normalizedToken.length) {
    const found = aliases.get(normalizedToken.slice(from));
    if (found && (!best || found.order < best.order)) best = found;
    const next = normalizedToken.indexOf("_", from);
    if (next === -1) break;
    from = next + 1;
  }
  return best?.ruleId;
}

/**
 * Compound names that end in the email concept hold an address: `recipient_email`,
 * `customerEmail`, `to_emails`, `billing_email_address`. The line regex misses them
 * because `_` is a word character (KDATAP-c8a46a).
 */
const EMAIL_ADDRESS_CONCEPT = "pd:EmailAddress";

function emailSuffixRuleId(token: string): string | undefined {
  const parts = splitCamelCaseParts(token);
  if (parts.length < 2) return undefined;
  const last = parts[parts.length - 1];
  const lastTwo = parts.slice(-2).join("_");
  return last === "email" || last === "emails" || lastTwo === "email_address" || lastTwo === "email_addresses"
    ? EMAIL_ADDRESS_CONCEPT
    : undefined;
}

/**
 * First words of flag and action names (`hideOrganizerEmail`, `noEmail`, `sendAwaitingPaymentEmail`,
 * `normalizeEmail`). Getters (`getDefaultEmail()`) and checks (`isEmail`, `validateEmail`) are
 * left out: in the labeled corpus they return or declare the address.
 */
const ACTION_OR_FLAG_FIRST_WORD = wordList("pii-name-heuristics", "action_or_flag_first_word");

/** For phone, checks name a test too (`isMobile`, `isValidPhoneNumber`, `ensureValidPhoneNumber`). */
const PHONE_CHECK_FIRST_WORD = wordList("pii-name-heuristics", "phone_check_first_word");

function namesActionOrType(token: string, ruleId?: string): boolean {
  const parts = splitCamelCaseParts(token);
  if (ruleId === "pd:TelephoneNumber" && parts.length > 1 && PHONE_CHECK_FIRST_WORD.has(parts[0])) return true;
  // A bare `mail` (`sendMail`) is governed by the mail-object rule below.
  const conceptWord = parts.some((part) => nameSignals().has(part, "email_phone_word"));
  return parts.length > 1 && conceptWord && ACTION_OR_FLAG_FIRST_WORD.has(parts[0]);
}

const ALTERNATIVE_JOINER_WORD = wordList("pii-name-heuristics", "alternative_joiner_word");

/**
 * The two sides of a name that holds either of two values (`UsernameOrEmail` gives `username`
 * and `email`, `email_or_phone_number` gives `email` and `phone_number`); empty for other names.
 */
export function alternativeNameSides(token: string): string[] {
  const parts = splitCamelCaseParts(token);
  const joiner = parts.findIndex((part) => ALTERNATIVE_JOINER_WORD.has(part));
  if (joiner <= 0 || joiner >= parts.length - 1) return [];
  return [parts.slice(0, joiner).join("_"), parts.slice(joiner + 1).join("_")];
}

/** Last words that make a phone-word identifier name something other than a phone number. */
const NOT_PHONE_LAST_WORD = wordList("pii-name-heuristics", "not_phone_last_word");

/** Words before `address` that make it a network, mail or wallet address, not a place. */
const NOT_PHYSICAL_ADDRESS_WORD = wordList("pii-name-heuristics", "not_physical_address_word");

/** `ip_address`, `walletAddress`, `bind_address`: the word before `address` says what kind it is. */
function namesNonPhysicalAddress(token: string): boolean {
  const parts = splitCamelCaseParts(token);
  const at = parts.lastIndexOf("address");
  return at > 0 && NOT_PHYSICAL_ADDRESS_WORD.has(parts[at - 1]);
}

/** A single `mail`, or a `mail` compound naming an address (`mail_from`, `reply_to_mail`). */
function MAIL_ADDRESS_COMPOUND(token: string): boolean {
  const parts = splitCamelCaseParts(token);
  return parts.length === 1 || parts.some((part) => MAIL_ADDRESS_WORD.has(part));
}
const MAIL_ADDRESS_WORD = wordList("pii-name-heuristics", "mail_address_word");
// A line that reads or sets an address field (`emailOptions.from`, `to:`) next to a mail compound:
// signal mail_address_on_line. `mail` used as a constant, a call, or an object whose member is not an
// address list: signal mail_object_use. Both are rules in patterns/pii-name-heuristics.rules.yaml.

export function resolveAliasRuleIdsForToken(
  token: string,
  line: string,
  tokenStartIndex: number,
  filePath: string,
): string[] {
  const ruleIds = new Set<string>();
  const suffixRule = emailSuffixRuleId(token);
  if (suffixRule && !namesActionOrType(token, suffixRule)) ruleIds.add(suffixRule);
  for (const key of identifierLookupKeys(token)) {
    const ruleId = lookupAliasRuleId(key) ?? suffixAliasRuleId(key);
    if (!ruleId) {
      continue;
    }
    if (
      CONTEXT_GATED_ADDRESS_TOKENS.has(key) &&
      (!isBareAddressFieldDeclaration(line, tokenStartIndex) || namesNonPhysicalAddress(token))
    ) {
      continue;
    }
    // The address field of an email address model (`EmailAddress#address`) is the email.
    if (
      CONTEXT_GATED_ADDRESS_TOKENS.has(key) &&
      normalizeIdentifierToken(token) === key &&
      signalsOf("source-paths").has(filePath, "email_address_model_path")
    ) {
      ruleIds.add(EMAIL_ADDRESS_CONCEPT);
      continue;
    }
    if (
      CONTEXT_GATED_PASSWORD_TOKENS.has(key) &&
      !isPlainPasswordFieldDeclaration(line, filePath)
    ) {
      continue;
    }
    // A phone word inside a longer name that ends in something else names that thing
    // (`existing_phone_number_contact`, `phone_number_format`, `allow_mobile_webview`), not a
    // phone number. Names ending in a holder of the value (`phone_source_id`, `phone_info`,
    // `PHONE_NUMBER_FIELD`) still count.
    // A multi-word PascalCase name (`MFAEnrollPhoneParams`, `MobileOtpType`) is a type or
    // class, never a phone value; ALL_CAPS constants (`ATTENDEE_PHONE_NUMBER_FIELD`) still count.
    if (
      ruleId === "pd:TelephoneNumber" &&
      (NOT_PHONE_LAST_WORD.has(splitCamelCaseParts(token).slice(-1)[0] ?? "") ||
        (nameSignals().has(token, "pascal_case_name") && splitCamelCaseParts(token).length > 1))
    ) {
      continue;
    }
    // A multi-word name that starts with a flag or action word names a flag or a function
    // (`hideOrganizerEmail`, `noEmail`, `normalizeEmail`, `sendSmsToPhone`), not a value.
    if ((ruleId === "pd:EmailAddress" || ruleId === "pd:TelephoneNumber") && namesActionOrType(token, ruleId)) {
      continue;
    }
    // `mail` inside a longer name is a mail message (`inbound_mail`, `mail_subject`,
    // `html_mail_body`) unless an address word goes with it (`mail_from`, `sender_mail`) or
    // the line reads an address field (`SendMailOptions['from']`).
    if (key === "mail" && !MAIL_ADDRESS_COMPOUND(token) && !nameSignals().has(line, "mail_address_on_line")) {
      continue;
    }
    // A bare `mail` used as an object or constant (`Mail::Field`, `mail.to`, `mail(`) is
    // a mail message or mailer, not an address.
    if (key === "mail" && nameSignals().has(line.slice(tokenStartIndex + token.length), "mail_object_use")) {
      continue;
    }
    ruleIds.add(ruleId);
  }
  return [...ruleIds];
}
