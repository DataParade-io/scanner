import type { SourceLocation } from "./file";
import type { RuleProvenance } from "./provenance";

export type PatternId =
  | "express_route"
  | "database_connection"
  | "external_api_call"
  | "auth_middleware"
  | "config_file"
  | "env_variable"
  | "lambda_handler"
  | "container_service"
  | "web_actor"
  | "service_actor"
  | "terraform_resource"
  | "terraform_module"
  | "terraform_provider";

/** All valid pattern IDs; use for runtime validation (e.g. YAML config). */
export const PATTERN_IDS: readonly PatternId[] = [
  "express_route",
  "database_connection",
  "external_api_call",
  "auth_middleware",
  "config_file",
  "env_variable",
  "lambda_handler",
  "container_service",
  "web_actor",
  "service_actor",
  "terraform_resource",
  "terraform_module",
  "terraform_provider",
];

export interface RawFinding extends RuleProvenance {
  pattern: PatternId;
  name: string;
  description?: string;
  confidence: number;
  location: SourceLocation;
  properties: Record<string, unknown>;
  /**
   * True when the finding comes from a dependency manifest (package.json, requirements.txt, go.mod,
   * a Gemfile ...): the project declares the package, nothing here calls it. A third party whose
   * findings all have this flag is reported as declared only.
   */
  declaredDependency?: boolean;
}

