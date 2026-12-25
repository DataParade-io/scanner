import {
  buildPersonalDataInventory,
  buildPersonalDataInventoryFromIngest,
  ensureDeclarationEngine,
} from "../../eval-layers/personal-data-inventory";
import { readSchemaFiles } from "../../ingest/schema-files";
import { buildStoredFields } from "../../analyze/stored-fields";
import { buildScanPersonalDataLayers } from "./build-scan-personal-data-layers";
import { attachRuleCatalog } from "./rule-catalog";
import type { OrchestratorScanResult } from "./orchestrator-result";

export async function enrichOrchestratorResultWithPersonalDataLayers(
  rootPath: string,
  result: OrchestratorScanResult,
): Promise<OrchestratorScanResult> {
  await ensureDeclarationEngine();
  const schemaFiles = await readSchemaFiles(rootPath, {
    excludePaths: result.ledgerContext?.config.excludePaths,
  });
  const inventory = result.ledgerContext
    ? buildPersonalDataInventoryFromIngest(
        result.ledgerContext.allIngestedFiles,
        result.ledgerContext.ingestOutcomes,
        schemaFiles,
      )
    : await buildPersonalDataInventory(rootPath);
  const { occurrences, dataItems } = buildScanPersonalDataLayers(inventory);
  // Every stored field gets a result, and the scan says how many it covers (KDATAP-ac0e6f). This
  // reads the same files again with every column type kept; nothing above depends on it.
  const { storedFields, coverage } = buildStoredFields({
    files: inventory.files,
    schemaFiles,
    hits: inventory.hits,
    decisions: inventory.fieldDecisions,
    components: result.scanResult.components,
    ...(inventory.storedCatalog ? { catalog: inventory.storedCatalog } : {}),
  });
  return attachRuleCatalog({ ...result, occurrences, dataItems, storedFields, storedFieldCoverage: coverage });
}
