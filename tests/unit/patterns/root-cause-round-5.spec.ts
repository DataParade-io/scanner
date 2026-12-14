/**
 * Root-cause round 5 of the third-party evaluation: a host that ends in a placeholder, URLs with a run-time path, vendors that a
 * framework selects by a driver or a provider list, a package imported with `import()`, and a project's own services. The shapes
 * are in patterns/external-hosts.rules.yaml and patterns/third-party-routes.rules.yaml; these tests pin the mechanisms, each with
 * the near misses that keep precision.
 */
import type { FileInfo } from "../../../src/core/types/file";
import { matchPatterns } from "../../../src/patterns/engine";
import { detectConfigDrivers } from "../../../src/patterns/detectors/config-drivers";
import { buildCodeModel } from "../../../src/analyzers/typescript/parser";

function file(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() ?? path, language, size: content.length, content };
}

function hostFindings(source: FileInfo): Array<{ name: string; line: number; source: unknown }> {
  const findings =
    source.language === "yaml"
      ? detectConfigDrivers({ path: source.path, language: "yaml", content: source.content }, source)
      : matchPatterns({ language: source.language, file: source, includeThirdPartyHttpLinePatterns: true });
  return findings
    .filter((f) => f.properties?.hostSource !== undefined)
    .map((f) => ({ name: f.name, line: f.location.startLine, source: f.properties?.hostSource }));
}
const names = (source: FileInfo): string[] => hostFindings(source).map((f) => f.name);

describe("a URL with a run-time path and a static vendor host", () => {
  it("names the vendor when a call takes the URL, a template ends the host, or a picture is built", () => {
    const retell = file("lib/retell.ts", "typescript", ["export const f = (e: string) => fetch(`https://api.retellai.com${e}`, { method: 'GET' });"]);
    expect(matchPatterns({ language: "typescript", file: retell, includeThirdPartyHttpLinePatterns: true }).map((f) => f.name)).toEqual(["retell_ai"]);
    expect(
      names(file("lib/os.ts", "typescript", ["const r = await externalRequest(", "  `https://api.opensea.io/api/v1/asset/${t}/${a}/?format=json`,", "  { method: 'GET' });"])),
    ).toEqual(["opensea"]);
    expect(names(file("lib/avatar.ts", "typescript", ["export function getPlaceholderAvatar(name: string) {", "  return `https://eu.ui-avatars.com/api/?name=${encodeURIComponent(name)}`;", "}"]))).toEqual([
      "ui_avatars",
    ]);
    expect(names(file("app/job.rb", "ruby", ['favicon_url = "https://www.google.com/s2/favicons?domain=#{company.domain}&sz=256"']))).toHaveLength(1);
    expect(names(file("wp/link.php", "php", ["$url = 'https://secure.gravatar.com/avatar/' . $email_hash;"]))).toEqual(["gravatar"]);
  });

  it("near miss: links, redirects, logs, a host that is built, a static URL, a code host link, a name that is not a picture", () => {
    expect(names(file("a.ts", "typescript", ["window.open(`https://twitter.com/intent/tweet?text=${text}`);"]))).toEqual([]);
    expect(names(file("a.tsx", "typescript", ["const l = <a href={`https://acme-social.example/${handle}`}>x</a>;"]))).toEqual([]);
    expect(names(file("a.rb", "ruby", ['logger.info("https://api.acme-widgets.io/v1/#{id}")']))).toEqual([]);
    expect(names(file("a.ts", "typescript", ["const u = `https://${tenant}.acme-widgets.io/api/${id}`;"]))).toEqual([]);
    expect(names(file("a.ts", "typescript", ["const label = `https://github.com/${repo}`;"]))).toEqual([]);
    expect(names(file("a.ts", "typescript", ["const l = encodeURI(`https://outlook.acme-mail.example/compose?subject=${s}`);"]))).toEqual([]);
    expect(names(file("a.ts", "typescript", ['const h = `<iframe allow="picture-in-picture" src="https://player.acme-video.example/video/${id}"></iframe>`;']))).toEqual([]);
    expect(names(file("a.tsx", "typescript", ["<img alt='logo' src={`https://models.acme-assets.example/logos/${provider}.svg`} />"]))).toEqual([]);
    expect(names(file("a.ts", "typescript", ["export function title() {", "  return `https://acme-widgets.io/${slug}`;", "}"]))).toEqual([]);
  });
});

