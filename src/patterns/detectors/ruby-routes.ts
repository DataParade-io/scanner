import type { PatternContext } from "../engine";
import type { RawFinding } from "../../core/types/detection";
import type { RubyRouteFrameworkConfig, RubyRouteRegex } from "../../analyzers/ruby/ruby-rules";
import { apiGroupDisplayName, apiGroupProperties } from "../../classifier/api-group";
import { regexRuleField } from "../../rules/provenance";

/**
 * Reads a Rails route file (config/routes.rb) and gives each route to the controller it belongs
 * to (components round 1). A route statement names its controller (`to: "users#show"`,
 * `controller: "users"`, `resources :users`) or takes the one of the block around it
 * (`resources :users do ... end`, `controller :users do ... end`, `member do ... end`). A
 * `namespace` or a `module:` option puts the controller in a module (`admin/users`).
 *
 * This file owns the nesting. What a statement looks like (a verb, `resources`, a block opener,
 * `end`, a redirect) is in the rules of patterns/routes.rules.yaml, picked by `route_kind`.
 * A route with no controller (a redirect, a proc, a Rack app, a mount) makes no finding.
 */

interface Frame {
  /** A block that exists only in test or development: its routes are not the application's. */
  skip: boolean;
  /** The module of the controllers inside: `namespace :admin` adds `admin`. */
  modulePath: string[];
  /** The controller of the routes inside (`resources :users do`), with its module. */
  controller?: string;
}

interface Statement {
  text: string;
  startLine: number;
}

function stripTrailingComment(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}

/** Open brackets of a statement, so that a call split over lines stays one statement. */
function bracketDepth(text: string): number {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
  }
  return depth;
}

function continuesOnNextLine(text: string): boolean {
  return text.endsWith(",") || text.endsWith("\\") || text.endsWith("=>") || bracketDepth(text) > 0;
}

function statementsOf(lines: string[]): Statement[] {
  const statements: Statement[] = [];
  let i = 0;
  while (i < lines.length) {
    const first = stripTrailingComment(lines[i]!).trim();
    if (!first) {
      i += 1;
      continue;
    }
    const startLine = i + 1;
    let text = first;
    while (continuesOnNextLine(text) && i + 1 < lines.length) {
      i += 1;
      const next = stripTrailingComment(lines[i]!).trim();
      if (next) text = `${text} ${next}`;
    }
    statements.push({ text, startLine });
    i += 1;
  }
  return statements;
}

interface KindHit {
  regex: RubyRouteRegex;
  match: RegExpExecArray;
  group?: string;
}

function hitOf(regexes: RubyRouteRegex[], kind: string, text: string): KindHit | undefined {
  for (const regex of regexes) {
    if (regex.routeKind !== kind) continue;
    const match = regex.regex.exec(text);
    if (!match) continue;
    return { regex, match, group: regex.pathGroup != null ? match[regex.pathGroup] : undefined };
  }
  return undefined;
}

function segmentsOf(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0);
}

function controllerKey(modulePath: string[], controller: string): string {
  return [...modulePath, ...segmentsOf(controller)].join("/").toLowerCase();
}

export function detectRailsRouteGroups(
  ctx: PatternContext,
  fw: RubyRouteFrameworkConfig,
  lines: string[],
): RawFinding[] {
  const regexes = fw.routeRegexes;
  const findings: RawFinding[] = [];
  const stack: Frame[] = [{ skip: false, modulePath: [] }];

  for (const statement of statementsOf(lines)) {
    const text = statement.text;
    const top = stack[stack.length - 1]!;

    if (hitOf(regexes, "block_end", text)) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const next: Frame = { ...top, modulePath: [...top.modulePath] };
    const testOnly = hitOf(regexes, "test_only", text) !== undefined;
    const skip = top.skip || testOnly;
    if (testOnly) next.skip = true;

    const used: RegExp[] = [];
    let group: { key: string; label?: string } | undefined;
    let httpMethod: string | undefined;
    let routeKind = "";

    const moduleOption = hitOf(regexes, "module_option", text);
    const namespace = hitOf(regexes, "namespace", text);
    const controllerBlock = hitOf(regexes, "controller_block", text);
    const resources = hitOf(regexes, "resources", text) ?? hitOf(regexes, "resource", text);
    const engine = hitOf(regexes, "engine", text);
    const inlineBlock = hitOf(regexes, "inline_block", text);
    const verb = hitOf(regexes, "verb", text);

    const statementModule = moduleOption?.group ? [...top.modulePath, ...segmentsOf(moduleOption.group)] : top.modulePath;

    const targetController = (): string | undefined => {
      if (hitOf(regexes, "no_controller", text)) return undefined;
      const target = hitOf(regexes, "target", text);
      if (target?.group) {
        used.push(target.regex.regex);
        return controllerKey(statementModule, target.group);
      }
      const option = hitOf(regexes, "controller_option", text);
      if (option?.group) {
        used.push(option.regex.regex);
        return controllerKey(statementModule, option.group);
      }
      return undefined;
    };

    if (hitOf(regexes, "mount", text)) {
      // A Rack app mounted at a path (Sidekiq, Logster) is not a controller of the application.
    } else if (namespace?.group) {
      next.modulePath = [...top.modulePath, ...segmentsOf(namespace.group)];
      next.controller = undefined;
    } else if (controllerBlock?.group) {
      next.modulePath = statementModule;
      next.controller = controllerKey(statementModule, controllerBlock.group);
    } else if (resources?.group) {
      const own = hitOf(regexes, "controller_option", text);
      const key = controllerKey(statementModule, own?.group ?? resources.group);
      used.push(resources.regex.regex);
      if (own) used.push(own.regex.regex);
      next.modulePath = statementModule;
      next.controller = key;
      routeKind = hitOf(regexes, "resources", text) ? "resources" : "resource";
      group = { key };
    } else if (engine) {
      used.push(engine.regex.regex);
      routeKind = "engine";
      group = { key: engine.regex.groupName?.toLowerCase() ?? "engine", label: engine.regex.groupName };
    } else if (inlineBlock || verb) {
      const hit = verb ?? inlineBlock!;
      used.push(hit.regex.regex);
      routeKind = verb ? "verb" : "inline_block";
      if (verb?.match[1]) {
        const word = verb.match[1].toLowerCase();
        httpMethod = word === "root" ? "GET" : word === "match" ? "ANY" : word.toUpperCase();
      }
      const key =
        targetController() ??
        (hitOf(regexes, "no_controller", text) ? undefined : top.controller) ??
        (hitOf(regexes, "no_controller", text) || top.modulePath.length === 0 ? undefined : top.modulePath.join("/").toLowerCase());
      if (key) group = { key };
    } else if (moduleOption) {
      next.modulePath = statementModule;
    }

    if (group && !skip) {
      const path = hitOf(regexes, "path", text)?.group;
      const name = group.label ? `${group.label} API` : apiGroupDisplayName(group.key);
      findings.push({
        pattern: fw.patternId,
        name,
        confidence: fw.confidence,
        location: {
          filePath: ctx.file.path,
          startLine: statement.startLine,
          endLine: statement.startLine,
          code: text.slice(0, 200),
        },
        ...regexRuleField(...used),
        properties: {
          framework: fw.id,
          httpMethods: httpMethod ? [httpMethod] : [],
          ...(path ? { path: path.startsWith("/") ? path : `/${path}` } : {}),
          routeKind,
          ...apiGroupProperties({ key: group.key, name }),
        },
      });
    }

    if (hitOf(regexes, "block_keyword", text) || hitOf(regexes, "block_do", text)) {
      stack.push(next);
    }
  }

  return findings;
}
