import type { DetectedComponent } from "../core/types/component";
import type { FileLanguage } from "../core/types/file";
import type { PackageManifestFieldEvidence, ServiceSection } from "../core/sectioning/discover-service-sections";
import { getFileLanguage } from "../ingest/file-system";
import { getSectionIdFromProperties } from "./sectioning";
import { appendPropertyEvidence, type PropertyEvidenceRef } from "./property-evidence";

/**
 * Properties of a section's main application that the repo states outright: the
 * language its source files are written in, and the version and repository its
 * package.json declares. Each value carries the file and line it came from; nothing is
 * set without one (DATAP-969).
 */

const PROGRAMMING_LANGUAGES: ReadonlySet<FileLanguage> = new Set([
  "typescript",
  "javascript",
  "python",
  "cpp",
  "csharp",
  "go",
  "php",
  "java",
  "kotlin",
  "rust",
  "ruby",
  "swift",
]);

const LANGUAGE_DISPLAY_NAMES: Record<string, string> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  cpp: "C++",
  csharp: "C#",
  go: "Go",
  php: "PHP",
  java: "Java",
  kotlin: "Kotlin",
  rust: "Rust",
  ruby: "Ruby",
  swift: "Swift",
};

const MAXIMUM_LANGUAGE_EVIDENCE_REFS = 3;

function isUnset(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

function isMainApplicationOfItsSection(component: DetectedComponent): boolean {
  return (
    component.type === "asset" &&
    (component.properties?.isMainApplication === true || component.properties?.isMainApplication === "true")
  );
}

interface SectionLanguageEvidence {
  language: string;
  evidence: PropertyEvidenceRef[];
}

function dominantLanguageBySection(components: readonly DetectedComponent[]): Map<string, SectionLanguageEvidence> {
  const locationsByLanguageBySection = new Map<string, Map<string, PropertyEvidenceRef[]>>();
  for (const component of components) {
    const sectionId = getSectionIdFromProperties(component.properties);
    for (const location of component.sourceLocations ?? []) {
      const language = getFileLanguage(location.filePath);
      if (!language || !PROGRAMMING_LANGUAGES.has(language)) continue;
      const byLanguage = locationsByLanguageBySection.get(sectionId) ?? new Map<string, PropertyEvidenceRef[]>();
      const refs = byLanguage.get(language) ?? [];
      refs.push({
        filePath: location.filePath,
        startLine: location.startLine,
        endLine: location.endLine,
        reason: `source file language (${language})`,
      });
      byLanguage.set(language, refs);
      locationsByLanguageBySection.set(sectionId, byLanguage);
    }
  }

  const dominant = new Map<string, SectionLanguageEvidence>();
  for (const [sectionId, byLanguage] of locationsByLanguageBySection) {
    const ranked = [...byLanguage.entries()].sort(
      ([languageA, refsA], [languageB, refsB]) => refsB.length - refsA.length || languageA.localeCompare(languageB),
    );
    const [language, refs] = ranked[0];
    const distinctFileRefs = [...new Map(refs.map((ref) => [ref.filePath, ref])).values()]
      .sort((a, b) => a.filePath.localeCompare(b.filePath))
      .slice(0, MAXIMUM_LANGUAGE_EVIDENCE_REFS);
    dominant.set(sectionId, { language: LANGUAGE_DISPLAY_NAMES[language] ?? language, evidence: distinctFileRefs });
  }
  return dominant;
}

export function fillMainApplicationPropertiesFromSectionEvidence(
  components: DetectedComponent[],
  sections: readonly ServiceSection[],
): DetectedComponent[] {
  const sectionsById = new Map(sections.map((section) => [section.id, section]));
  const languageBySection = dominantLanguageBySection(components);

  return components.map((component) => {
    if (!isMainApplicationOfItsSection(component)) return component;
    const sectionId = getSectionIdFromProperties(component.properties);
    const properties = { ...component.properties };
    let changed = false;

    const languageEvidence = languageBySection.get(sectionId);
    if (languageEvidence && isUnset(properties.programming_language)) {
      properties.programming_language = languageEvidence.language;
      appendPropertyEvidence(properties, "programming_language", languageEvidence.evidence);
      changed = true;
    }

    const manifest = sectionsById.get(sectionId)?.packageManifest;
    const manifestFields: Array<[string, PackageManifestFieldEvidence | undefined]> = [
      ["version", manifest?.version],
      ["repository_url", manifest?.repositoryUrl],
    ];
    for (const [propertyKey, field] of manifestFields) {
      if (!field || !isUnset(properties[propertyKey])) continue;
      properties[propertyKey] = field.value;
      appendPropertyEvidence(properties, propertyKey, [
        { filePath: field.manifestPath, startLine: field.line, endLine: field.line, reason: "package.json" },
      ]);
      changed = true;
    }

    return changed ? { ...component, properties } : component;
  });
}
