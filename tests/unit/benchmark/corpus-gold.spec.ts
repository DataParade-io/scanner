import * as fs from "fs";
import path from "path";
import YAML from "yaml";

import { loadAnnotations, loadBenchmarkManifest, loadConceptScopes, loadLayerScopes } from "../../benchmark/manifest";
import { listBenchmarkRepoKeys } from "../../benchmark/run-benchmark";
import { loadCanonicalGoldFromAnnotation } from "../../eval/canonical";
import { annotationsToEvalCases } from "../../benchmark/to-eval-cases";
import { loadPartialScopeFiles } from "../../benchmark/precision-scopes";
import type { EvalLayer } from "../../eval/types";

const PATTERNS_ROOT = path.join(__dirname, "../../../patterns");
const TAXONOMY_PATH = path.join(PATTERNS_ROOT, "component-taxonomy.yaml");

const ACTOR_USER_MIGRATION_IDS = [
  "auth0-express-customer-actor",
  "directus-admin-actor",
  "directus-user-type",
  "discourse-user-actor",
  "drupal-user-actor",
  "easy-school-student-actor",
  "flask-login-customer-actor",
  "gitea-user-actor",
  "hyperswitch-merchant-customer-actor",
  "keycloak-user-actor",
  "magento-customer-actor",
  "medusa-customer-user-actor",
  "nopcommerce-customer-actor",
  "orchard-user-actor",
  "orchard-iuser-abstraction",
  "pocketbase-customer-actor",
  "posthog-user-actor",
  "redmine-employee-actor",
  "redmine-anonymous-user-actor",
  "redmine-group-actor",
  "saleor-customer-actor",
  "spree-customer-actor",
  "spring-petclinic-customer-actor",
  "strapi-admin-actor",
  "strapi-admin-user-content-type",
  "supabase-js-customer-actor",
  "vapor-customer-actor",
  "wordpress-wp-user-actor",
  "wordpress-comment-actor",
  "yjdh-employee-actor",
] as const;

const ALLOWED_ACTOR_LABELS = new Set(["customer", "admin", "employee"]);

function loadActorSubtypeIds(): Set<string> {
  const raw = fs.readFileSync(TAXONOMY_PATH, "utf8");
  const parsed = YAML.parse(raw) as {
    subtypes: { id: string; type: string }[];
  };
  return new Set(
    parsed.subtypes
      .filter((subtype) => subtype.type === "actor")
      .map((subtype) => subtype.id),
  );
}

