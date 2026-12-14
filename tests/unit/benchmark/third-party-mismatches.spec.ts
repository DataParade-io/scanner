import fs from "fs";
import path from "path";

import { parseThirdPartyLabels } from "../../benchmark/third-party-labels";
import {
  buildMismatches,
  MISMATCH_FILE_SCHEMA,
  validateMismatchFile,
} from "../../benchmark/third-party-mismatches";
import type { ThirdPartyPacketRow } from "../../benchmark/third-party-report";

const MISMATCH_DIR = path.join(__dirname, "../../benchmark/history/mismatches");

const labelYaml = {
  version: "third-party-labels/1",
  vendors: [
    {
      vendor: "acme",
      subject_key: "third_party:acme",
      component_subtype: "api",
      sends_data: true,
      route: "sdk",
      subprocessor: "yes",
      data_categories: ["pd:EmailAddress"],
      provenance: {
        manifest: [{ file_path: "package.json", line: 3, package: "acme" }],
        imports: [{ file_path: "src/a.ts", line: 1, module: "acme" }],
        call_sites: [{ file_path: "src/a.ts", line: 9 }],
        review_method: "mismatch_adjudication",
        adjudicated_in_run: "20261213T000000Z-third-party-benchmark-abcdef12.json",
        reviewed_by: "claude-sonnet-5.5",
        reviewed_at: "2026-12-13",
      },
      uncertain: false,
      rationale: "x",
      review_state: "proposed",
      proposed_by: "t",
      proposed_at: "2026-12-12",
    },
  ],
};

describe("third-party mismatch file", () => {
  it("the label parser accepts adjudication fields in provenance", () => {
    const parsed = parseThirdPartyLabels(labelYaml, "t");
    expect(parsed.vendors[0].provenance.call_sites).toHaveLength(1);
  });

  it("lists misses with label evidence and false positives with scanner evidence", () => {
    const label = parseThirdPartyLabels(labelYaml, "t").vendors[0];
    const row = {
      repoKey: "p",
      commit: "c",
      score: {
        misses: [{ subject_key: "third_party:acme", route: "sdk", cause: "provenance_wrong", uncertain: false }],
        falsePositives: ["third_party:other"],
      },
      mismatchEvidence: {
        labels: { "third_party:acme": label },
        predicted: {
          "third_party:acme": [{ file_path: "src/b.ts", line: 4 }],
          "third_party:other": [{ file_path: "src/c.ts", line: 2 }],
        },
      },
    } as unknown as ThirdPartyPacketRow;
    const [miss, fp] = buildMismatches([row]);
    expect(miss).toMatchObject({ id: "p/third_party:acme/miss", cause: "provenance_wrong", root_cause: null, action: null, note: "" });
    expect(miss.label_evidence?.call_sites).toEqual([{ file_path: "src/a.ts", line: 9 }]);
    expect(miss.scanner_evidence).toEqual([{ file_path: "src/b.ts", line: 4 }]);
    expect(fp).toMatchObject({ kind: "false_positive", cause: "false_positive", vendor: "third_party:other" });
    expect(fp.scanner_evidence).toEqual([{ file_path: "src/c.ts", line: 2 }]);
  });

  it("rejects half-filled and inconsistent classifications", () => {
    const base = { schema: MISMATCH_FILE_SCHEMA, mismatches: [{ id: "a", root_cause: "label_wrong", action: null, note: "" }] };
    expect(validateMismatchFile(base).length).toBeGreaterThan(0);
    const bad = { schema: MISMATCH_FILE_SCHEMA, mismatches: [{ id: "a", root_cause: "scanner_miss", action: "label_fix", note: "n" }] };
    expect(validateMismatchFile(bad)).toEqual(["a: scanner_miss cannot take label_fix"]);
    const ok = { schema: MISMATCH_FILE_SCHEMA, mismatches: [{ id: "a", root_cause: "scanner_miss", action: "scanner_fix", note: "n" }] };
    expect(validateMismatchFile(ok)).toEqual([]);
  });

  it("every committed mismatch file is valid and names an existing run record", () => {
    if (!fs.existsSync(MISMATCH_DIR)) return;
    for (const name of fs.readdirSync(MISMATCH_DIR).filter((f) => f.endsWith(".json") && f.includes("-third-party-"))) {
      const file = JSON.parse(fs.readFileSync(path.join(MISMATCH_DIR, name), "utf8"));
      expect(validateMismatchFile(file)).toEqual([]);
      if (file.run_record) {
        expect(fs.existsSync(path.join(MISMATCH_DIR, "..", "runs", file.run_record))).toBe(true);
      }
    }
  });
});
