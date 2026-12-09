/**
 * Dependency extraction for JVM build manifests.
 *
 * Covers Maven (`pom.xml`), Gradle in both the Groovy and Kotlin DSLs
 * (`build.gradle`, `build.gradle.kts`), and Gradle version catalogs
 * (`gradle/libs.versions.toml`).
 *
 * All three normalize to a Maven coordinate — `groupId:artifactId`, version
 * dropped. Unlike Go, that token is *not* what appears in an `import`
 * statement (`org.springframework.boot:spring-boot-starter-data-jpa` versus
 * `org.springframework.data.jpa.repository`), which is why JVM rules carry
 * `packageCoordinates` separately from `importPackages`.
 */

import YAML from "yaml";

import { getRuleEngine } from "../../rules";

import {
  allMatches,
  lineNumberAt,
  pushManifestSpan,
  type ManifestPackageSpan,
} from "../shared/manifest-span";

function normalizeCoordinate(
  groupId: string | undefined,
  artifactId: string | undefined,
): string | null {
  const group = groupId?.trim();
  const artifact = artifactId?.trim();
  if (!group || !artifact) return null;

  // Reject unresolved Maven/Gradle property placeholders (`${spring.group}`).
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(group)) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(artifact)) return null;

  return `${group}:${artifact}`;
}

function firstTagValue(block: string, tag: string): string | undefined {
  const match = block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return match?.[1];
}

/**
 * A parent pom's `<dependencyManagement>` only pins versions for its modules; the
 * modules that declare the dependency are the ones that use it (DATAP-782).
 */
function blankOutDependencyManagementKeepingLineNumbers(content: string): string {
  return content.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, (section) =>
    section.replace(/[^\n]/g, " "),
  );
}

/**
 * Maven `pom.xml`. The `<parent>` coordinate is included: on Spring Boot
 * projects it is `spring-boot-starter-parent`, which is often the clearest
 * statement of what the module is.
 */
export function extractCoordinatesFromPom(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];

  const parentMatch = content.match(/<parent>([\s\S]*?)<\/parent>/);
  if (parentMatch && parentMatch.index != null) {
    const coordinate = normalizeCoordinate(
      firstTagValue(parentMatch[1], "groupId"),
      firstTagValue(parentMatch[1], "artifactId"),
    );
    if (coordinate) {
      pushManifestSpan(
        spans,
        coordinate,
        lineNumberAt(content, parentMatch.index),
        lineNumberAt(content, parentMatch.index + parentMatch[0].length - 1),
      );
    }
  }

  const dependencyRegex = /<dependency>([\s\S]*?)<\/dependency>/g;
  const contentWithoutVersionPins = blankOutDependencyManagementKeepingLineNumbers(content);
  let match: RegExpExecArray | null;

  while ((match = dependencyRegex.exec(contentWithoutVersionPins)) !== null) {
    const block = match[1];

    // Test-scoped dependencies describe the test harness, not the service.
    const scope = firstTagValue(block, "scope");
    if (scope && scope.trim().toLowerCase() === "test") continue;

    const coordinate = normalizeCoordinate(
      firstTagValue(block, "groupId"),
      firstTagValue(block, "artifactId"),
    );
    if (coordinate) {
      pushManifestSpan(
        spans,
        coordinate,
        lineNumberAt(content, match.index),
        lineNumberAt(content, match.index + match[0].length - 1),
      );
    }
  }

  return spans;
}

/**
 * Gradle build scripts, Groovy and Kotlin DSL alike:
 *
 *   implementation 'org.postgresql:postgresql:42.7.1'
 *   implementation("org.postgresql:postgresql:42.7.1")
 *   implementation group: 'org.postgresql', name: 'postgresql'
 *
 * Version-catalog references (`implementation(libs.spring.boot.web)`) carry no
 * coordinate here; they resolve from `gradle/libs.versions.toml` instead.
 */
export function extractCoordinatesFromGradle(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];

  // The shapes (and the configurations that count) are rules in patterns/manifest-patterns.rules.yaml.
  const pack = getRuleEngine().pack("manifest-patterns", "manifest_pattern");
  const rules = pack.rules.filter((rule) => rule.languages.includes("jvm"));
  const regexesFor = (role: string): RegExp[] =>
    rules.filter((rule) => rule.outcome.role === role).flatMap((rule) => [...rule.regexes]);

  for (const regex of regexesFor("gradle_map_notation")) {
    for (const { match, index } of allMatches(regex, content)) {
      const coordinate = normalizeCoordinate(match[1], match[2]);
      if (coordinate) {
        pushManifestSpan(spans, coordinate, lineNumberAt(content, index));
      }
    }
  }

  for (const regex of regexesFor("gradle_string_notation")) {
    for (const { match, index } of allMatches(regex, content)) {
      const segments = match[1].split(":");
      if (segments.length < 2) continue;

      const coordinate = normalizeCoordinate(segments[0], segments[1]);
      if (coordinate) {
        pushManifestSpan(spans, coordinate, lineNumberAt(content, index));
      }
    }
  }

  return spans;
}

