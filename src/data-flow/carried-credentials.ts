/**
 * The credentials that a request carries but that the code at the call does not show (DATAP-1040).
 *
 * A client that is built with an `Authorization` header or a session cookie sends it with every
 * request, and a helper such as `self._params(...)` can add a token to each. For a call, this module
 * gives the lines that build its client and the lines of the helpers of the same file that it uses.
 * The caller reads those lines for credentials only: other data that they name can belong to
 * another request.
 */
import { personalDataAncestry, isPersonalDataConcept } from "../pii-signals/personal-data-taxonomy";
import { definitionLines, requestWindow, type FlowAuthenticationRules } from "./flow-authentication";
import { signalsOf } from "./rule-signals";
import { chainNames, splitPair, valuesOn } from "./vendor-client-calls";

const PACK = "vendor-client-calls";
const CREDENTIAL_CONCEPT = "pd:Authenticating";
const SELF_NAMES = new Set(["self", "this", "cls"]);
/** Helper to helper to client: `self._get(...)`, then `self._http.get(...)`, then the client it is built from. */
const MAX_STEPS = 2;
/** Lines of one call statement or one client construction. */
const MAX_STATEMENT_LINES = 25;

/** True for a password, a token, a secret and the other data that proves who someone is. */
export function isCredentialCategory(category: string): boolean {
  return isPersonalDataConcept(category) && personalDataAncestry(category).includes(CREDENTIAL_CONCEPT);
}

/** The lines of the statement that starts at `index`: up to the line that closes its parentheses. */
function statementLines(lines: readonly string[], index: number): number[] {
  const out: number[] = [];
  let depth = 0;
  for (let i = index; i < Math.min(lines.length, index + MAX_STATEMENT_LINES); i += 1) {
    out.push(i);
    for (const char of lines[i]!) {
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
    }
    if (depth <= 0) break;
  }
  return out;
}

/** Lines (0-based) that build the clients, or that belong to the helpers, of the calls at `calls`. */
export function carriedCredentialLines(
  lines: string[],
  calls: readonly number[],
  language: string,
  rules: FlowAuthenticationRules,
): Set<number> {
  const read = new Set<number>();
  const followed = new Set<string>();

  const followClient = (name: string, isMember: boolean, call: number): void => {
    const window = isMember ? undefined : new Set(requestWindow(lines, call, rules));
    lines.forEach((line, index) => {
      if (!line.includes(name)) return;
      // A plain name is the client of this function or of the module, not one of another function.
      if (window && !window.has(index) && line.trimStart() !== line) return;
      for (const pair of valuesOn(PACK, line, language, "client_construction")) {
        const [bound, callee] = splitPair(pair);
        if (bound !== name || !signalsOf(PACK).has(callee, "http_client_construction")) continue;
        for (const i of statementLines(lines, index)) read.add(i);
      }
    });
  };

  const follow = (call: number, steps: number): void => {
    for (const index of statementLines(lines, call)) {
      for (const chain of valuesOn(PACK, lines[index]!, language, "call_chain")) {
        const names = chainNames(chain);
        const isMember = SELF_NAMES.has(names[0]!);
        const receiver = names[names.length - 2]!;
        if (!SELF_NAMES.has(receiver)) {
          followClient(receiver, isMember, index);
          continue;
        }
        const helper = names[names.length - 1]!;
        if (steps === 0 || followed.has(helper)) continue;
        followed.add(helper);
        const start = definitionLines(lines, helper, rules)[0];
        if (start === undefined) continue;
        // The parameters can take several lines. The body starts after them.
        const signatureEnd = statementLines(lines, start).pop()!;
        for (const i of requestWindow(lines, signatureEnd, { maxLinesBefore: signatureEnd - start, linesAfter: rules.helperLines })) {
          read.add(i);
          if (i > signatureEnd) follow(i, steps - 1);
        }
      }
    }
  };

  for (const call of calls) follow(call, MAX_STEPS);
  return read;
}
