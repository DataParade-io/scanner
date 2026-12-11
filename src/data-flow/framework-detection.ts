/**
 * The frameworks that a file runs under (DATAP-1004 step 3 follow-up).
 *
 * A package.json or composer.json names its package and its dependencies. The framework-manifest
 * rule pack says which names mean which framework. Every file below a manifest directory runs
 * under the frameworks of the manifests above it. Rules with a `frameworks` gate use the result.
 */
import type { FileInfo } from "../core/types/file";
import { normalizeProjectPath } from "./import-graph";
import { signalsOf } from "./rule-signals";

function packageNames(file: FileInfo): string[] {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(file.content) as Record<string, unknown>;
  } catch {
    return [];
  }
  if (!manifest || typeof manifest !== "object") return [];
  const names: string[] = [];
  if (typeof manifest.name === "string") names.push(manifest.name);
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "require", "require-dev"]) {
    const table = manifest[field];
    if (table && typeof table === "object") names.push(...Object.keys(table as Record<string, unknown>));
  }
  return names;
}

/** For each file path, the frameworks that the manifests in its directory and above name. */
export function frameworkLookup(files: readonly FileInfo[]): (filePath: string) => string[] {
  const reader = signalsOf("framework-manifest");
  const byDirectory = new Map<string, Set<string>>();
  for (const file of files) {
    if (typeof file.content !== "string") continue;
    if (file.name !== "package.json" && file.name !== "composer.json") continue;
    const path = normalizeProjectPath(file.path);
    const slash = path.lastIndexOf("/");
    const directory = slash >= 0 ? path.slice(0, slash) : "";
    for (const name of packageNames(file)) {
      const framework = reader.value(name, "framework");
      if (!framework) continue;
      const found = byDirectory.get(directory) ?? new Set<string>();
      found.add(framework);
      byDirectory.set(directory, found);
    }
  }
  if (byDirectory.size === 0) return () => [];
  const cache = new Map<string, string[]>();
  return (filePath) => {
    const path = normalizeProjectPath(filePath);
    const slash = path.lastIndexOf("/");
    let directory = slash >= 0 ? path.slice(0, slash) : "";
    const hit = cache.get(directory);
    if (hit) return hit;
    const frameworks = new Set<string>();
    for (;;) {
      for (const framework of byDirectory.get(directory) ?? []) frameworks.add(framework);
      if (directory === "") break;
      const up = directory.lastIndexOf("/");
      directory = up >= 0 ? directory.slice(0, up) : "";
    }
    const result = [...frameworks];
    cache.set(slash >= 0 ? path.slice(0, slash) : "", result);
    return result;
  };
}
