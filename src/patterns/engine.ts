import type { FileInfo, SourceLocation } from "../core/types/file";
import { signalsOf } from "../data-flow/rule-signals";
import { detectorSignals } from "./detectors/detector-signals";
import { detectExternalHostLiterals } from "./detectors/external-hosts";
import { detectRubyServiceClasses } from "./detectors/ruby-service-classes";
import { detectAuthExtensionClasses, joinStrategyClassMembers } from "./detectors/auth-extension-classes";
import type { RawFinding } from "../core/types/detection";
import { loadUnifiedPatternConfig, type UnifiedPatternConfig } from "./config";
import {
  detectPythonDatabaseConnectionsFromImportsAndContent as detectPythonDatabaseConnectionsFromImportsAndContentAdapter,
  detectPythonAuthFromConfig as detectPythonAuthFromConfigAdapter,
  detectPythonEnvAndConfigFromConfig as detectPythonEnvAndConfigFromConfigAdapter,
  detectPythonExternalApisFromConfig as detectPythonExternalApisFromConfigAdapter,
  detectPythonRoutesFromConfig as detectPythonRoutesFromConfigAdapter,
  detectPythonServerlessHandlersFromConfig as detectPythonServerlessHandlersFromConfigAdapter,
  dropRedirectedOpenAiImportFindings,
} from "./detectors/python";
import {
  detectCppAuthFromConfig as detectCppAuthFromConfigAdapter,
  detectCppDatabaseConnectionsFromConfig as detectCppDatabaseConnectionsFromConfigAdapter,
  detectCppEnvAndConfigFromConfig as detectCppEnvAndConfigFromConfigAdapter,
  detectCppExternalApisFromConfig as detectCppExternalApisFromConfigAdapter,
  detectCppRoutesFromConfig as detectCppRoutesFromConfigAdapter,
} from "./detectors/cpp";
import {
  detectCSharpAuthFromConfig as detectCSharpAuthFromConfigAdapter,
  detectCSharpDatabaseConnectionsFromConfig as detectCSharpDatabaseConnectionsFromConfigAdapter,
  detectCSharpEnvAndConfigFromConfig as detectCSharpEnvAndConfigFromConfigAdapter,
  detectCSharpExternalApisFromConfig as detectCSharpExternalApisFromConfigAdapter,
  detectCSharpRoutesFromConfig as detectCSharpRoutesFromConfigAdapter,
  detectCSharpServerlessHandlersFromConfig as detectCSharpServerlessHandlersFromConfigAdapter,
} from "./detectors/csharp";
import {
  detectGoAuthFromConfig as detectGoAuthFromConfigAdapter,
  detectGoDatabaseConnectionsFromConfig as detectGoDatabaseConnectionsFromConfigAdapter,
  detectGoEnvAndConfigFromConfig as detectGoEnvAndConfigFromConfigAdapter,
  detectGoExternalApisFromConfig as detectGoExternalApisFromConfigAdapter,
  detectGoRoutesFromConfig as detectGoRoutesFromConfigAdapter,
  detectGoServerlessHandlersFromConfig as detectGoServerlessHandlersFromConfigAdapter,
} from "./detectors/go";
import {
  detectPhpAuthFromConfig as detectPhpAuthFromConfigAdapter,
  detectPhpDatabaseConnectionsFromConfig as detectPhpDatabaseConnectionsFromConfigAdapter,
  detectPhpEnvAndConfigFromConfig as detectPhpEnvAndConfigFromConfigAdapter,
  detectPhpExternalApisFromConfig as detectPhpExternalApisFromConfigAdapter,
  detectPhpRoutesFromConfig as detectPhpRoutesFromConfigAdapter,
  detectPhpServerlessHandlersFromConfig as detectPhpServerlessHandlersFromConfigAdapter,
} from "./detectors/php";
import {
  detectRubyAuthFromConfig as detectRubyAuthFromConfigAdapter,
  detectRubyDatabaseConnectionsFromConfig as detectRubyDatabaseConnectionsFromConfigAdapter,
  detectRubyDatabaseYmlFromConfig as detectRubyDatabaseYmlFromConfigAdapter,
  detectRubyExternalApisFromConfig as detectRubyExternalApisFromConfigAdapter,
  detectRubyRoutesFromConfig as detectRubyRoutesFromConfigAdapter,
  detectRubyServicesFromConfig as detectRubyServicesFromConfigAdapter,
} from "./detectors/ruby";
import {
  detectJvmAuthFromConfig as detectJvmAuthFromConfigAdapter,
  detectJvmDatabaseConnectionsFromConfig as detectJvmDatabaseConnectionsFromConfigAdapter,
  detectJvmEnvAndConfigFromConfig as detectJvmEnvAndConfigFromConfigAdapter,
  detectJvmExternalApisFromConfig as detectJvmExternalApisFromConfigAdapter,
  detectJvmRoutesFromConfig as detectJvmRoutesFromConfigAdapter,
  detectJvmServerlessHandlersFromConfig as detectJvmServerlessHandlersFromConfigAdapter,
} from "./detectors/jvm";
import { evidenceLineRange, isDeclaredElsewhere } from "./detectors/helpers";
import { isRepoOwnModule } from "./detectors/source-module-index";
import { ruleIdField } from "../rules/provenance";
import {
  detectTypeScriptJavaScriptExternalApisFromHttpClients as detectTypeScriptJavaScriptExternalApisFromHttpClientsAdapter,
  detectTypeScriptRoutesFromConfig as detectTypeScriptRoutesFromConfigAdapter,
  detectTypeScriptDatabaseFromConfig as detectTypeScriptDatabaseFromConfigAdapter,
  detectTypeScriptAuthFromConfig as detectTypeScriptAuthFromConfigAdapter,
  detectTypeScriptEnvAndConfigFromConfig as detectTypeScriptEnvAndConfigFromConfigAdapter,
  detectTypeScriptServerlessHandlersFromConfig as detectTypeScriptServerlessHandlersFromConfigAdapter,
  detectTypeScriptExternalApisFromConfig as detectTypeScriptExternalApisFromConfigAdapter,
} from "./detectors/typescript";

