/**
 * What a span of code does to data inside one component (DATAP-1004 step 3).
 *
 * The heuristics are rules in patterns/flow-structure.rules.yaml, patterns/flow-type.rules.yaml
 * and patterns/data-category.rules.yaml. This module asks the packs and keeps the logic that
 * combines the answers: which signals count as evidence, how a route line is read, which line of
 * a route block anchors a flow.
 */
import type { DataFlowType } from "../core/types/data-flow";
import { getRuleEngine } from "../rules";
import { signalsOf } from "./rule-signals";

const FLOW_STRUCTURE = "flow-structure";

/** Signals of the flow-structure pack that show a span transforms data. */
export const TRANSFORMATION_SIGNALS = [
  "orm_model",
  "crypto_auth",
  "persistence",
  "route_declaration",
  "model_association",
  "lookup",
  "password_handling",
  "orm_persistence",
  "session_cookie",
  "auth_function",
] as const;

/** The reader of the flow-structure pack. */
export function flowStructure() {
  return signalsOf(FLOW_STRUCTURE);
}

/** Whether the span (or the text) carries one of the signals of the flow-structure pack. */
export function hasStructureSignal(text: string, ...signals: string[]): boolean {
  return flowStructure().has(text, ...signals);
}

export function hasPersonalDataRouteReference(span: string, contextSpan: string): boolean {
  const structure = flowStructure();
  const lines = `${span}\n${contextSpan}`.split("\n");
  for (const line of lines) {
    if (!structure.has(line, "route_declaration")) {
      continue;
    }
    // The URL of a Rails route, or the whole line when the route has no `=>` or resource name.
    const url = structure.value(line, "route_url") ?? line;
    if (structure.has(url, "personal_data_route_path")) {
      return true;
    }
  }
  return false;
}

export function findEnclosingPersonalDataRouteLine(
  lines: string[],
  lineIndex: number,
  lookback = 40,
): number | undefined {
  const structure = flowStructure();
  for (let index = lineIndex; index >= Math.max(0, lineIndex - lookback); index -= 1) {
    const line = lines[index] ?? "";
    if (!structure.has(line, "route_declaration")) {
      continue;
    }
    if (hasPersonalDataRouteReference(line, line)) {
      return index + 1;
    }
  }
  return undefined;
}

export function isOrmModelSpan(span: string): boolean {
  if (isRailsFileLevelDeclarationSpan(span)) {
    return true;
  }
  return hasStructureSignal(span, "orm_model", "active_record_class");
}

export function isRailsFileLevelDeclarationSpan(span: string): boolean {
  return hasStructureSignal(span, "model_association", "rails_initializer");
}

/** A Rails association (`has_many :posts`) declares the schema. It moves no data. */
export function isSchemaDeclarationSpan(span: string): boolean {
  return hasStructureSignal(span, "schema_declaration");
}

function isRubyClassHeaderSpan(span: string): boolean {
  return hasStructureSignal(span, "ruby_class_header") && !isRailsFileLevelDeclarationSpan(span);
}

export function hasPersonalDataAssociationReference(span: string, contextSpan: string): boolean {
  return hasStructureSignal(`${span}\n${contextSpan}`, "personal_data_association");
}

export function isRouteDeclarationSpan(span: string, contextSpan: string): boolean {
  return hasStructureSignal(`${span}\n${contextSpan}`, "route_declaration");
}

export function isRouteDeclarationWithPersonalData(span: string, contextSpan: string): boolean {
  if (!isRouteDeclarationSpan(span, contextSpan)) {
    return false;
  }
  return hasPersonalDataRouteReference(span, contextSpan);
}

export function hasIntraComponentTransformationEvidence(span: string, contextSpan: string): boolean {
  if (isSchemaDeclarationSpan(span)) {
    return false;
  }
  if (isRubyClassHeaderSpan(span) && !hasStructureSignal(span, "ruby_personal_data_model_class")) {
    return false;
  }

  if (hasStructureSignal(`${span}\n${contextSpan}`, ...TRANSFORMATION_SIGNALS)) {
    if (isRouteDeclarationSpan(span, contextSpan) && !isRouteDeclarationWithPersonalData(span, contextSpan)) {
      return false;
    }
    return true;
  }
  return false;
}

/** True when the span itself (not the code around it) transforms data. */
export function hasStrongTransformationOnSpan(span: string, _contextSpan?: string): boolean {
  return hasStructureSignal(span, ...TRANSFORMATION_SIGNALS);
}

/** The flow type that the span and the code around it imply. A span that no rule matches is a data_transfer. */
export function inferFlowTypeFromSpan(span: string, contextSpan: string): DataFlowType {
  const match = getRuleEngine().pack("flow-type", "flow_type").firstString(`${span}\n${contextSpan}`);
  return match?.outcome.flow_type ?? "data_transfer";
}

/** Personal-data types (taxonomy concept CURIEs) that a span names, by rule (DATAP-947). */
export function inferDataCategoriesFromSpan(span: string, contextSpan: string): string[] {
  const categories = new Set<string>();
  for (const match of getRuleEngine().pack("data-category", "data_category").matchString(`${span}\n${contextSpan}`)) {
    categories.add(match.outcome.category);
  }
  return [...categories].sort((left, right) => left.localeCompare(right));
}
