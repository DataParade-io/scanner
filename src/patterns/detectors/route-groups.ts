import { apiGroupDisplayName, apiGroupProperties, wordsOfName } from "../../classifier/api-group";
import { detectorSignals } from "./detector-signals";

/**
 * Helpers that decide which controller, router or resource a route line belongs to (components
 * round 2). The shapes of each framework (what a router declaration looks like, which path
 * segment is the resource) are rules in patterns/routes.rules.yaml, and the word lists
 * (role words such as `routes`, file names that carry no name) are signals of
 * patterns/detector-signals.rules.yaml. This module holds only the naming and the keys, so that
 * every language names a group the same way.
 */

function posix(filePath: string): string {
  return filePath.split("\\").join("/");
}

function withoutExtension(base: string): string {
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function isRoleWord(word: string): boolean {
  return detectorSignals().has(word.toLowerCase(), "route_role_word");
}

function isEmptyStem(stem: string): boolean {
  return detectorSignals().has(stem.toLowerCase(), "route_empty_file_stem");
}

function isContainerDirectory(name: string): boolean {
  return detectorSignals().has(name.toLowerCase(), "route_container_directory");
}

function meaningfulWords(raw: string): string[] {
  return wordsOfName(raw).filter((word) => !isRoleWord(word));
}

/** True for the application object of a framework (`app`, `server`), as opposed to a router. */
export function isApplicationReceiver(receiver: string | undefined): boolean {
  return receiver !== undefined && detectorSignals().has(receiver.toLowerCase(), "route_application_receiver");
}

/**
 * The name of the resource that a file serves: `routes/user.routes.ts` is `user`, `orders/index.js`
 * is `orders`, `pontoon/teams/urls.py` is `teams`. Role words (routes, controller, urls ...) do not
 * count. Returns undefined when neither the file nor its directories name anything.
 */
export function resourceNameOfFile(filePath: string): string | undefined {
  const parts = posix(filePath).split("/").filter(Boolean);
  const file = parts.pop();
  if (!file) return undefined;
  const stem = withoutExtension(file);
  if (!isEmptyStem(stem)) {
    const words = meaningfulWords(stem);
    if (words.length > 0) return words.join("_");
  }
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const directory = parts[i]!;
    if (isContainerDirectory(directory)) continue;
    const words = meaningfulWords(directory);
    if (words.length > 0) return words.join("_");
  }
  return undefined;
}

/**
 * A group for the routes of one file (a router module, a urls file). A file whose name says
 * nothing (`index.js`, `urls.py`, `views.py`) is keyed by its directory, so the urls file and the
 * views file of one Django app are the same group.
 */
export function apiGroupOfFile(filePath: string): Record<string, unknown> {
  const normalized = posix(filePath);
  const parts = normalized.split("/");
  const stem = withoutExtension(parts[parts.length - 1] ?? normalized);
  const key = isEmptyStem(stem) ? `dir:${parts.slice(0, -1).join("/").toLowerCase()}` : `file:${withoutExtension(normalized).toLowerCase()}`;
  const name = resourceNameOfFile(normalized) ?? stem;
  return apiGroupProperties({ key, name: apiGroupDisplayName(name) });
}

/** A group for a named class, router variable or resource: `OrdersController` is `Orders API`, `users` is `Users API`. */
export function apiGroupOfName(scope: string, name: string): Record<string, unknown> {
  const words = wordsOfName(name);
  const last = words[words.length - 1];
  if (words.length > 1 && last !== undefined && isRoleWord(last)) words.pop();
  return apiGroupProperties({
    key: `${scope.toLowerCase()}::${name.toLowerCase()}`,
    name: apiGroupDisplayName(words.join("_")),
  });
}

function isVersionSegment(segment: string): boolean {
  if (segment.length < 2 || (segment[0] !== "v" && segment[0] !== "V")) return false;
  for (let i = 1; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if ((ch < "0" || ch > "9") && ch !== ".") return false;
  }
  return true;
}

function isParameterSegment(segment: string): boolean {
  const first = segment[0]!;
  return first === "{" || first === "<" || first === ":" || first === "[" || first === "(" || first === "*" || first === "$";
}

/**
 * The resource that a URL path names: the first static segment after the common prefixes
 * (`api`, a version such as `v1`). A path that starts with a parameter names nothing.
 * `/api/v1/users/{id}` is `users`. A namespace segment joins the resource after it:
 * `/admin/users` is `admin_users`, `/admin` and `/admin/{id}` are `admin`.
 */
export function firstResourceSegment(routePath: string): string | undefined {
  let namespace: string | undefined;
  for (const raw of routePath.split("/")) {
    const segment = raw.trim();
    if (!segment) continue;
    if (namespace === undefined) {
      if (isVersionSegment(segment)) continue;
      if (detectorSignals().has(segment.toLowerCase(), "route_prefix_segment")) continue;
    }
    if (isParameterSegment(segment)) return namespace;
    const words = wordsOfName(segment);
    if (words.length === 0) continue;
    const name = words.join("_");
    if (namespace !== undefined) return `${namespace}_${name}`;
    if (detectorSignals().has(segment.toLowerCase(), "route_namespace_segment")) {
      namespace = name;
      continue;
    }
    return name;
  }
  return namespace;
}

function isIdentifierChar(ch: string | undefined): boolean {
  return ch !== undefined && ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "_");
}

/** The identifier before the dot that precedes `index` (`r` for `r.Get("/x"` when index is at `Get`), or at `index` itself. */
export function receiverBefore(text: string, index: number): string | undefined {
  let end = index;
  if (text[end] === ".") {
    // The match starts at the dot: the receiver ends here.
    let start = end;
    while (start > 0 && isIdentifierChar(text[start - 1])) start -= 1;
    return start < end ? text.slice(start, end) : undefined;
  }
  if (!isIdentifierChar(text[end]) || text[end - 1] !== ".") {
    // The match starts at the receiver itself.
    let stop = end;
    while (isIdentifierChar(text[stop])) stop += 1;
    return text[stop] === "." && stop > end ? text.slice(end, stop) : undefined;
  }
  end -= 1;
  let start = end;
  while (start > 0 && isIdentifierChar(text[start - 1])) start -= 1;
  return start < end ? text.slice(start, end) : undefined;
}


/** Joins two URL path parts with one slash. */
export function joinPaths(prefix: string, routePath: string): string {
  if (!prefix) return routePath;
  return `${prefix.endsWith("/") ? prefix.slice(0, -1) : prefix}/${routePath.startsWith("/") ? routePath.slice(1) : routePath}`;
}