export interface ImportLike {
  /** The module specifier as written: `stripe`, `./billing`, `com.stripe.Charge`. */
  module: string;
  /** What the import binds in the file (`Stripe` of `import { Stripe } from "./billing"`). Never tested by a third-party import rule. */
  names: string[];
  /**
   * Other spellings of the module specifier itself, for languages whose parser derives them from it:
   * the lower-case form of a .NET namespace or a Java package, the segments of a path. An import
   * alias is not one of them. A third-party import rule is tested against `module` and these only.
   */
  moduleForms?: string[];
  /** True when the import brings in types only (`import type { Stripe } from "stripe"`). It calls nothing. */
  typeOnly?: boolean;
  /** True when the module is a dev dependency of its manifest (`devDependencies` of package.json). */
  devDependency?: boolean;
  /** 1-based line of the import statement when known. */
  startLine?: number;
  /** 1-based inclusive end line; defaults to startLine when omitted. */
  endLine?: number;
  /**
   * The file that declares the import when it is not the scanned file: a C# `global using` applies to every file of
   * its project but is written in one. Such an import tells a detector that the namespace is in scope; it is no
   * evidence in the scanned file, so its lines are never a location there.
   */
  declaredIn?: string;
}

export interface PatternContext {
  language: string;
  file: FileInfo;
  /**
   * When true for TypeScript/JavaScript, scan file lines using
   * the `third-party-http-clients` rule pack (fetch/axios/got, etc.).
   * Kept opt-in so other `matchPatterns` callers (routes/DB/auth/env) that pass
   * `normalizedPath` do not duplicate the same external-API line findings.
   */
  includeThirdPartyHttpLinePatterns?: boolean;
  imports?: ImportLike[];
  /**
   * Imports of the other files of the file's package (Go: the `.go` files of one directory with the
   * same package clause). Only detectors that decide by the framework a package uses read them; the
   * locations are in the other files.
   */
  packageImports?: ImportLike[];
  /**
   * Source with comments blanked out and line/column layout preserved.
   * Supplied by the C-family analyzers (C++, C#) so line-based rules do not
   * match commented-out code. Falls back to `file.content` when absent.
   */
  strippedContent?: string;
  moduleLevelCalls?: {
    callee: string;
    argumentsSnippet: string;
    location: SourceLocation;
  }[];
  functions?: {
    name: string;
    decorators: string[];
    location: SourceLocation;
  }[];
  /**
   * Declared types (classes, records, structs). `decorators` carries language
   * annotations attached to the declaration — C# attributes such as
   * `Route("api/[controller]")`.
   */
  types?: {
    name: string;
    kind?: string;
    baseTypes?: string[];
    decorators?: string[];
    location: SourceLocation;
  }[];
  normalizedPath?: string;
}

