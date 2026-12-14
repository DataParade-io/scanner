import {
  pushManifestSpan,
  type ManifestPackageSpan,
} from "../shared/manifest-span";

function normalizePackageNameToken(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  const beforeMarker = s.split(";")[0]!.trim();
  const beforeAt = beforeMarker.includes(" @ ")
    ? beforeMarker.split(" @ ")[0]!.trim()
    : beforeMarker;
  const beforeExtras = beforeAt.split("[")[0]!.trim();

  const nameMatch = beforeExtras.match(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\b/);
  if (!nameMatch) return null;

  const token = nameMatch[1]!.toLowerCase();
  if (!token || token === "python") return null;
  return token;
}

function stripInlineComment(line: string): string {
  const idx = line.indexOf("#");
  if (idx === -1) return line;
  return line.slice(0, idx).trim();
}

function parseRequirementLineToPackageToken(line: string): string | null {
  const trimmed = stripInlineComment(line).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("-") || trimmed.startsWith("--")) {
    return null;
  }
  return normalizePackageNameToken(trimmed);
}

export function extractPackagesFromRequirementsTxt(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const token = parseRequirementLineToPackageToken(lines[i] ?? "");
    if (token) pushManifestSpan(spans, token, i + 1);
  }

  return spans;
}

function parseTomlArrayOfStrings(raw: string): string[] {
  const matches = raw.match(/["']([^"']+)["']/g);
  if (!matches) return [];
  return matches
    .map((m) => m.trim())
    .map((m) => m.replace(/^["']/, "").replace(/["']$/, ""));
}

/** Sections whose every key is a named list of requirement strings (extras, PEP 735 groups, PDM groups). */
const NAMED_LIST_SECTIONS: readonly string[] = [
  "project.optional-dependencies",
  "dependency-groups",
  "tool.pdm.dev-dependencies",
];

/**
 * True when the line starts a requirement list that the project declares: `dependencies` of `[project]`, any key of the
 * named-list sections (optional extras, dependency groups), and `dev-dependencies` of `[tool.uv]`.
 */
function arrayKeyDeclaresDependencies(section: string, line: string): boolean {
  const equals = line.indexOf("=");
  if (equals < 0) return false;
  const key = line.slice(0, equals).trim();
  if (section === "project") return key === "dependencies";
  if (section === "tool.uv") return key === "dev-dependencies";
  return NAMED_LIST_SECTIONS.includes(section) && key.length > 0;
}

/** True when the text after the opening bracket of a TOML array holds its closing bracket (brackets inside quotes, as in `celery[redis]`, do not count). */
function tomlArrayClosed(body: string): boolean {
  let depth = 1;
  let quote = "";
  let comment = false;
  for (const char of body) {
    if (char === "\n") comment = false;
    if (comment) continue;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "#") comment = true;
    else if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) return true;
    }
  }
  return false;
}

/** `{ include-group = "dev" }` inside a dependency group names another group, not a package. */
function withoutInlineTables(body: string): string {
  let result = "";
  let depth = 0;
  for (const char of body) {
    if (char === "{") depth += 1;
    else if (char === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) result += char;
  }
  return result;
}

export function extractPackagesFromPyprojectToml(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  const lines = content.split(/\r?\n/);

  let currentSection: string = "";

  const pushTokenFromSpec = (spec: string, lineNumber: number) => {
    const token = normalizePackageNameToken(spec);
    if (token) pushManifestSpan(spans, token, lineNumber);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;

    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1]!.trim();
      continue;
    }

    if (arrayKeyDeclaresDependencies(currentSection, line)) {
      const arrayMatch = line.match(/^[^=]+=\s*\[(.*)$/);
      if (!arrayMatch) continue;

      const firstPart = arrayMatch[1] ?? "";
      let arrayBody = firstPart;
      while (!tomlArrayClosed(arrayBody) && i + 1 < lines.length) {
        i += 1;
        arrayBody += `\n${lines[i]}`;
      }

      const strings = parseTomlArrayOfStrings(withoutInlineTables(arrayBody));
      const arrayStart = i - (arrayBody.split(/\r?\n/).length - 1);
      for (const spec of strings) {
        const relative = arrayBody
          .split(/\r?\n/)
          .findIndex((part) => part.includes(spec));
        pushTokenFromSpec(
          spec,
          relative === -1 ? i + 1 : arrayStart + relative + 1,
        );
      }
      continue;
    }

    const poetryDepsSections = [
      "tool.poetry.dependencies",
      "tool.poetry.dev-dependencies",
    ];
    const isGroupDeps =
      currentSection.startsWith("tool.poetry.group.") &&
      currentSection.endsWith(".dependencies");

    if (poetryDepsSections.includes(currentSection) || isGroupDeps) {
      const kv = line.match(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*=\s*(.+)$/);
      if (!kv) continue;
      const key = kv[1]!.trim();
      pushTokenFromSpec(key, i + 1);
    }
  }

  return spans;
}

export function extractPackagesFromPipfile(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  const lines = content.split(/\r?\n/);

  let currentSection: string | null = null;
  const pushKey = (key: string, lineNumber: number) => {
    const token = normalizePackageNameToken(key);
    if (token) pushManifestSpan(spans, token, lineNumber);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1] ?? null;
      continue;
    }

    if (!currentSection) continue;

    const isPkgSection =
      currentSection === "packages" || currentSection === "dev-packages";
    if (!isPkgSection) continue;

    const kv = line.match(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*=/);
    if (!kv) continue;
    pushKey(kv[1]!.trim(), i + 1);
  }

  return spans;
}

