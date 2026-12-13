import type { Analyzer } from "../types";
import type { FileInfo } from "../../core/types/file";
import type { RawFinding } from "../../core/types/detection";
import { loadUnifiedPatternConfig } from "../../patterns/config";
import { detectExternalHostLiterals } from "../../patterns/detectors/external-hosts";
import { normalizeRubyPath } from "../ruby/parser";

/**
 * Markup templates (HTML, ERB, Liquid, Handlebars ...) have no code model. The only detector that reads them is the host
 * detector, which finds the vendor hosts that a page loads (script, frame and link tags, font-face rules, snippet loaders).
 */
export function createTemplateAnalyzer(): Analyzer {
  return {
    detect(file: FileInfo): RawFinding[] {
      if (!file.content.includes("://")) return [];
      return detectExternalHostLiterals(
        { language: "template", file, normalizedPath: normalizeRubyPath(file.path), strippedContent: file.content },
        loadUnifiedPatternConfig(),
        [],
      );
    },
  };
}