describe("vendors selected by a driver or a provider list", () => {
  it("reads the providers a Laravel AI application can route to", () => {
    const settings = file("app/Values/AiSettings.php", "php", [
      "use Laravel\\Ai\\Enums\\Lab;",
      "final class AiSettings {",
      "    public const array PROVIDERS = [",
      "        Lab::OpenAI,",
      "        Lab::Anthropic,",
      "        Lab::xAI,",
      "        Lab::Unknown,",
      "    ];",
      "}",
    ]);
    expect(names(settings).sort()).toEqual(["anthropic", "openai", "xai"]);
    // Near miss: the same enum in a file that does not import the package.
    expect(names(file("app/Other.php", "php", ["class X { const A = [Lab::OpenAI]; }"]))).toEqual([]);
  });

  it("reads storage services, Laravel drivers and sign-in providers, but not mail transports or the local disk", () => {
    const storage = file("config/storage.yml", "yaml", ["local:", "  service: Disk", "amazon:", "  service: S3", "google:", "  service: GCS", "microsoft:", "  service: AzureBlob"]);
    expect(names(storage).sort()).toEqual(["aws", "azure", "google_cloud_storage"]);
    expect(names(file("config/other.yml", "yaml", ["amazon:", "  service: S3"]))).toEqual([]);
    expect(names(file("config/broadcasting.php", "php", ["'pusher' => [", "    'driver' => 'pusher',", "],", "'log' => ['driver' => 'log'],"]))).toEqual(["pusher"]);
    expect(names(file("config/mail.php", "php", ["'ses' => ['transport' => 'ses', 'driver' => 's3'],"]))).toEqual([]);
    expect(names(file("app/Sso.php", "php", ["$u = Socialite::driver('google')->user();"]))).toEqual(["google_auth"]);
    expect(names(file("app/Sso2.php", "php", ["$u = Socialite::driver('saml2')->user();"]))).toEqual([]);
    expect(names(file("config/omniauth.rb", "ruby", ["  provider :google_oauth2, ENV['ID'], ENV['SECRET']", "  provider :developer"]))).toEqual(["google_auth"]);
  });

  it("reads a table that maps a configured storage driver to its package", () => {
    const aliases = file("api/src/storage/get-storage-driver.ts", "typescript", [
      "export const _aliasMap: Record<string, string> = {",
      "\tlocal: '@directus/storage-driver-local',",
      "\tgcs: '@directus/storage-driver-gcs',",
      "\tazure: '@directus/storage-driver-azure',",
      "};",
    ]);
    expect(names(aliases).sort()).toEqual(["azure", "google_cloud_storage"]);
  });

  it("names the vendor by a path that only its API uses, when a setting supplies the host", () => {
    expect(names(file("lib/otel.rb", "ruby", ['      "#{credentials[:endpoint]}/api/public/otel/v1/traces"']))).toEqual(["langfuse"]);
    expect(names(file("lib/other.rb", "ruby", ['      "#{credentials[:endpoint]}/api/public/users"']))).toEqual([]);
  });
});

describe("a module imported from a URL", () => {
  it("names the host of a dynamic import, with a comment between the call and the URL", () => {
    const strapi = file("preview.js", "javascript", ["({ a } = await import(", "  // @ts-ignore not a local dependency", "  'https://cdn.jsdelivr.net/npm/@vercel/stega@0.1.2/+esm'", "));"]);
    expect(hostFindings(strapi).map((f) => [f.name, f.line])).toEqual([["jsdelivr", 3]]);
    expect(names(file("a.js", "javascript", ["const m = await import('./local.js');"]))).toEqual([]);
    expect(names(file("a.js", "javascript", ["const urls = [", "  'https://cdn.jsdelivr.net/npm/x',", "];"]))).toEqual([]);
  });
});

describe("a package imported with import()", () => {
  it("is an import like require, when it is a package name", () => {
    const parsed = buildCodeModel(
      file("a.ts", "typescript", ["const [{ A }] = await Promise.all([import('@langfuse/otel')]);", "const x = await import('./local');", "const y = await import('https://cdn.example/x.js');", "const z = await import(name);"]),
    );
    expect(parsed.imports.map((i) => i.moduleSpecifier)).toEqual(["@langfuse/otel"]);
  });
});
