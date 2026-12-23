import { loadPiiSignalRules } from "../../../src/pii-signals/pii-signal-rules";
import {
  categoryOnlyConcepts,
  clearPersonalDataConceptMapCacheForTest,
  loadPersonalDataConceptMap,
  ruleIdForFieldSuffix,
  ruleIdToAncestry,
  ruleIdToConceptLeaf,
  tryConceptAncestry,
  tryRuleIdToConceptEntry,
} from "../../eval/canonical";

/**
 * Reviewed rule -> DPV ancestry table (DATAP-947). The top-level DPV category comes first and
 * the rule's own type last; `dpv:PersonalData` is left out.
 */
const LOCKED_ROWS: ReadonlyArray<{ ruleId: string; ancestry: readonly string[] }> = [
  { ruleId: "dpx:FirstName", ancestry: ["pd:External", "pd:Identifying", "pd:Name", "dpx:FirstName"] },
  { ruleId: "dpx:LastName", ancestry: ["pd:External", "pd:Identifying", "pd:Name", "dpx:LastName"] },
  { ruleId: "dpx:FullName", ancestry: ["pd:External", "pd:Identifying", "pd:Name", "dpx:FullName"] },
  { ruleId: "pd:BirthDate", ancestry: ["pd:External", "pd:PhysicalCharacteristic", "pd:Age", "pd:BirthDate"] },
  { ruleId: "pd:TelephoneNumber", ancestry: ["pd:Tracking", "pd:Contact", "pd:TelephoneNumber"] },
  { ruleId: "pd:PhysicalAddress", ancestry: ["pd:Tracking", "pd:Location", "pd:PhysicalAddress"] },
  { ruleId: "pd:Street", ancestry: ["pd:Tracking", "pd:Location", "pd:PhysicalAddress", "pd:Street"] },
  { ruleId: "pd:PostalCode", ancestry: ["pd:Tracking", "pd:Location", "pd:PhysicalAddress", "pd:PostalCode"] },
  { ruleId: "pd:City", ancestry: ["pd:Tracking", "pd:Location", "pd:PhysicalAddress", "pd:City"] },
  { ruleId: "pd:Region", ancestry: ["pd:Tracking", "pd:Location", "pd:PhysicalAddress", "pd:Region"] },
  {
    ruleId: "dpx:SocialSecurityNumber",
    ancestry: ["pd:External", "pd:Identifying", "pd:OfficialID", "dpx:SocialSecurityNumber"],
  },
  { ruleId: "pd:Passport", ancestry: ["pd:External", "pd:Identifying", "pd:OfficialID", "pd:Passport"] },
  {
    ruleId: "dpx:NationalIdentityNumber",
    ancestry: ["pd:External", "pd:Identifying", "pd:OfficialID", "dpx:NationalIdentityNumber"],
  },
  {
    ruleId: "dpx:DriversLicenseNumber",
    ancestry: ["pd:External", "pd:Identifying", "pd:OfficialID", "dpx:DriversLicenseNumber"],
  },
  {
    ruleId: "dpx:TaxIdentificationNumber",
    ancestry: ["pd:External", "pd:Identifying", "pd:OfficialID", "dpx:TaxIdentificationNumber"],
  },
  {
    ruleId: "pd:FinancialAccountNumber",
    ancestry: ["pd:Financial", "pd:FinancialAccount", "pd:AccountIdentifier", "pd:FinancialAccountNumber"],
  },
  { ruleId: "pd:Username", ancestry: ["pd:External", "pd:Identifying", "pd:Username"] },
  { ruleId: "pd:UID", ancestry: ["pd:External", "pd:Identifying", "pd:UID"] },
  { ruleId: "pd:EmailAddress", ancestry: ["pd:Tracking", "pd:Contact", "pd:EmailAddress"] },
  { ruleId: "pd:Password", ancestry: ["pd:Internal", "pd:Authenticating", "pd:Password"] },
  { ruleId: "pd:SecretText", ancestry: ["pd:Internal", "pd:Authenticating", "pd:SecretText"] },
  { ruleId: "pd:IPAddress", ancestry: ["pd:Tracking", "pd:DeviceBased", "pd:IPAddress"] },
  { ruleId: "dpx:AccessToken", ancestry: ["pd:Internal", "pd:Authenticating", "dpx:AccessToken"] },
  { ruleId: "dpx:SessionToken", ancestry: ["pd:Internal", "pd:Authenticating", "dpx:SessionToken"] },
  { ruleId: "pd:Location", ancestry: ["pd:Tracking", "pd:Location"] },
  { ruleId: "pd:Tracking", ancestry: ["pd:Tracking"] },
  { ruleId: "pd:Name", ancestry: ["pd:External", "pd:Identifying", "pd:Name"] },
];

describe("personal data concept map", () => {
  beforeEach(() => {
    clearPersonalDataConceptMapCacheForTest();
  });

  it("has one entry per detector rule, and each rule detects exactly its own concept", () => {
    const ruleIds = loadPiiSignalRules().map((rule) => rule.id);
    const map = loadPersonalDataConceptMap();
    expect(map.entries.map((entry) => entry.ruleId)).toEqual(ruleIds);
    for (const entry of map.entries) {
      expect(entry.conceptLeaf).toBe(entry.ruleId);
    }
  });

  it("matches the locked reviewed table", () => {
    expect(loadPersonalDataConceptMap().entries).toHaveLength(LOCKED_ROWS.length);
    for (const row of LOCKED_ROWS) {
      expect(ruleIdToConceptLeaf(row.ruleId)).toBe(row.ruleId);
      expect(ruleIdToAncestry(row.ruleId)).toEqual(row.ancestry);
    }
  });

  it("looks rule ids up without case and keeps the taxonomy spelling", () => {
    expect(tryRuleIdToConceptEntry("pd:emailaddress")?.conceptLeaf).toBe("pd:EmailAddress");
    expect(tryConceptAncestry("PD:STREET")).toEqual(["pd:Tracking", "pd:Location", "pd:PhysicalAddress", "pd:Street"]);
  });

  it("does not know the pre-DPV names", () => {
    for (const old of ["email", "email_address", "user_email", "ssn", "social_security_number", "phone_number", "person_name"]) {
      expect(tryRuleIdToConceptEntry(old)).toBeUndefined();
      expect(tryConceptAncestry(old)).toBeUndefined();
      expect(() => ruleIdToConceptLeaf(old)).toThrow(/No detector rule detects/);
    }
  });

  it("lists concepts no rule detects, for gold that labels a broader category", () => {
    const categories = categoryOnlyConcepts();
    expect(categories).toEqual(expect.arrayContaining(["pd:Identifying", "pd:OfficialID", "pd:Residency"]));
    expect(categories).not.toContain("pd:Street");
    expect(categories).not.toContain("pd:EmailAddress");
    // pii-signals/user-id detects pd:UID (owner decision of 2026-12-14).
    expect(categories).not.toContain("pd:UID");
  });

  it("finds the rule for a field-name suffix by the rule's name words", () => {
    expect(ruleIdForFieldSuffix("email")).toBe("pd:EmailAddress");
    expect(ruleIdForFieldSuffix("phone_number")).toBe("pd:TelephoneNumber");
    expect(ruleIdForFieldSuffix("date_of_birth")).toBe("pd:BirthDate");
    expect(ruleIdForFieldSuffix("id")).toBeUndefined();
  });
});