function findFirstLineMatch(
  content: string,
  regex: RegExp | undefined,
): { line: number; code: string } | undefined {
  if (!regex) return undefined;
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (regex.test(lineText)) {
      return { line: i + 1, code: lineText };
    }
  }
  return undefined;
}

/**
 * Whether an import can name a vendor SDK: it is not a type-only import, and its module specifier
 * is a package, not a file of the project (a relative path, a project alias, a package of the
 * repository's own workspace or a namespace its own files declare).
 */
function canNameVendor(imp: ImportLike): boolean {
  return !imp.typeOnly && !detectorSignals().has(imp.module, "local_module_specifier") && !isRepoOwnModule(imp.module);
}

/** The text of the first package fragment of the service that the module specifier of the import contains, if any. */
function fragmentOfImport(imp: ImportLike, pattern: RegExp): string | undefined {
  for (const text of [imp.module, ...(imp.moduleForms ?? [])]) {
    const hit = pattern.exec(text);
    if (hit) return hit[0];
  }
  return undefined;
}

/** Whether a name that the import binds, written with its module (`atlassian.Confluence`), contains a symbol fragment of the service. */
function importsSymbol(imp: ImportLike, pattern: RegExp): boolean {
  return imp.names.some((name) => pattern.test(`${imp.module}.${name}`));
}

function detectThirdPartyServicesFromImportsWithConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  const imports = (ctx.imports ?? []).filter(canNameVendor);
  if (imports.length === 0) return [];

  const lowered = config.thirdParty.loweredConfidence;
  const isTestFile = signalsOf("source-paths").has(ctx.normalizedPath ?? ctx.file.path, "test_file");

  const findings: RawFinding[] = [];
  const productSpecificFragmentsMatchedByImport = new Map<ImportLike, string[]>();
  for (const svc of config.thirdParty.services) {
    for (const imp of imports) {
      for (const pattern of svc.importPatterns) {
        const fragment = fragmentOfImport(imp, pattern);
        if (fragment === undefined) continue;
        const fragmentsForImport = productSpecificFragmentsMatchedByImport.get(imp) ?? [];
        fragmentsForImport.push(fragment);
        productSpecificFragmentsMatchedByImport.set(imp, fragmentsForImport);
      }
    }
  }
  const isFamilyFragmentOutrankedByProductFragment = (imp: ImportLike, familyFragment: string): boolean =>
    (productSpecificFragmentsMatchedByImport.get(imp) ?? []).some(
      (otherFragment) => otherFragment.length > familyFragment.length && otherFragment.includes(familyFragment),
    );

  for (const svc of config.thirdParty.services) {
    const seenSpans = new Set<string>();

    for (const imp of imports) {
      // Instrumentation packages for a vendor SDK (`openinference.instrumentation.openai`,
      // `@opentelemetry/instrumentation-aws-sdk`) trace calls; they do not call the vendor.
      if (detectorSignals().has(imp.module, "instrumentation_package")) continue;
      // A product SDK (`@aws-sdk/client-cognito-identity-provider`) names that product, so the
      // vendor-family fragment it also contains (`@aws-sdk/`, `aws-sdk`) does not add a second vendor.
      const matches =
        svc.importPatterns.some((pattern) => {
          const fragment = fragmentOfImport(imp, pattern);
          return fragment !== undefined && !isFamilyFragmentOutrankedByProductFragment(imp, fragment);
        }) || svc.symbolPatterns.some((pattern) => importsSymbol(imp, pattern));
      if (!matches) continue;
      if (isDeclaredElsewhere(imp, ctx.file.path)) continue;

      const { startLine, endLine } = evidenceLineRange(imp);
      const spanKey = `${startLine}:${endLine}`;
      if (seenSpans.has(spanKey)) continue;
      seenSpans.add(spanKey);

      findings.push({
        pattern: svc.patternId,
        name: svc.serviceName,
        confidence: Math.min(svc.confidence, isTestFile ? lowered.testFile : 1, imp.devDependency ? lowered.devDependency : 1),
        location: {
          filePath: ctx.file.path,
          startLine,
          endLine,
        },
        ...ruleIdField(svc.importRuleId ?? svc.symbolRuleId),
        properties: {
          client: svc.serviceName,
          serviceName: svc.serviceName,
          sdkPackage: imp.module,
        },
      });
    }
  }

  return findings;
}

