import * as path from "path";

import type { FileInfo } from "../../core/types/file";
import { pythonModuleIndexGeneration, repoSourceFiles } from "../../patterns/detectors/source-module-index";
import { parseGoPackageHeader, type GoImportEntry } from "./parser";

/**
 * A Go package is the set of `.go` files in one directory that share a package clause. Code in one
 * file uses what another file of the package imports through the package's own types: a `router`
 * type declared in `router.go` wraps chi, and `api.go` registers routes on it without importing chi
 * itself. Detectors that decide by the framework a file uses read these imports too.
 *
 * The index is built from the files of the active scan (`repoSourceFiles`) and rebuilt when the scan
 * changes. Test files (`_test.go`) are left out: an external test package (`package x_test`) is a
 * different package, and tests register no routes of the application.
 */
interface PackageEntry {
  packageName: string | undefined;
  imports: GoImportEntry[];
}

let cachedGeneration = -1;
let cachedByDirectory = new Map<string, Map<string, PackageEntry>>();

function posix(filePath: string): string {
  return filePath.split("\\").join("/");
}

function isTestFile(filePath: string): boolean {
  return filePath.endsWith("_test.go");
}

function packageIndex(): Map<string, Map<string, PackageEntry>> {
  const generation = pythonModuleIndexGeneration();
  if (generation === cachedGeneration) return cachedByDirectory;
  const byDirectory = new Map<string, Map<string, PackageEntry>>();
  for (const file of repoSourceFiles()) {
    if (file.language !== "go" || isTestFile(file.path)) continue;
    const header = parseGoPackageHeader(file);
    const normalized = posix(file.path);
    const directory = path.posix.dirname(normalized);
    const files = byDirectory.get(directory) ?? new Map<string, PackageEntry>();
    files.set(normalized, { packageName: header.packageName, imports: header.imports });
    byDirectory.set(directory, files);
  }
  cachedGeneration = generation;
  cachedByDirectory = byDirectory;
  return byDirectory;
}

/** The imports of the other files of `file`'s package. Empty outside a scan or for a lone file. */
export function goPackageImports(file: FileInfo, packageName: string | undefined): GoImportEntry[] {
  if (file.language !== "go" || isTestFile(file.path)) return [];
  const normalized = posix(file.path);
  const siblings = packageIndex().get(path.posix.dirname(normalized));
  if (!siblings) return [];
  const imports: GoImportEntry[] = [];
  const seen = new Set<string>();
  for (const [siblingPath, entry] of siblings) {
    if (siblingPath === normalized || entry.packageName !== packageName) continue;
    for (const imported of entry.imports) {
      if (seen.has(imported.path)) continue;
      seen.add(imported.path);
      imports.push(imported);
    }
  }
  return imports;
}