/**
 * Gradle version catalog (`gradle/libs.versions.toml`), `[libraries]` section:
 *
 *   postgres = { module = "org.postgresql:postgresql", version.ref = "pg" }
 *   jedis    = { group = "redis.clients", name = "jedis" }
 */
export function extractCoordinatesFromVersionCatalog(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  let inLibraries = false;
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    if (line.startsWith("[")) {
      inLibraries = line === "[libraries]";
      continue;
    }
    if (!inLibraries) continue;

    const moduleMatch = line.match(/\bmodule\s*=\s*"([^"]+)"/);
    if (moduleMatch) {
      const segments = moduleMatch[1].split(":");
      const coordinate = normalizeCoordinate(segments[0], segments[1]);
      if (coordinate) pushManifestSpan(spans, coordinate, i + 1);
      continue;
    }

    const groupMatch = line.match(/\bgroup\s*=\s*"([^"]+)"/);
    const nameMatch = line.match(/\bname\s*=\s*"([^"]+)"/);
    if (groupMatch && nameMatch) {
      const coordinate = normalizeCoordinate(groupMatch[1], nameMatch[1]);
      if (coordinate) pushManifestSpan(spans, coordinate, i + 1);
    }
  }

  return spans;
}

export interface SpringDatasourceRef {
  /** Property key, e.g. `spring.datasource.url`. */
  key: string;
  startLine: number;
  endLine: number;
  /**
   * Engine token to resolve against the shared driver table: the JDBC/R2DBC
   * sub-protocol (`postgresql`) or a URI scheme (`mongodb`, `redis`).
   */
  driver: string;
}

/** True when a Spring property key holds a datasource address (connection-strings pack, datasource_key rules). */
function isDatasourceKey(key: string): boolean {
  const pack = getRuleEngine().pack("connection-strings", "connection_hint");
  return pack.firstStringIn(pack.byOutcome("role").get("datasource_key") ?? [], key, { language: "jvm" }) !== undefined;
}

/**
 * Read the engine out of a Spring datasource URI.
 *
 * Only the driver token is returned. These values routinely embed credentials
 * (`jdbc:postgresql://user:password@host/db`), so the URI itself never leaves
 * this function.
 */
export function driverTokenFromUri(value: string): string | undefined {
  const trimmed = value.trim();

  const jdbcMatch = trimmed.match(/^(?:jdbc|r2dbc):([a-z0-9]+):/i);
  if (jdbcMatch) return jdbcMatch[1].toLowerCase();

  const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === "mongodb+srv") return "mongodb";
    return scheme;
  }

  return undefined;
}

/** `application.properties` — flat `key=value` lines. */
export function extractDatasourceRefsFromProperties(
  content: string,
): SpringDatasourceRef[] {
  const refs: SpringDatasourceRef[] = [];

  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;

    const separatorIndex = line.search(/[=:]/);
    if (separatorIndex === -1) continue;

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (!key || !value || !isDatasourceKey(key)) continue;

    const driver = driverTokenFromUri(value);
    if (driver) {
      refs.push({ key, driver, startLine: i + 1, endLine: i + 1 });
    }
  }

  return refs;
}

function flattenYamlNode(
  node: unknown,
  prefix: string,
  out: Array<{ key: string; value: string }>,
): void {
  if (node === null || node === undefined) return;

  if (typeof node === "string") {
    if (prefix) out.push({ key: prefix, value: node });
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) flattenYamlNode(item, prefix, out);
    return;
  }

  if (typeof node === "object") {
    for (const [childKey, childValue] of Object.entries(
      node as Record<string, unknown>,
    )) {
      flattenYamlNode(
        childValue,
        prefix ? `${prefix}.${childKey}` : childKey,
        out,
      );
    }
  }
}

/**
 * `application.yml` — nested, and frequently multi-document, since Spring
 * separates per-profile configuration with `---`.
 */
export function extractDatasourceRefsFromYaml(
  content: string,
): SpringDatasourceRef[] {
  let documents: unknown[];
  try {
    documents = YAML.parseAllDocuments(content).map((doc) => doc.toJS());
  } catch {
    return [];
  }

  const refs: SpringDatasourceRef[] = [];
  const flattened: Array<{ key: string; value: string }> = [];

  for (const document of documents) {
    flattenYamlNode(document, "", flattened);
  }

  const lines = content.split(/\r?\n/);
  let cursor = 0;
  for (const entry of flattened) {
    if (!isDatasourceKey(entry.key)) continue;
    const driver = driverTokenFromUri(entry.value);
    if (!driver) continue;
    const leaf = entry.key.split(".").pop() ?? entry.key;
    const leafPattern = new RegExp(`^\\s*${leaf.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`);
    let startLine = 1;
    for (let i = cursor; i < lines.length; i += 1) {
      if (leafPattern.test(lines[i] ?? "")) {
        startLine = i + 1;
        cursor = i + 1;
        break;
      }
    }
    refs.push({ key: entry.key, driver, startLine, endLine: startLine });
  }

  return refs;
}
