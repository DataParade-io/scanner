import type { AnnotationRecord } from "../../../benchmark/schema";
import {
  buildDataItemCandidate,
  buildDataItemMigrationLedger,
  classifyDataItemRow,
  isSourceTokenKeyedSuffix,
  lookupSuffixInConceptMap,
  shouldFlipReviewState,
} from "../../../eval/canonical/compat/data-item-migration";
import {
  isAcceptedEvaluablePositive,
  loadCanonicalGoldFromAnnotation,
} from "../../../eval/canonical";

function dataItemRecord(
  overrides: Partial<AnnotationRecord> & Pick<AnnotationRecord, "id">,
): AnnotationRecord {
  return {
    layer: "data_items",
    subject: { key: "data_item:id", name: "id" },
    evidence: { file_path: "app/models/user.rb", start_line: 10, end_line: 10 },
    expected: { status: "positive", labels: ["pd:UID"] },
    rationale: "Primary key column",
    provenance: {
      proposed_by: "test",
      proposed_at: "2026-08-31",
      review_state: "accepted",
    },
    ...overrides,
  };
}

describe("data-item migration", () => {
  it("classifies source-token id rows as tier E without map match", () => {
    // A label no detector rule produces: pd:UID has its own rule since occurrences round 1.
    const bucket = classifyDataItemRow(
      dataItemRecord({ id: "tier-e", expected: { status: "positive", labels: ["pd:Identifying"] } }),
      "verified",
    ).bucket;
    expect(bucket).toBe("tier_e_never_auto_map");
    expect(lookupSuffixInConceptMap("id")).toBeUndefined();
  });

  it("classifies an id row labelled pd:UID as label-guided, since a rule detects pd:UID", () => {
    expect(classifyDataItemRow(dataItemRecord({ id: "uid-label" }), "verified").bucket).toBe("tier_b_label_guided");
  });

  it("classifies label-guided mail row as tier B", () => {
    const bucket = classifyDataItemRow(
      dataItemRecord({
        id: "tier-b",
        subject: { key: "data_item:mail", name: "mail" },
        expected: { status: "positive", labels: ["pd:EmailAddress"] },
      }),
      "verified",
    ).bucket;
    expect(bucket).toBe("tier_b_label_guided");
  });

  it("classifies canonical suffix first_name as tier A", () => {
    const bucket = classifyDataItemRow(
      dataItemRecord({
        id: "tier-a",
        subject: { key: "data_item:first_name", name: "firstName" },
        expected: { status: "positive", labels: ["pd:Identifying"] },
      }),
      "verified",
    ).bucket;
    expect(bucket).toBe("tier_a_canonical_suffix");
  });

  it("classifies suffix-vs-label email conflict as tier B", () => {
    const result = classifyDataItemRow(
      dataItemRecord({
        id: "redmine-email-address",
        subject: { key: "data_item:address", name: "address" },
        expected: { status: "positive", labels: ["pd:EmailAddress"] },
      }),
      "skipped",
    );
    expect(result.bucket).toBe("tier_b_label_guided");
    expect(result.mapEntry?.ruleId).toBe("pd:EmailAddress");
    expect(result.mapEntry?.conceptLeaf).toBe("pd:EmailAddress");
  });

  it("classifies password_verifier label vs password suffix as tier C", () => {
    const result = classifyDataItemRow(
      dataItemRecord({
        id: "directus-user-password",
        subject: { key: "data_item:password", name: "password" },
        expected: { status: "positive", labels: ["dpx:PasswordVerifier"] },
      }),
      "skipped",
    );
    expect(result.bucket).toBe("tier_c_category_unmapped");
    expect(result.mapEntry).toBeUndefined();
  });

  it("maps a pd:SecretText label with a password name by the label, now that the scanner detects pd:SecretText", () => {
    const bucket = classifyDataItemRow(
      dataItemRecord({
        id: "redmine-plain-password",
        subject: { key: "data_item:password", name: "password" },
        expected: { status: "positive", labels: ["pd:SecretText"] },
      }),
      "skipped",
    ).bucket;
    expect(bucket).toBe("tier_b_label_guided");
  });

  it("keeps directus first_name with person_name label as tier A", () => {
    const bucket = classifyDataItemRow(
      dataItemRecord({
        id: "directus-user-first-name",
        subject: { key: "data_item:first_name", name: "first_name" },
        expected: { status: "positive", labels: ["pd:Identifying"] },
      }),
      "skipped",
    ).bucket;
    expect(bucket).toBe("tier_a_canonical_suffix");
  });

  it("builds candidate without rewriting subject.key", () => {
    const record = dataItemRecord({
      id: "candidate-row",
      subject: { key: "data_item:mail", name: "mail" },
      expected: { status: "positive", labels: ["pd:EmailAddress"] },
    });
    const candidate = buildDataItemCandidate(
      "tier_b_label_guided",
      lookupSuffixInConceptMap("email")!,
      "verified",
    );
    expect(candidate.proposed_identity_key).toBe("data_item:pd:EmailAddress");
    expect(candidate.proposed_concept_leaf).toBe("pd:EmailAddress");
    expect(record.subject.key).toBe("data_item:mail");
  });

  it("flips accepted rows when suffix is not in concept map", () => {
    expect(shouldFlipReviewState(dataItemRecord({ id: "flip" }))).toBe(true);
    expect(
      shouldFlipReviewState(
        dataItemRecord({
          id: "no-flip",
          subject: { key: "data_item:first_name", name: "firstName" },
        }),
      ),
    ).toBe(false);
  });

  it("does not promote data-item candidate to evaluable positive", () => {
    const { record } = loadCanonicalGoldFromAnnotation(
      dataItemRecord({
        id: "non-scoring",
        subject: { key: "data_item:mail", name: "mail" },
        provenance: {
          proposed_by: "test",
          proposed_at: "2026-08-31",
          review_state: "needs_adjudication",
        },
        candidate: buildDataItemCandidate(
          "tier_b_label_guided",
          lookupSuffixInConceptMap("email")!,
          "verified",
        ),
      }),
    );

    expect(record.identity.identityKey).toBe("data_item:pd:EmailAddress");
    expect(record.classification.conceptLeaf).toBe("pd:EmailAddress");
    expect(isAcceptedEvaluablePositive(record)).toBe(false);
    expect(
      record.observedTokenCandidates?.some(
        (token) => token.provenance === "data-item-candidate-leaf",
      ),
    ).toBe(true);
  });

  // 573 before data-items label pass 7, which added 101 records to the main set.
  it("ledger preserves 674 rows with bucket accounting", () => {
    const ledger = buildDataItemMigrationLedger();
    expect(ledger.totalRows).toBe(674);
    expect(ledger.entries).toHaveLength(674);
    const bucketSum = Object.values(ledger.buckets).reduce<number>(
      (sum, count) => sum + count,
      0,
    );
    expect(bucketSum).toBe(674);
    expect(ledger.sourceTokenNoMapMatch).toBeGreaterThanOrEqual(300);
  });

  it("tracks source-token keyed census separately from map match", () => {
    expect(isSourceTokenKeyedSuffix("id", "id")).toBe(true);
    expect(isSourceTokenKeyedSuffix("first_name", "firstName")).toBe(false);
    expect(isSourceTokenKeyedSuffix("username", "username")).toBe(true);
  });
});