describe("imported corpus gold", () => {
  const repoKeys = listBenchmarkRepoKeys();
  const benchmarkRoot = path.join(__dirname, "../../benchmark");

  // KDATAP-973b69: +1 held-out packet (chatwoot, occurrence gold only).
  // KDATAP-b8e4a8: +1 held-out packet (calcom, occurrence gold only).
  // DATAP-818: +7 raw-HTTP packets (omni-ai-automation, marketmenow, jarviscore, scanner-fixtures,
  // scanner-fixtures-cross-file, scanner-fixtures-kwargs, scanner-fixtures-passthrough).
  // DATAP-818: +2 packets (scanner-fixtures-typescript, scanner-fixtures-sdk-names).
  it("ships 40 pinned packets", () => {
    expect(repoKeys).toHaveLength(40);
  });

  it("loads accepted annotations for every declared layer", () => {
    let totalAnnotations = 0;
    let acceptedEvalCases = 0;

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const manifest = loadBenchmarkManifest(repoDir);
      expect(manifest.commit).toMatch(/^[a-f0-9]{40}$/);

      for (const layer of manifest.coverage.layers) {
        const annotations = loadAnnotations(repoDir, layer);
        const cases = annotationsToEvalCases(annotations, repoKey);
        totalAnnotations += annotations.length;
        acceptedEvalCases += cases.length;
        expect(annotations.length).toBeGreaterThan(0);
      }
    }

    expect(totalAnnotations).toBeGreaterThan(1500);
    // KDATAP-a0e80b: 275 source-token data-item rows demoted from accepted → needs_adjudication;
    // KDATAP-9b83f6: five suffix-vs-label false accepts demoted (redmine email + four password verifiers).
    // KDATAP-25b2f4: 113 data-item adjudication accepts applied; exposed-schema-password-not-data-item flipped reject.
    // KDATAP-6b1c67: 27 slice-2 data-item adjudication accepts + 43 rejects applied from slice-2 ledger.
    // KDATAP-47e331: 146 flow adjudication accepts + 17 rejects applied from adjudication ledger.
    // KDATAP-a7c36b: 12 slice-2 flow adjudication accepts applied from slice-2 ledger (PR #62).
    // KDATAP-b702ea: 44 negative component decoys demoted accepted → rejected (LOADER_EXEMPTION fix).
    // KDATAP-d31b6d: 129 internal Ruby classes demoted accepted → rejected by component taxonomy.
    // Task 5.2: +53 accepted data_actions cases across 11 Tier A/B packets.
    // Tier C: +67 accepted (drupal 7, nopcommerce 8, magento 11, wordpress 15, discourse 26).
    // KDATAP-1c4998: -6 accepted occurrence:pd:EmailAddress records superseded by the proposed email labeling packets.
    // KDATAP-3ccf91: -1 accepted occurrence:pd:TelephoneNumber record (saleor-phone-pii-signal) superseded by the phone labeling packets.
    // Rails ActiveRecord models are no longer components (a89f3fea): -129 accepted components.
    // DATAP-818: +34 accepted third_party components and +34 accepted flows in the seven raw-HTTP packets.
    // Components root-cause pass 1 (2026-12-14): -5 accepted components rejected after the code was read.
    // Owner decisions of 2026-12-14: -90 function-level and entity-class components rejected, +77 routes labelled.
    // Routes of redmine and discourse config/routes.rb all labelled (+1132 instead of +77), magento EMAIL and two orchard form models rejected (-3).
    // API components regrouped to one per controller or resource (owner decision, 2026-12-14): 1994 -> 1019, minus the rejected discourse redirect group.
    // Components label pass 2 (2026-12-14): -16 duplicate component records rejected (1018 -> 1002).
    // Components label pass 3: -8 component records that name no component rejected (1002 -> 994).
    // Occurrences label pass 1 (2026-12-14): -10 comment-only occurrence records and -3 duplicate records rejected (994 -> 981).
    // Occurrences label pass 2 (2026-12-14): +21 census records, +5 needs_adjudication records accepted after reading (981 -> 1007).
    // Data flows label pass 1 (2026-12-14): -34 declaration and no-movement flows rejected, -3 duplicates, -29 route flows merged into one per controller or resource.
    // Data flows label pass 3 (2026-12-15): -5 flow records rejected (3 not flows, 2 duplicates), +4 records split per call site, +22 flows added in the jarviscore and omni-ai-automation scopes (941 -> 962).
    // Data items label pass 1 (2026-12-14): +10 accepted cases (962 -> 972).
    // Data items label pass 2 (owner decisions 2026-12-14): +139 accepted data-item records, mostly pd:UID (972 -> 1111), two of them found by reading the code at false positives (review_method mismatch_adjudication).
    // Data items label pass 3: +60 accepted pd:UID records for person keys declared by association lines or used from tables outside the scope (1111 -> 1171).
    // Data flows label pass 4 (2026-12-15): -7 main-set flow records rejected (6 nopcommerce and 1 strapi calls into a business service, decision 2); the development-set changes are not in this corpus (1171 -> 1164).
    // Data flows label pass 5 (2026-12-25): +14 accepted flow records (1164 -> 1178).
    // Data flows label pass 6 (2026-12-25): +1 accepted flow record (1178 -> 1179).
    // Data items label pass 7 (2026-12-25): +101 records added, +66 undecided and +4 rejected records accepted, -2 rejected (1179 -> 1348).
    expect(acceptedEvalCases).toBe(1348);
  });

  it("gives every annotation record an id unique within its packet and layer", () => {
    const duplicates: string[] = [];
    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      for (const layer of loadBenchmarkManifest(repoDir).coverage.layers) {
        const seen = new Set<string>();
        for (const record of loadAnnotations(repoDir, layer)) {
          if (seen.has(record.id)) duplicates.push(`${repoKey}/${layer}/${record.id}`);
          seen.add(record.id);
        }
      }
    }
    expect(duplicates).toEqual([]);
  });

  it("emits canonical gold expectations from corpus annotations (KDATAP-521953)", () => {
    const repoDir = path.join(benchmarkRoot, "repos", "wordpress");
    const annotations = loadAnnotations(repoDir, "components");
    const sample = annotations.find(
      (entry) => entry.subject.key === "asset:database",
    );
    expect(sample).toBeDefined();

    const { record } = loadCanonicalGoldFromAnnotation(sample!, {
      warn: () => undefined,
    });

    expect(record.identity.identityKey).toBe("asset:database");
    expect(record.classification.componentSubtype).toBe("database");
    expect(record.optionalAssertion?.instance).toBeUndefined();
    expect(record.contractVersion).toBeTruthy();
  });

  it("does not store exhaustive_scope_files on annotations (KDATAP-f9bb0f)", () => {
    const violations: string[] = [];

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const annotationsDir = path.join(repoDir, "annotations");
      for (const fileName of fs.readdirSync(annotationsDir)) {
        if (!fileName.endsWith(".yaml")) {
          continue;
        }
        const text = fs.readFileSync(
          path.join(annotationsDir, fileName),
          "utf8",
        );
        if (text.includes("exhaustive_scope_files")) {
          violations.push(`${repoKey}/${fileName}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("stores reviewed precision scope in layer-scopes.yaml (KDATAP-f9bb0f)", () => {
    let scopedPackets = 0;

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const scopesPath = path.join(repoDir, "layer-scopes.yaml");
      if (!fs.existsSync(scopesPath)) {
        continue;
      }
      const scopes = loadLayerScopes(repoDir);
      if (scopes.size === 0) {
        // KDATAP-973b69: a held-out packet may hold only proposed concept scopes (chatwoot).
        expect(loadConceptScopes(repoDir).size).toBeGreaterThan(0);
        continue;
      }
      scopedPackets += 1;
      for (const layer of loadBenchmarkManifest(repoDir).coverage.layers) {
        const canonical = layer === "pii_signals" ? "occurrences" : layer;
        if (scopes.has(canonical as typeof layer)) {
          const record = scopes.get(canonical as typeof layer)!;
          // Data flows label pass 1: a data_flows scope that is not fully labelled is rejected (owner decision, 2026-12-14).
          const allowed = canonical === "data_flows" ? ["accepted", "rejected"] : ["accepted"];
          expect(allowed).toContain(record.provenance.review_state);
          // A scope with no fully labelled file lists the files it read as partial (owner decision, 2026-12-14).
          const read = record.exhaustive_scope_files.length + loadPartialScopeFiles(repoDir, canonical as EvalLayer).length;
          expect(read).toBeGreaterThan(0);
        }
      }
    }

    // DATAP-818: +7 raw-HTTP packets with reviewed components and data_flows scopes.
    expect(scopedPackets).toBe(38);
  });

  it("does not use actor:user in component gold (KDATAP-ea44fe)", () => {
    const violations: string[] = [];

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const annotations = loadAnnotations(repoDir, "components");
      for (const annotation of annotations) {
        if (annotation.subject.key === "actor:user") {
          violations.push(`${repoKey}:${annotation.id}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("retargets former actor:user gold to declared actor subtypes", () => {
    const migrated = new Map<
      string,
      { key: string; labels: string[]; name: string | undefined }
    >();

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const annotations = loadAnnotations(repoDir, "components");
      for (const annotation of annotations) {
        if (
          ACTOR_USER_MIGRATION_IDS.includes(
            annotation.id as (typeof ACTOR_USER_MIGRATION_IDS)[number],
          )
        ) {
          migrated.set(annotation.id, {
            key: annotation.subject.key,
            labels: annotation.expected.labels,
            name: annotation.subject.name,
          });
        }
      }
    }

    expect(migrated.size).toBe(ACTOR_USER_MIGRATION_IDS.length);

    const suffixCounts = { customer: 0, admin: 0, employee: 0 };

    for (const id of ACTOR_USER_MIGRATION_IDS) {
      const row = migrated.get(id);
      expect(row).toBeDefined();

      expect(row!.labels).toHaveLength(1);
      expect(ALLOWED_ACTOR_LABELS.has(row!.labels[0])).toBe(true);
      expect(row!.key).toBe(`actor:${row!.labels[0]}`);

      const suffix = row!.key.slice("actor:".length);
      if (
        suffix === "customer" ||
        suffix === "admin" ||
        suffix === "employee"
      ) {
        suffixCounts[suffix] += 1;
      }

      expect(row!.name?.trim().length).toBeGreaterThan(0);
    }

    expect(suffixCounts).toEqual({ customer: 23, admin: 4, employee: 3 });
  });

  it("uses only declared actor subtypes for actor:* component gold keys", () => {
    const actorSubtypeIds = loadActorSubtypeIds();
    const violations: string[] = [];

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const annotations = loadAnnotations(repoDir, "components");
      for (const annotation of annotations) {
        const key = annotation.subject.key;
        if (!key.startsWith("actor:")) {
          continue;
        }
        const suffix = key.slice("actor:".length);
        if (!actorSubtypeIds.has(suffix)) {
          violations.push(`${repoKey}:${annotation.id}:${key}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("migrated occurrence gold uses occurrences.yaml with canonical keys (KDATAP-fafa9f)", () => {
    const legacyFiles: string[] = [];
    const piiKeyViolations: string[] = [];
    let acceptedOccurrences = 0;
    let adjudicationOccurrences = 0;

    for (const repoKey of repoKeys) {
      const repoDir = path.join(benchmarkRoot, "repos", repoKey);
      const legacyPath = path.join(repoDir, "annotations", "pii_signals.yaml");
      if (fs.existsSync(legacyPath)) {
        legacyFiles.push(`${repoKey}/pii_signals.yaml`);
      }

      const manifest = loadBenchmarkManifest(repoDir);
      if (!manifest.coverage.layers.includes("occurrences")) {
        continue;
      }

      const occurrencesPath = path.join(repoDir, "annotations", "occurrences.yaml");
      expect(fs.existsSync(occurrencesPath)).toBe(true);

      const annotations = loadAnnotations(repoDir, "occurrences");
      for (const annotation of annotations) {
        if (annotation.subject.key.startsWith("pii:")) {
          piiKeyViolations.push(`${repoKey}:${annotation.id}`);
        }
        if (annotation.provenance.review_state === "accepted") {
          acceptedOccurrences += 1;
        }
        if (annotation.provenance.review_state === "needs_adjudication") {
          adjudicationOccurrences += 1;
        }
      }
    }

    expect(legacyFiles).toEqual([]);
    expect(piiKeyViolations).toEqual([]);
    // KDATAP-1c4998: -6 accepted occurrence:pd:EmailAddress records superseded by the proposed email labeling packets.
    // KDATAP-3ccf91: -1 accepted occurrence:pd:TelephoneNumber record superseded by the phone labeling packets.
    // Occurrences label pass 1 (2026-12-14): -10 comment-only records and -3 duplicates rejected.
    // Occurrences label pass 2 (2026-12-14): +21 census records; 7 needs_adjudication records read, 5 accepted, 2 rejected (a duplicate and a confirmed negative).
    expect(acceptedOccurrences).toBe(77);
    expect(adjudicationOccurrences).toBe(271);
  });

  it("maps accepted corpus occurrence:pd:EmailAddress to concept leaf email_address (KDATAP-fafa9f)", () => {
    const repoDir = path.join(benchmarkRoot, "repos", "directus");
    const annotations = loadAnnotations(repoDir, "occurrences");
    const sample = annotations.find(
      (entry) =>
        entry.subject.key === "occurrence:pd:EmailAddress" &&
        entry.provenance.review_state === "accepted",
    );
    expect(sample).toBeDefined();

    const { record } = loadCanonicalGoldFromAnnotation(sample!, {
      warn: () => undefined,
    });

    expect(record.identity.identityKey).toBe("occurrence:pd:EmailAddress");
    expect(record.classification.conceptLeaf).toBe("pd:EmailAddress");
    expect(record.disposition).toBe("accepted");
    expect(
      record.observedTokenCandidates?.some(
        (token) => token.value === sample!.subject.name,
      ),
    ).toBe(true);
  });
});
