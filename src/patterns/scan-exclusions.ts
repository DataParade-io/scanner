export const DEFAULT_EXCLUDED_DIRS = new Set([
  "node_modules",
  "venv",
  ".venv",
  "site-packages",
  "vendor",
  "test",
  "tests",
  "__tests__",
  "__stories__",
  "e2e",
  "e2e-tests",
  "e2e_tests",
  "storybook-static",
  ".git",
  "dist",
  "build",
  // Framework build output and tool caches. Hidden directories are skipped anyway (see
  // shouldSkipDirectoryName); they are listed so the default stays explicit.
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".vercel",
  ".cache",
  "out",
  "coverage",
  ".vscode",
  ".idea",
  // .NET build output. `bin` is deliberately not excluded: it is a common
  // source directory outside .NET, and .gitignore already covers it in .NET
  // repositories.
  "obj",
  // CMake out-of-source build trees.
  "cmake-build-debug",
  "cmake-build-release",
  // Maven build output. Gradle's `build` and `out` are already excluded
  // above, and its `.gradle` cache is skipped as a hidden directory.
  "target",
]);

/**
 * Files matching these globs are not scanned by default: they are never ingested and do not
 * contribute findings or AI context. This keeps unit tests (`*.spec.*`, `*.test.*`) and
 * Playwright bootstrap config, Storybook (`__stories__/`, `*.stories.*`) out of the
 * production-oriented graph. (`.storybook/` is skipped as a hidden directory.)
 *
 * Values are passed as `excludePaths`; expanded explicitly (no `{a,b}` brace groups) because
 * the matcher only supports `*`, `**`, `?`.
 *
 * @see createDefaultScanConfiguration — always prepends these before user `excludePaths`.
 */
/**
 * Translation catalogs hold UI strings in many languages. Words such as "social security
 * number" in them are labels, not personal data, and they name no components.
 */
const TRANSLATION_CATALOG_DIRECTORY_NAMES = ["locales", "locale", "i18n", "l10n", "translations"] as const;
const TRANSLATION_CATALOG_FILE_EXTENSIONS = ["json", "yml", "yaml"] as const;

export const TRANSLATION_CATALOG_FILE_GLOBS: readonly string[] =
  TRANSLATION_CATALOG_DIRECTORY_NAMES.flatMap((directoryName) =>
    TRANSLATION_CATALOG_FILE_EXTENSIONS.flatMap((extension) => [
      `**/${directoryName}/*.${extension}`,
      `**/${directoryName}/**/*.${extension}`,
      `${directoryName}/*.${extension}`,
      `${directoryName}/**/*.${extension}`,
    ]),
  );

export const DEFAULT_EXCLUDED_FILE_GLOBS: readonly string[] = [
  "**/*.spec.ts",
  "*.spec.ts",
  "**/*.spec.tsx",
  "*.spec.tsx",
  "**/*.spec.js",
  "*.spec.js",
  "**/*.spec.jsx",
  "*.spec.jsx",
  "**/*.test.ts",
  "*.test.ts",
  "**/*.test.tsx",
  "*.test.tsx",
  "**/*.test.js",
  "*.test.js",
  "**/*.test.jsx",
  "*.test.jsx",
  "**/*_test.go",
  "*_test.go",
  "**/*_spec.rb",
  "*_spec.rb",
  "**/playwright.config.*",
  "playwright.config.*",
  "**/*.stories.ts",
  "*.stories.ts",
  "**/*.stories.tsx",
  "*.stories.tsx",
  "**/*.stories.js",
  "*.stories.js",
  "**/*.stories.jsx",
  "*.stories.jsx",
  "**/*.stories.mdx",
  "*.stories.mdx",
  "**/.env",
  "**/.env.*",
  ".env",
  ".env.*",
  // Generated C# sources (designer files, source-generator output, assembly
  // metadata) describe tooling rather than application structure.
  "**/*.Designer.cs",
  "*.Designer.cs",
  "**/*.g.cs",
  "*.g.cs",
  "**/*.g.i.cs",
  "*.g.i.cs",
  "**/*.AssemblyInfo.cs",
  "*.AssemblyInfo.cs",
  "**/public/lib/**",
  "public/lib/**",
  "**/wwwroot/lib/**",
  "wwwroot/lib/**",
  "**/Migrations/**",
  "Migrations/**",
  ...TRANSLATION_CATALOG_FILE_GLOBS,
];

export function shouldSkipDirectoryName(dirName: string): boolean {
  // Hidden tooling/cache directories are noisy for structural scanning.
  if (dirName.startsWith(".")) return true;
  return DEFAULT_EXCLUDED_DIRS.has(dirName);
}
