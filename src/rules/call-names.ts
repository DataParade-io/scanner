/**
 * Matchers built from the name lists of a rule pack (DATAP-1004 step 4).
 *
 * The lists are data: `call_names` of an entry in a section pack (patterns/db-clients.rules.yaml,
 * external-apis, env-config, serverless-handlers). The detectors of the language packs
 * ask "does this file call one of these names". This module is the one place that turns a
 * list into a matcher, so a detector holds no regex of its own. It decides nothing about code:
 * which names count is in the pack.
 */

/** Escape the characters of a literal that a regex reads as syntax. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A regex that matches any of the literals. */
export function literalsRegex(literals: readonly string[]): RegExp {
  return new RegExp(literals.map(escapeRegex).join("|"));
}

/** How a call looks in one language: what may come before the name and what opens the call. */
export interface CallShape {
  /** A character class for the character before a name; a name inside a longer word does not count. */
  before: string;
  /** A character class for the character after the name (open parenthesis, brace, generics). */
  opens: string;
}

export const CALL_SHAPES = {
  cpp: { before: "[^A-Za-z0-9_]", opens: "[({]" },
  csharp: { before: "[^A-Za-z0-9_]", opens: "[<({]" },
  go: { before: "[^A-Za-z0-9_.]", opens: "[({]" },
  jvm: { before: "[^A-Za-z0-9_.]", opens: "[({<]" },
} as const satisfies Record<string, CallShape>;

/** A regex for `name(` or `name{` after a character that does not continue a word. */
export function callNamesRegex(callNames: readonly string[], shape: CallShape): RegExp {
  return new RegExp(`(?:^|${shape.before})(?:${callNames.map(escapeRegex).join("|")})\\s*${shape.opens}`);
}

/**
 * PHP call names:
 * - A trailing `(` or `{` is dropped, so a list can name `config` or `config(`.
 * - `new Class` also matches `new \Class`.
 * - A name that ends in `::` matches any static method (`Eloquent::unguard()`).
 * - A name that starts with `->` allows a receiver before the arrow (`$c->get(`).
 */
export function phpCallNamesRegex(callNames: readonly string[]): RegExp {
  const parts = callNames
    .filter((name): name is string => typeof name === "string" && name.length > 0)
    .map((raw) => {
      const name = raw.replace(/[({]+$/, "");
      if (!name) return null;
      if (name.startsWith("new ")) {
        return `new\\s+\\\\?${escapeRegex(name.slice(4).replace(/^\\+/, ""))}`;
      }
      if (name.endsWith("::")) return `${escapeRegex(name)}\\w+`;
      if (name.startsWith("->")) return `\\??${escapeRegex(name)}`;
      return escapeRegex(name);
    })
    .filter((part): part is string => part != null);

  if (parts.length === 0) return /(?!)/; // never matches

  if (parts.every((part) => part.includes("->"))) {
    return new RegExp(`(?:${parts.join("|")})\\s*[({]`);
  }
  // A mix: an arrow part needs no prefix guard, the others must not continue a word.
  const alternation = parts
    .map((part) => (part.includes("->") ? part : `(?:^|[^A-Za-z0-9_\\\\])${part}`))
    .join("|");
  return new RegExp(`(?:${alternation})\\s*[({]`);
}

/** `new \Foo` becomes `new Foo`, so a fully qualified class name matches a configured call name. */
export function normalizePhpCallee(callee: string): string {
  return callee.replace(/^new\s+\\+/, "new ");
}
