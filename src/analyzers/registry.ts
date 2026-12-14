import type { FileInfo, FileLanguage } from "../core/types/file";
import type { RawFinding } from "../core/types/detection";
import type { Analyzer } from "./types";
import { ingestFileSystem } from "../ingest/file-system";
import { createCppAnalyzer } from "./cpp";
import { createGoAnalyzer } from "./go";
import { createPhpAnalyzer } from "./php";
import { createJvmAnalyzer } from "./jvm";
import { createCSharpAnalyzer } from "./csharp";
import { detectCSharpPatterns } from "./csharp/detector";
import {
  collectCSharpGlobalUsingScopes,
  globalImportsForCSharpFile,
} from "./csharp/global-usings";
import { createPythonAnalyzer } from "./python";
import { createTerraformAnalyzer } from "./terraform";
import { createTypeScriptAnalyzer } from "./typescript";
import { createRubyAnalyzer } from "./ruby";
import { createTemplateAnalyzer } from "./template";
import { loadTerraformPatternConfig } from "./terraform/terraform-detection-config";
import { detectTerraformPatterns } from "./terraform/detector";
import type { TerraformModuleCallManifest } from "./terraform/terraform-module-manifest";
import { detectRubyDatabaseYmlFromConfig } from "../patterns/detectors/ruby";
import { loadUnifiedPatternConfig } from "../patterns/config";
import { isRailsDatabaseYmlPath, normalizeRubyPath } from "./ruby/parser";
import { detectCloudFormationResources, looksLikeCloudFormationTemplate } from "./cloudformation/detector";
import { runWithOrganizationDomainsScope } from "../classifier/organization-domains-scan-scope";
import { runWithPythonModuleIndex } from "../patterns/detectors/source-module-index";
import { detectPrismaDatasource } from "../patterns/detectors/prisma-datasource";
import { detectConfigDrivers } from "../patterns/detectors/config-drivers";
import { organizationDomainsConfiguredOrDeclaredByRepository } from "../patterns/detectors/repo-declared-domains";

const typeScriptAnalyzer = createTypeScriptAnalyzer();
const pythonAnalyzer = createPythonAnalyzer();
const cppAnalyzer = createCppAnalyzer();
const goAnalyzer = createGoAnalyzer();
const phpAnalyzer = createPhpAnalyzer();
const jvmAnalyzer = createJvmAnalyzer();
const cSharpAnalyzer = createCSharpAnalyzer();
const terraformAnalyzer = createTerraformAnalyzer();
const rubyAnalyzer = createRubyAnalyzer();
const templateAnalyzer = createTemplateAnalyzer();

const registry = new Map<FileLanguage, Analyzer>([
  ["python", pythonAnalyzer],
  ["go", goAnalyzer],
  ["php", phpAnalyzer],
  // Java and Kotlin share one analyzer: same package namespace, same
  // Maven/Gradle coordinates, same Spring/Jakarta annotations, same JDBC.
  ["java", jvmAnalyzer],
  ["kotlin", jvmAnalyzer],
  ["cpp", cppAnalyzer],
  ["csharp", cSharpAnalyzer],
  ["terraform", terraformAnalyzer],
  ["typescript", typeScriptAnalyzer],
  ["javascript", typeScriptAnalyzer],
  ["ruby", rubyAnalyzer],
  ["template", templateAnalyzer],
]);

export interface RunAnalyzersOptions {
  terraformModuleManifest?: TerraformModuleCallManifest;
  terraformScanRootPath?: string;
  organizationDomains?: readonly string[];
  /** Owner of the scanned repository's git `origin` remote, a first-party signal. */
  gitRemoteOwner?: string;
  /** Name of the scanned repository's git `origin` remote (`cal.com` of `calcom/cal.com`), a first-party signal. */
  gitRemoteRepo?: string;
}

export function registerAnalyzer(
  language: FileLanguage,
  analyzer: Analyzer,
): void {
  registry.set(language, analyzer);
}

export function getAnalyzerForFile(file: FileInfo): Analyzer | undefined {
  return registry.get(file.language);
}

export function runAnalyzers(
  files: FileInfo[],
  opts?: RunAnalyzersOptions,
): RawFinding[] {
  const findings: RawFinding[] = [];
  const csharpGlobalUsings = collectCSharpGlobalUsingScopes(files);
  const tfConfig = loadTerraformPatternConfig();
  const tfOpts =
    opts?.terraformModuleManifest && opts.terraformScanRootPath
      ? {
          manifest: opts.terraformModuleManifest,
          scanRootPath: opts.terraformScanRootPath,
        }
      : undefined;

  return runWithOrganizationDomainsScope(organizationDomainsConfiguredOrDeclaredByRepository(opts?.organizationDomains, files), () => runWithPythonModuleIndex(files, () => {
    for (const file of files) {
      if (file.language === "terraform") {
        findings.push(...detectTerraformPatterns(file, tfConfig, tfOpts));
        continue;
      }

      if (file.language === "prisma") {
        findings.push(...detectPrismaDatasource(file));
        continue;
      }

      if (looksLikeCloudFormationTemplate(file)) {
        findings.push(...detectCloudFormationResources(file));
        continue;
      }

      if (file.language === "yaml") {
        findings.push(...detectConfigDrivers({ path: file.path, language: "yaml", content: file.content }, file));
        const normalizedPath = normalizeRubyPath(file.path);
        if (isRailsDatabaseYmlPath(normalizedPath)) {
          const rubyConfig = loadUnifiedPatternConfig();
          findings.push(
            ...detectRubyDatabaseYmlFromConfig(
              {
                language: "ruby",
                file,
                normalizedPath,
                strippedContent: file.content,
              },
              rubyConfig,
            ),
          );
        }
      }

      if (file.language === "csharp") {
        findings.push(
          ...detectCSharpPatterns(
            file,
            globalImportsForCSharpFile(file.path, csharpGlobalUsings),
          ),
        );
        continue;
      }

      const analyzer = registry.get(file.language);
      if (!analyzer) continue;

      const result = analyzer.detect(file);
      if (Array.isArray(result) && result.length > 0) {
        findings.push(...result);
      }
    }

    return findings;
  }, { gitRemoteOwner: opts?.gitRemoteOwner, gitRemoteRepo: opts?.gitRemoteRepo }));
}

export async function runAnalyzersForRootPath(
  rootPath: string,
): Promise<RawFinding[]> {
  const files = await ingestFileSystem(rootPath);
  return runAnalyzers(files);
}

// Test-only helper to avoid cross-test pollution.
export function __clearAnalyzersForTest(): void {
  registry.clear();
}
