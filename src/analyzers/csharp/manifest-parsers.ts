/**
 * Dependency extraction for .NET project manifests.
 *
 * Covers SDK-style project files (`<PackageReference Include="..." />`),
 * central package management (`Directory.Packages.props`), legacy
 * `packages.config`, and Paket dependency files.
 */

import { getRuleEngine } from "../../rules";
import {
  jsonObjectKeySpans,
  lineNumberAt,
  pushManifestSpan,
  type ManifestPackageSpan,
} from "../shared/manifest-span";

function normalizePackageToken(raw: string): string | null {
  const token = raw.trim();
  if (!token) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(token)) return null;
  return token;
}

/**
 * `*.csproj` / `*.fsproj` / `*.vbproj` / `Directory.Packages.props`:
 * `<PackageReference Include="Stripe.net" Version="43.0.0" />` and the
 * central-package-management `<PackageVersion Include="..." />` form.
 */
export function extractPackagesFromProjectFile(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  const regex =
    /<(?:PackageReference|PackageVersion|GlobalPackageReference)\s[^>]*(?:Include|Update)\s*=\s*"([^"]+)"/g;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const token = normalizePackageToken(match[1]);
    if (!token) continue;
    pushManifestSpan(spans, token, lineNumberAt(content, match.index));
  }

  return spans;
}

/** Legacy `packages.config`: `<package id="Newtonsoft.Json" version="13.0.1" />`. */
export function extractPackagesFromPackagesConfig(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  const regex = /<package\s[^>]*id\s*=\s*"([^"]+)"/g;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const token = normalizePackageToken(match[1]);
    if (!token) continue;
    pushManifestSpan(spans, token, lineNumberAt(content, match.index));
  }

  return spans;
}

/** `paket.dependencies`: `nuget Stripe.net >= 43.0`. */
export function extractPackagesFromPaketDependencies(
  content: string,
): ManifestPackageSpan[] {
  const spans: ManifestPackageSpan[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "").trim();
    if (!line || line.startsWith("#")) continue;

    const match = line.match(/^nuget\s+([A-Za-z0-9][A-Za-z0-9_.-]*)/i);
    if (!match) continue;

    const token = normalizePackageToken(match[1]);
    if (token) pushManifestSpan(spans, token, i + 1);
  }

  return spans;
}

export interface AppSettingsConnectionString {
  /** The key under `ConnectionStrings`, e.g. `DefaultConnection`. */
  name: string;
  databaseType: string;
  startLine: number;
  endLine: number;
}

/**
 * Infer the engine behind an ADO.NET-style connection string.
 *
 * Only the inferred engine is returned — connection strings routinely embed
 * credentials, so the raw value never leaves this function.
 */
export function inferDatabaseTypeFromConnectionString(value: string): string {
  // The connection-string options and ports that name each engine are rules in
  // patterns/connection-strings.rules.yaml, tried in order; the first match wins.
  const pack = getRuleEngine().pack("connection-strings", "connection_hint");
  const hit = pack.firstStringIn(pack.byOutcome("role").get("database_type") ?? [], value, { language: "csharp" });
  return hit?.outcome.database_type ?? pack.settings.fallback_database_type;
}

/**
 * `appsettings*.json` — the `ConnectionStrings` section names the databases a
 * .NET service talks to, which is often the only place they are declared.
 */
export function extractConnectionStringsFromAppSettings(
  content: string,
): AppSettingsConnectionString[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== "object") return [];

  const section = (parsed as { ConnectionStrings?: unknown }).ConnectionStrings;
  if (!section || typeof section !== "object") return [];

  const keyLines = new Map(
    jsonObjectKeySpans(content, ["ConnectionStrings"], (key) => key).map(
      (span) => [span.name, span] as const,
    ),
  );

  const results: AppSettingsConnectionString[] = [];
  for (const [name, value] of Object.entries(
    section as Record<string, unknown>,
  )) {
    if (typeof value !== "string" || !value.trim()) continue;
    const span = keyLines.get(name);
    results.push({
      name,
      databaseType: inferDatabaseTypeFromConnectionString(value),
      startLine: span?.startLine ?? 1,
      endLine: span?.endLine ?? 1,
    });
  }

  return results;
}

