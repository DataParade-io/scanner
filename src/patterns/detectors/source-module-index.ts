import { normalizeOrganizationName } from "./git-remote-owner";
import { detectorSignals } from "./detector-signals";
import {
  collectRepoDeclaredDomains,
  collectRepoDeclaredNamespaces,
  collectRepoOwnNames,
  collectWorkspacePackageNames,
} from "./repo-declared-domains";
import type { FileInfo } from "../../core/types/file";

/**
 * The Python, TypeScript and JavaScript files of the scan, by repo-relative path, while
 * analyzers run. Detectors use it to follow same-repo imports (`from .settings import
 * settings`, `import { X } from "./settings"`) when they resolve a value (DATAP-818).
 * Outside a scan the index is empty and resolution stays in one file.
 */
let activeIndex: ReadonlyMap<string, string> | undefined;
let activeDeclaredDomains: readonly string[] = [];
let activeOwnerKey: string | undefined;
let activeOwnNames: { labels: readonly string[]; domains: readonly string[] } = { labels: [], domains: [] };
let activeWorkspacePackages: readonly string[] = [];
let activeNamespaces: readonly string[] = [];
let activeUrlConstantFiles: readonly FileInfo[] = [];
let activeSourceFiles: readonly FileInfo[] = [];
let generation = 0;

function normalize(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

export interface SourceScopeOptions {
  /** Owner of the repository's git `origin` remote (see git-remote-owner.ts). */
  gitRemoteOwner?: string;
  /** Repository name of the git `origin` remote. */
  gitRemoteRepo?: string;
}

export function runWithPythonModuleIndex<T>(files: readonly FileInfo[], fn: () => T, options: SourceScopeOptions = {}): T {
  const prev = activeIndex;
  const index = new Map<string, string>();
  for (const file of files) {
    if (file.language === "python" || file.language === "typescript" || file.language === "javascript" || detectorSignals().has(file.path, "module_index_source_path")) {
      index.set(normalize(file.path), file.content);
    }
  }
  const prevDomains = activeDeclaredDomains;
  const prevOwner = activeOwnerKey;
  const prevNames = activeOwnNames;
  const prevWorkspacePackages = activeWorkspacePackages;
  const prevNamespaces = activeNamespaces;
  const prevUrlConstantFiles = activeUrlConstantFiles;
  const prevSourceFiles = activeSourceFiles;
  activeUrlConstantFiles = files.filter((file) => (file.content ?? "").includes("://"));
  activeSourceFiles = files;
  activeIndex = index;
  activeDeclaredDomains = collectRepoDeclaredDomains(files);
  activeOwnerKey = options.gitRemoteOwner ? normalizeOrganizationName(options.gitRemoteOwner) || undefined : undefined;
  activeOwnNames = collectRepoOwnNames(files, options.gitRemoteRepo);
  activeWorkspacePackages = collectWorkspacePackageNames(files);
  activeNamespaces = collectRepoDeclaredNamespaces(files);
  generation += 1;
  try {
    return fn();
  } finally {
    activeIndex = prev;
    activeDeclaredDomains = prevDomains;
    activeOwnerKey = prevOwner;
    activeOwnNames = prevNames;
    activeWorkspacePackages = prevWorkspacePackages;
    activeNamespaces = prevNamespaces;
    activeUrlConstantFiles = prevUrlConstantFiles;
    activeSourceFiles = prevSourceFiles;
    generation += 1;
  }
}

/** Normalized owner name of the repository's git remote, when known. */
export function repoOwnerKey(): string | undefined {
  return activeOwnerKey;
}

/** Labels and domains the repository's own names give (git remote repository, root package name). */
export function repoOwnNames(): { labels: readonly string[]; domains: readonly string[] } {
  return activeOwnNames;
}

/**
 * True when a module specifier names code of the scanned repository itself: a package of its
 * workspace (`@calcom/app-store`, or a path under it), or a namespace that its C#, Java or Kotlin
 * files declare (the module is that namespace, one under it, or the parent of one). Such an import
 * is project code that is named like a vendor, not the vendor.
 */
export function isRepoOwnModule(module: string): boolean {
  const lower = module.toLowerCase();
  for (const name of activeWorkspacePackages) {
    if (lower === name || lower.startsWith(`${name}/`)) return true;
  }
  if (!lower.includes(".")) return false;
  for (const namespace of activeNamespaces) {
    if (lower === namespace || lower.startsWith(`${namespace}.`) || namespace.startsWith(`${lower}.`)) return true;
  }
  return false;
}

/** The scanned files that hold a URL, for the URL constants that one file binds and another uses. Empty outside a scan. */
export function repoUrlConstantFiles(): readonly FileInfo[] {
  return activeUrlConstantFiles;
}

/** Every scanned file, for the joins between a class and the files that construct it. Empty outside a scan. */
export function repoSourceFiles(): readonly FileInfo[] {
  return activeSourceFiles;
}

/** Domains the scanned repository declares as its own (see repo-declared-domains.ts). */
export function repoDeclaredDomains(): readonly string[] {
  return activeDeclaredDomains;
}

/** Changes whenever the active index changes, for cache keys. */
export function pythonModuleIndexGeneration(): number {
  return generation;
}

export function pythonModuleIndexSize(): number {
  if (!activeIndex) return 0;
  let n = 0;
  for (const key of activeIndex.keys()) if (key.endsWith(".py")) n += 1;
  return n;
}

const TS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];