/**
 * Detect known third-party services (catalog-backed `external_api_call`)
 * from a language-agnostic `imports` list.
 *
 * Each distinct import span that matches a service becomes its own finding.
 * The classifier unions those findings into one component per service and file.
 *
 * This intentionally does not run other detectors (routes/DB/auth/env/etc).
 */
export function detectThirdPartyServicesFromImports(
  ctx: PatternContext,
): RawFinding[] {
  const config = loadUnifiedPatternConfig();
  return detectThirdPartyServicesFromImportsWithConfig(ctx, config);
}

function detectActorsFromConfig(
  ctx: PatternContext,
  config: UnifiedPatternConfig,
): RawFinding[] {
  const rules = config.actors.rules;
  if (rules.length === 0) return [];

  const findings: RawFinding[] = [];

  const normalizedPath = (ctx.normalizedPath ?? ctx.file.path).toLowerCase();
  const content = ctx.strippedContent ?? ctx.file.content ?? "";
  const lines = content.split(/\r?\n/);
  const firstLine = lines[0] ?? "";

  for (const rule of rules) {
    let lineMatch: { line: number; code: string } | undefined;

    if (rule.filePathRegex && !rule.filePathRegex.test(normalizedPath)) {
      continue;
    }
    if (
      rule.excludeFilePathRegex &&
      rule.excludeFilePathRegex.test(normalizedPath)
    ) {
      continue;
    }

    if (rule.contentRegex) {
      lineMatch = findFirstLineMatch(content, rule.contentRegex);
    } else if (rule.filePathRegex) {
      lineMatch = { line: 1, code: firstLine };
    }

    if (!lineMatch) continue;

    findings.push({
      pattern: rule.patternId,
      name: rule.name,
      confidence: rule.confidence,
      location: {
        filePath: ctx.file.path,
        startLine: lineMatch.line,
        endLine: lineMatch.line,
        code: lineMatch.code,
      },
      producedByRules: [rule.id],
      properties: {
        ...rule.properties,
      },
    });
  }

  return findings;
}

/**
 * Shared entry point for YAML-driven pattern detection across languages.
 */
