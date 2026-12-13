import fs from "fs/promises";
import * as path from "path";

import type { FileInfo } from "../../core/types/file";
import type { RawFinding } from "../../core/types/detection";
import { matchPatterns } from "../../patterns/engine";
import {
  type ManifestScanBudgetOptions,
  budgetStateFromOptions,
} from "../shared/manifest-budgets";
import { walkForManifests } from "../shared/manifest-fs";
import type { ManifestPackageSpan } from "../shared/manifest-span";
import { parseComposerJson } from "./manifest-parsers";
import { markDeclaredDependencies } from "../shared/declared-dependency";

function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

export interface PhpManifestPackages {
  manifestRelativePath: string;
  /** The package's own name from composer.json `name`. */
  packageName?: string;
  packages: ManifestPackageSpan[];
}

function createManifestFileInfo(manifestRelativePath: string): FileInfo {
  return {
    path: manifestRelativePath,
    name: path.basename(manifestRelativePath),
    content: "",
    language: "php",
    size: 0,
  };
}

export async function parsePhpDependencyManifests(
  rootPath: string,
  opts?: ManifestScanBudgetOptions,
): Promise<PhpManifestPackages[]> {
  const rootDir = path.resolve(rootPath);
  const manifests: string[] = [];

  const state = budgetStateFromOptions(opts);
  await walkForManifests(rootDir, manifests, {
    rootDir,
    state,
    excludePaths: opts?.excludePaths,
    isManifestFile: (_entry, entryPath) =>
      path.basename(entryPath).toLowerCase() === "composer.json",
  });

  const byManifest: PhpManifestPackages[] = [];

  let bytesRead = 0;
  const maxBytes = state.maxTotalManifestReadBytes;

  for (const manifestAbsPath of manifests) {
    if (bytesRead >= maxBytes) break;

    const manifestRelativePath = toPosixPath(
      path.relative(rootDir, manifestAbsPath),
    );

    let raw: string;
    try {
      raw = await fs.readFile(manifestAbsPath, "utf8");
    } catch {
      continue;
    }
    bytesRead += raw.length;

    const parsed = parseComposerJson(raw);
    if (parsed.packages.length === 0) continue;

    byManifest.push({
      manifestRelativePath,
      packageName: parsed.name,
      packages: parsed.packages,
    });
  }

  return byManifest;
}

export async function detectPhpPatternsFromDependencyManifests(
  rootPath: string,
  opts?: ManifestScanBudgetOptions,
): Promise<RawFinding[]> {
  const manifestPackages = await parsePhpDependencyManifests(rootPath, opts);
  if (manifestPackages.length === 0) return [];

  const findings: RawFinding[] = [];

  for (const manifest of manifestPackages) {
    const manifestFile = createManifestFileInfo(manifest.manifestRelativePath);
    const imports = manifest.packages.map((pkg) => {
      const segments = pkg.name.split("/").filter(Boolean);
      return {
        module: pkg.name,
        names: Array.from(new Set([pkg.name, ...segments])),
        moduleForms: segments,
        startLine: pkg.startLine,
        endLine: pkg.endLine,
      };
    });

    findings.push(
      ...matchPatterns({
        language: "php",
        file: manifestFile,
        normalizedPath: manifestFile.path,
        imports,
      }),
    );
  }

  return markDeclaredDependencies(findings);
}
