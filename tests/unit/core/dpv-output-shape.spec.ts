import path from "path";

import { createDefaultScanConfiguration, scan } from "../../../src/core/pipeline/orchestrator";
import { isPersonalDataConcept } from "../../../src/pii-signals/personal-data-taxonomy";

/**
 * Output shape after DATAP-947: every personal-data type in a scan result is a concept of
 * patterns/personal-data-taxonomy.yaml, written as a CURIE, and no pre-DPV name survives.
 */

const PRE_DPV_NAMES = [
  "email",
  "email_address",
  "user_email",
  "password",
  "user_password",
  "phone_number",
  "first_name",
  "address",
  "username",
  "ssn",
  "session",
  "access_token",
];

const CURIE = /^(pd|dpx):[A-Z][A-Za-z0-9]*$/;

describe("scan output names personal data with DPV concepts", () => {
  const fixtures = ["flow-data-categories", "jvm-manifests-basic", "ruby-basic"];

  it.each(fixtures)("%s: flow categories, data items, occurrences and groups use taxonomy CURIEs", async (fixture) => {
    const root = path.join(__dirname, "..", "..", "fixtures", fixture);
    const result = await scan(root, createDefaultScanConfiguration({ enableAiInference: false }));

    const flowCategories = result.scanResult.dataFlows.flatMap((flow) => flow.dataCategories ?? []);
    const itemTypes = result.dataItems.map((item) => item.id.replace(/^data_item:/, ""));
    const labels = [
      ...result.dataItems.flatMap((item) => item.labels),
      ...result.occurrences.flatMap((occurrence) => occurrence.labels),
    ];
    expect(itemTypes.length + flowCategories.length).toBeGreaterThan(0);

    for (const type of [...flowCategories, ...itemTypes, ...labels]) {
      expect(type).toMatch(CURIE);
      expect(isPersonalDataConcept(type)).toBe(true);
      expect(PRE_DPV_NAMES).not.toContain(type);
    }

    for (const item of result.dataItems) {
      const type = item.id.replace(/^data_item:/, "");
      // A data item's labels are its own type.
      expect(item.labels).toEqual([type]);
      for (const group of item.groups ?? []) {
        expect(group.id.startsWith(type)).toBe(true);
      }
    }
    for (const occurrence of result.occurrences) {
      const [prefix, curiePrefix, local] = occurrence.id.split(":");
      expect(prefix).toBe("occurrence");
      expect(isPersonalDataConcept(`${curiePrefix}:${local}`)).toBe(true);
    }
  });
});