export function matchPatterns(ctx: PatternContext): RawFinding[] {
  const config = loadUnifiedPatternConfig();

  const findings: RawFinding[] = [];

  findings.push(...detectThirdPartyServicesFromImportsWithConfig(ctx, config));
  findings.push(
    ...detectTypeScriptJavaScriptExternalApisFromHttpClientsAdapter(
      ctx,
      config,
    ),
  );
  findings.push(...detectActorsFromConfig(ctx, config));

  findings.push(
    ...detectPythonDatabaseConnectionsFromImportsAndContentAdapter(ctx, config),
  );
  findings.push(...detectPythonAuthFromConfigAdapter(ctx, config));
  findings.push(...detectPythonEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(...detectPythonExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectPythonRoutesFromConfigAdapter(ctx, config));
  findings.push(
    ...detectPythonServerlessHandlersFromConfigAdapter(ctx, config),
  );

  findings.push(...detectCppDatabaseConnectionsFromConfigAdapter(ctx, config));
  findings.push(...detectCppAuthFromConfigAdapter(ctx, config));
  findings.push(...detectCppEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(...detectCppExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectCppRoutesFromConfigAdapter(ctx, config));

  findings.push(
    ...detectCSharpDatabaseConnectionsFromConfigAdapter(ctx, config),
  );
  findings.push(...detectCSharpAuthFromConfigAdapter(ctx, config));
  findings.push(...detectCSharpEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(...detectCSharpExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectCSharpRoutesFromConfigAdapter(ctx, config));
  findings.push(
    ...detectCSharpServerlessHandlersFromConfigAdapter(ctx, config),
  );

  findings.push(...detectGoDatabaseConnectionsFromConfigAdapter(ctx, config));
  findings.push(...detectGoAuthFromConfigAdapter(ctx, config));
  findings.push(...detectGoEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(...detectGoExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectGoRoutesFromConfigAdapter(ctx, config));
  findings.push(...detectGoServerlessHandlersFromConfigAdapter(ctx, config));

  findings.push(...detectPhpDatabaseConnectionsFromConfigAdapter(ctx, config));
  findings.push(...detectPhpAuthFromConfigAdapter(ctx, config));
  findings.push(...detectPhpEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(...detectPhpExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectPhpRoutesFromConfigAdapter(ctx, config));
  findings.push(...detectPhpServerlessHandlersFromConfigAdapter(ctx, config));

  findings.push(...detectRubyDatabaseConnectionsFromConfigAdapter(ctx, config));
  findings.push(...detectRubyDatabaseYmlFromConfigAdapter(ctx, config));
  findings.push(...detectRubyAuthFromConfigAdapter(ctx, config));
  findings.push(...detectRubyRoutesFromConfigAdapter(ctx, config));
  findings.push(...detectRubyExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectRubyServicesFromConfigAdapter(ctx, config));
  findings.push(...detectRubyServiceClasses(ctx));

  findings.push(...detectJvmDatabaseConnectionsFromConfigAdapter(ctx, config));
  findings.push(...detectJvmAuthFromConfigAdapter(ctx, config));
  findings.push(...detectJvmEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(...detectJvmExternalApisFromConfigAdapter(ctx, config));
  findings.push(...detectJvmRoutesFromConfigAdapter(ctx, config));
  findings.push(...detectJvmServerlessHandlersFromConfigAdapter(ctx, config));

  findings.push(...detectTypeScriptRoutesFromConfigAdapter(ctx, config));
  findings.push(...detectTypeScriptDatabaseFromConfigAdapter(ctx, config));
  findings.push(...detectTypeScriptAuthFromConfigAdapter(ctx, config));
  findings.push(...detectTypeScriptEnvAndConfigFromConfigAdapter(ctx, config));
  findings.push(
    ...detectTypeScriptServerlessHandlersFromConfigAdapter(ctx, config),
  );
  findings.push(...detectTypeScriptExternalApisFromConfigAdapter(ctx, config));

  // Classes that implement a framework's authentication extension point, one auth service each.
  const strategyClasses = detectAuthExtensionClasses(ctx);
  joinStrategyClassMembers(ctx, strategyClasses, findings);
  findings.push(...strategyClasses);

  // Host literals that reach a call no client detector above handled (DATAP-1031).
  findings.push(...detectExternalHostLiterals(ctx, config, findings));

  return dropRedirectedOpenAiImportFindings(ctx, config, findings);
}
