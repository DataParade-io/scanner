import type { FileInfo, SourceLocation } from "../../core/types/file";
import { signalsOf } from "../../data-flow/rule-signals";
import { stripCommentsPreservingLayout } from "../shared/strip-comments";
import { loadRubyPatternConfig } from "./ruby-rules";

export interface RubyRequireEntry {
  path: string;
  location: SourceLocation;
}

/** A constant path the code refers to (`Twilio::REST::Client`), where it is not declared by the file itself. */
export interface RubyConstantEntry {
  path: string;
  location: SourceLocation;
}

export interface RubyClassEntry {
  name: string;
  kind: "class" | "module";
  baseType?: string;
  location: SourceLocation;
}

export interface RubyMethodEntry {
  name: string;
  className?: string;
  location: SourceLocation;
}

export interface RubyCallEntry {
  callee: string;
  argumentsSnippet: string;
  location: SourceLocation;
}

export interface RubySourceFileModel {
  file: FileInfo;
  normalizedPath: string;
  strippedContent: string;
  requires: RubyRequireEntry[];
  /** Constant paths the code uses. A gem is loaded by Bundler, so its constants are often the only sign of it in a source file. */
  constants: RubyConstantEntry[];
  classes: RubyClassEntry[];
  methods: RubyMethodEntry[];
  calls: RubyCallEntry[];
  warnings: string[];
}

const REQUIRE_REGEX = /^\s*(?:require|require_relative)\s+['"]([^'"]+)['"]/;
const CLASS_REGEX =
  /^\s*class\s+([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)\s*(?:<\s*([A-Za-z_:][\w:]*))?/;
const MODULE_REGEX = /^\s*module\s+([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)/;
// A constant path: capitalised segments joined by `::`, not the part of a longer name or of a method call.
const CONSTANT_PATH_REGEX = /(?<![\w:.@$'"])(?:::)?([A-Z][A-Za-z0-9]*(?:::[A-Z][A-Za-z0-9]*)*)/g;
const METHOD_DEF_REGEX = /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/;
const NEW_CALL_REGEX = /\bnew\s+([A-Za-z_:][\w:]*)\s*(?:\(|$)/g;

function normalizePath(p: string): string {
  if (!p) return "";
  const normalized = p.split("\\").join("/");
  return normalized.replace(/^\.\/+/, "");
}

function emptyModel(
  file: FileInfo,
  normalizedPath: string,
  warnings: string[],
): RubySourceFileModel {
  return {
    file,
    normalizedPath,
    strippedContent: "",
    requires: [],
    constants: [],
    classes: [],
    methods: [],
    calls: [],
    warnings,
  };
}

function isSkippedRubyPath(normalizedPath: string): boolean {
  return signalsOf("source-paths").has(normalizedPath, "ruby_skipped_path");
}

function locationAt(
  filePath: string,
  lineNumber: number,
  code: string,
): SourceLocation {
  return {
    filePath,
    startLine: lineNumber,
    endLine: lineNumber,
    code,
  };
}

function extractCallsFromLine(
  line: string,
  filePath: string,
  lineNumber: number,
): RubyCallEntry[] {
  const calls: RubyCallEntry[] = [];
  const loc = locationAt(filePath, lineNumber, line.trim());

  for (const match of line.matchAll(NEW_CALL_REGEX)) {
    calls.push({
      callee: `new ${match[1]}`,
      argumentsSnippet: "",
      location: loc,
    });
  }

  for (const regex of loadRubyPatternConfig().recordedCallRegexes) {
    const recorded = regex.exec(line);
    if (recorded) {
      calls.push({ callee: recorded[0], argumentsSnippet: "", location: loc });
    }
  }

  return calls;
}

export function parseRubySourceFile(file: FileInfo): RubySourceFileModel {
  const warnings: string[] = [];
  const normalizedPath = normalizePath(file.path);

  if (file.language !== "ruby") {
    warnings.push(
      `Unsupported language '${file.language}' for Ruby parser in file '${file.path}'.`,
    );
    return emptyModel(file, normalizedPath, warnings);
  }

  if (isSkippedRubyPath(normalizedPath)) {
    return emptyModel(file, normalizedPath, warnings);
  }

  const strippedContent = stripCommentsPreservingLayout(file.content, {
    hashComments: true,
    cStyleComments: false,
  });
  const lines = strippedContent.split(/\r?\n/);
  const requires: RubyRequireEntry[] = [];
  const constants: RubyConstantEntry[] = [];
  const classes: RubyClassEntry[] = [];
  const methods: RubyMethodEntry[] = [];
  const calls: RubyCallEntry[] = [];

  let currentClass: string | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    const lineNumber = i + 1;
    const loc = locationAt(file.path, lineNumber, trimmed);

    const requireMatch = REQUIRE_REGEX.exec(trimmed);
    if (requireMatch) {
      requires.push({ path: requireMatch[1], location: loc });
    }

    const classMatch = CLASS_REGEX.exec(trimmed);
    if (classMatch) {
      currentClass = classMatch[1];
      classes.push({
        name: classMatch[1],
        kind: "class",
        baseType: classMatch[2],
        location: loc,
      });
    }

    const moduleMatch = MODULE_REGEX.exec(trimmed);
    if (moduleMatch) {
      currentClass = moduleMatch[1];
      classes.push({
        name: moduleMatch[1],
        kind: "module",
        location: loc,
      });
    }

    if (/^\s*end\s*$/.test(trimmed)) {
      currentClass = undefined;
    }

    const methodMatch = METHOD_DEF_REGEX.exec(trimmed);
    if (methodMatch) {
      methods.push({
        name: methodMatch[1],
        className: currentClass,
        location: loc,
      });
    }

    if (!requireMatch && !classMatch && !moduleMatch) {
      for (const constant of trimmed.matchAll(CONSTANT_PATH_REGEX)) {
        constants.push({ path: constant[1], location: loc });
      }
    }

    calls.push(...extractCallsFromLine(line, file.path, lineNumber));
  }

  // A module or class that the file declares by one name is a namespace of its own: the constants under it are not a gem's.
  const declared = new Set(classes.filter((entry) => !entry.name.includes("::")).map((entry) => entry.name));
  const seenConstants = new Set<string>();
  const usedConstants = constants.filter((entry) => {
    if (declared.has(entry.path.split("::")[0] ?? "") || seenConstants.has(entry.path)) return false;
    seenConstants.add(entry.path);
    return true;
  });

  return {
    file,
    normalizedPath,
    strippedContent,
    requires,
    constants: usedConstants,
    classes,
    methods,
    calls,
    warnings,
  };
}

/** True for the Rails database config file; the path rule is the database_yml entry of the db-clients pack. */
export function isRailsDatabaseYmlPath(normalizedPath: string): boolean {
  return loadRubyPatternConfig().databaseYml.filePathRegex.test(normalizedPath);
}

export function normalizeRubyPath(filePath: string): string {
  return normalizePath(filePath);
}

export { isSkippedRubyPath };