/** Repo-relative file of a relative TS/JS import (`./settings`, `../lib/http`), seen from `fromFile`. */
export function resolveTsModulePath(fromFile: string, spec: string): string | undefined {
  if (!activeIndex || !spec.startsWith(".")) return undefined;
  const parts = dirname(normalize(fromFile)).split("/").filter(Boolean);
  for (const segment of spec.split("/")) {
    if (segment === "." || segment === "") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  const base = parts.join("/");
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/, "");
  const candidates = [base, ...TS_EXTENSIONS.map((e) => `${stem}${e}`), ...TS_EXTENSIONS.map((e) => `${base}/index${e}`)];
  return candidates.find((p) => activeIndex!.has(p));
}

export function sourceModule(filePath: string): string | undefined {
  return activeIndex?.get(normalize(filePath));
}

export function pythonModuleSource(filePath: string): string | undefined {
  return activeIndex?.get(normalize(filePath));
}

function dirname(filePath: string): string {
  const i = filePath.lastIndexOf("/");
  return i === -1 ? "" : filePath.slice(0, i);
}

function join(dir: string, rel: string): string {
  return dir ? `${dir}/${rel}` : rel;
}

/**
 * Repo-relative file of an imported module, seen from `fromFile`: relative imports
 * (`.settings`, `..pkg.mod`) resolve from the importing file's package; absolute imports
 * (`app.settings`) match a path suffix, preferring the file nearest to the importer.
 */
export function resolvePythonModulePath(fromFile: string, moduleSpec: string): string | undefined {
  if (!activeIndex) return undefined;
  const from = normalize(fromFile);
  const dots = /^\.*/.exec(moduleSpec)?.[0].length ?? 0;
  const parts = moduleSpec.slice(dots).split(".").filter(Boolean);
  const candidates = (base: string): string[] => {
    const rel = parts.join("/");
    return rel ? [join(base, `${rel}.py`), join(base, `${rel}/__init__.py`)] : [join(base, "__init__.py")];
  };
  if (dots > 0) {
    let dir = dirname(from);
    for (let i = 1; i < dots; i += 1) dir = dirname(dir);
    return candidates(dir).find((p) => activeIndex!.has(p));
  }
  if (parts.length === 0) return undefined;
  const suffixes = candidates("");
  let best: { path: string; shared: number } | undefined;
  for (const path of activeIndex.keys()) {
    if (!suffixes.some((s) => path === s || path.endsWith(`/${s}`))) continue;
    const shared = sharedPrefix(path, from);
    if (!best || shared > best.shared) best = { path, shared };
  }
  return best?.path;
}

function sharedPrefix(a: string, b: string): number {
  const x = a.split("/");
  const y = b.split("/");
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n += 1;
  return n;
}
