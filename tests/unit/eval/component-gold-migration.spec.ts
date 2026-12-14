import path from "path";

import { listBenchmarkRepoKeys } from "../../benchmark/run-benchmark";
import { loadAnnotations } from "../../benchmark/manifest";
import {
  buildComponentMigrationLedger,
  loadCanonicalGoldFromAnnotation,
  type ComponentMigrationLedgerEntry,
} from "../../eval/canonical";

// Components root-cause pass 1 (2026-12-14): entity-class actor records were rejected, so only the
// actor records that are not entity classes are still retargeted.
const ACTOR_USER_MIGRATION_IDS = [
  "auth0-express-customer-actor",
  "hyperswitch-merchant-customer-actor",
  "vapor-customer-actor",
] as const;

describe("component gold structured identity migration (KDATAP-8aed54)", () => {
  const benchmarkRoot = path.join(__dirname, "../../benchmark");
  const ledger = buildComponentMigrationLedger(benchmarkRoot);

  // DATAP-818: +46 accepted raw-HTTP rows, 42 with a vendor (390 -> 436, vendor 16 -> 58).
  // Components root-cause pass 1 (2026-12-14): -5 rows rejected after the code was read (436 -> 431).
  // Owner decisions of 2026-12-14: -59 function-level and -31 entity-class rows rejected, +77 route rows
  // (redmine 74, discourse 3) labelled (431 -> 418). Then every route of both files labelled from the file (+1132) and
  // magento CustomerInterface::EMAIL and two orchard form models rejected (418 - 77 + 1132 - 3 = 1470).
  // Then API components regrouped to one per controller or resource: 1132 route records + 9 older discourse route records + 41 webapi.xml records +
  // 2 drupal records (1184 in all) became 209 records (1470 - 1184 + 209 = 495), owner decision of 2026-12-14; the discourse redirect group is rejected (494).
  // Components label pass 2 (2026-12-14): -16 duplicate records of one component rejected and merged into the survivor (478).
  // Components label pass 3: -8 records that name a call, a property, a constant, a field type, a serializer, a log model or an association (470).
  it("accounts for all 470 accepted component rows after Ruby taxonomy correction", () => {
    expect(ledger.totalRows).toBe(470);
    expect(ledger.buckets.mechanical).toBe(409);
    expect(ledger.buckets.vendor).toBe(58);
    expect(ledger.buckets.actor_user_retarget).toBe(3);
    expect(
      ledger.buckets.mechanical +
        ledger.buckets.vendor +
        ledger.buckets.actor_user_retarget,
    ).toBe(470);
  });

  it("assigns distinct entityIds to rows that share an identityKey in one packet", () => {
    const groups = new Map<string, ComponentMigrationLedgerEntry[]>();
    for (const entry of ledger.entries) {
      const key = `${entry.repoKey}|${entry.identityKey}`;
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
    const shared = [...groups.values()].filter((rows) => rows.length > 1);

    expect(shared.length).toBeGreaterThan(0);
    for (const rows of shared) {
      expect(new Set(rows.map((row) => row.entityId)).size).toBe(rows.length);
    }
  });

  it("never invents optionalAssertion.instance on migrated gold", () => {
    for (const repoKey of listBenchmarkRepoKeys(benchmarkRoot)) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const annotations = loadAnnotations(repoDir, "components");
      for (const annotation of annotations) {
        if (annotation.provenance.review_state !== "accepted") {
          continue;
        }
        const { record } = loadCanonicalGoldFromAnnotation(annotation, {
          repoKey,
        });
        expect(record.optionalAssertion?.instance).toBeUndefined();
      }
    }
  });

  it("asserts vendor on exactly 58 third_party rows (KDATAP-b702ea: 36 negative vendor decoys demoted; DATAP-818: +42)", () => {
    const vendorRows = ledger.entries.filter(
      (entry: ComponentMigrationLedgerEntry) => entry.bucket === "vendor",
    );
    expect(vendorRows).toHaveLength(58);
    for (const row of vendorRows) {
      expect(row.vendor).toBeTruthy();
      expect(row.identityKey).toMatch(/^third_party:/);
      expect(row.identityKey).not.toBe(`third_party:${row.vendor}`);
    }
  });

  it("maps third_party:checkr to saas_service subtype with vendor checkr", () => {
    const checkr = ledger.entries.find(
      (entry: ComponentMigrationLedgerEntry) =>
        entry.annotationId === "vgs-django-third-party-checkr",
    );
    expect(checkr).toBeDefined();
    expect(checkr!.identityKey).toBe("third_party:saas_service");
    expect(checkr!.vendor).toBe("checkr");
    expect(checkr!.entityId).toBe("vgs-django::vgs-django-third-party-checkr");
  });

  it("does not use actor:user anywhere in corpus component gold", () => {
    const actorUser = ledger.entries.filter(
      (entry: ComponentMigrationLedgerEntry) =>
        entry.legacySubjectKey === "actor:user",
    );
    expect(actorUser).toHaveLength(0);
  });

  it("covers every actor_user_retarget id from PR #17", () => {
    const retargeted = new Set(
      ledger.entries
        .filter(
          (entry: ComponentMigrationLedgerEntry) =>
            entry.bucket === "actor_user_retarget",
        )
        .map((entry: ComponentMigrationLedgerEntry) => entry.annotationId),
    );
    for (const id of ACTOR_USER_MIGRATION_IDS) {
      expect(retargeted.has(id)).toBe(true);
    }
    expect(retargeted.size).toBe(ACTOR_USER_MIGRATION_IDS.length);
  });

  it("persists canonical.entity_id on every accepted component annotation", () => {
    for (const repoKey of listBenchmarkRepoKeys(benchmarkRoot)) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const annotations = loadAnnotations(repoDir, "components");
      for (const annotation of annotations) {
        if (annotation.provenance.review_state !== "accepted") {
          continue;
        }
        expect(annotation.canonical?.entity_id).toBe(
          `${repoKey}::${annotation.id}`,
        );
        expect(annotation.canonical?.identity_key).toBeTruthy();
      }
    }
  });
});
