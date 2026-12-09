import fs from "fs";
import path from "path";
import YAML from "yaml";

import { loadPiiSignalRules } from "../../../src/pii-signals/pii-signal-rules";
import {
  PERSONAL_DATA_ROOT,
  clearPersonalDataTaxonomyCacheForTest,
  loadPersonalDataTaxonomy,
  personalDataAncestry,
  requirePersonalDataConcept,
  validatePersonalDataTaxonomyDocument,
} from "../../../src/pii-signals/personal-data-taxonomy";
import { getRuleEngine } from "../../../src/rules";

const TAXONOMY_PATH = path.join(__dirname, "..", "..", "..", "patterns", "personal-data-taxonomy.yaml");

function rawDocument(): Record<string, unknown> & { concepts: Array<Record<string, unknown>> } {
  return YAML.parse(fs.readFileSync(TAXONOMY_PATH, "utf8"));
}

/** Top-level DPV-PD categories (children of dpv:PersonalData) the taxonomy uses. */
const DPV_TOP_LEVEL = ["pd:External", "pd:Tracking", "pd:Internal", "pd:Financial", "pd:Social"];

describe("personal-data taxonomy (DPV, DATAP-947)", () => {
  beforeEach(() => clearPersonalDataTaxonomyCacheForTest());

  it("loads with the DPV namespaces and resolves IRIs", () => {
    const taxonomy = loadPersonalDataTaxonomy();
    expect(taxonomy.namespaces.pd).toBe("https://w3id.org/dpv/pd#");
    expect(taxonomy.namespaces.dpv).toBe("https://w3id.org/dpv#");
    expect(requirePersonalDataConcept("pd:EmailAddress").iri).toBe("https://w3id.org/dpv/pd#EmailAddress");
    expect(requirePersonalDataConcept("dpx:FirstName").iri).toBe(`${taxonomy.namespaces.dpx}FirstName`);
  });

  it("puts DPV's top-level categories directly under dpv:PersonalData", () => {
    const taxonomy = loadPersonalDataTaxonomy();
    const topLevel = [...taxonomy.concepts.values()].filter((c) => c.broader === PERSONAL_DATA_ROOT).map((c) => c.id);
    expect(topLevel.sort()).toEqual([...DPV_TOP_LEVEL].sort());
  });

  it("resolves every concept to a top-level DPV category, with a DPV concept above each extension", () => {
    for (const concept of loadPersonalDataTaxonomy().concepts.values()) {
      const chain = personalDataAncestry(concept.id);
      expect(DPV_TOP_LEVEL).toContain(chain[0]);
      expect(chain[chain.length - 1]).toBe(concept.id);
      if (concept.id.startsWith("dpx:")) {
        expect(concept.broader).not.toBe(PERSONAL_DATA_ROOT);
        expect(concept.definition).toBeTruthy();
        expect(chain.slice(0, -1).some((ancestor) => ancestor.startsWith("pd:"))).toBe(true);
      }
    }
  });

  it.each([
    ["dpx:FirstName", "pd:Name"],
    ["dpx:LastName", "pd:Name"],
    ["dpx:FullName", "pd:Name"],
    ["dpx:SocialSecurityNumber", "pd:OfficialID"],
    ["dpx:NationalIdentityNumber", "pd:OfficialID"],
    ["dpx:DriversLicenseNumber", "pd:OfficialID"],
    ["dpx:TaxIdentificationNumber", "pd:OfficialID"],
    ["dpx:PasswordVerifier", "pd:Authenticating"],
    ["dpx:ClientSecret", "pd:SecretText"],
    ["dpx:AccessToken", "pd:Authenticating"],
    ["dpx:SessionToken", "pd:Authenticating"],
    ["dpx:CardholderName", "pd:PaymentCard"],
  ])("places our type %s beneath DPV's %s", (id, parent) => {
    expect(requirePersonalDataConcept(id).broader).toBe(parent);
  });

  it.each([
    ["pd:EmailAddress", "pd:Contact"],
    ["pd:TelephoneNumber", "pd:Contact"],
    ["pd:Passport", "pd:OfficialID"],
    ["pd:BirthDate", "pd:Age"],
    ["pd:Username", "pd:Identifying"],
    ["pd:Password", "pd:Authenticating"],
    ["pd:PaymentCardNumber", "pd:PaymentCard"],
    ["pd:FinancialAccountNumber", "pd:AccountIdentifier"],
  ])("keeps DPV's own parent for %s (%s)", (id, parent) => {
    expect(requirePersonalDataConcept(id).broader).toBe(parent);
  });

  it("names a taxonomy concept in every detector rule and every flow category pattern", () => {
    for (const rule of loadPiiSignalRules()) {
      expect(() => requirePersonalDataConcept(rule.id)).not.toThrow();
    }
    for (const rule of getRuleEngine().pack("data-category", "data_category").rules) {
      expect(() => requirePersonalDataConcept(rule.outcome.category)).not.toThrow();
    }
  });

  describe("validation", () => {
    it("rejects an unknown broader concept", () => {
      const doc = rawDocument();
      doc.concepts.push({ id: "dpx:Nickname", broader: "pd:Nope", definition: "x" });
      expect(() => validatePersonalDataTaxonomyDocument(doc)).toThrow(/unknown broader concept 'pd:Nope'/);
    });

    it("rejects an extension that repeats a DPV term", () => {
      const doc = rawDocument();
      doc.concepts.push({ id: "dpx:EmailAddress", broader: "pd:Contact", definition: "x" });
      expect(() => validatePersonalDataTaxonomyDocument(doc)).toThrow(/repeats the DPV term pd:EmailAddress/);
    });

    it("rejects an extension at the top level or without a definition", () => {
      const top = rawDocument();
      top.concepts.push({ id: "dpx:Thing", broader: PERSONAL_DATA_ROOT, definition: "x" });
      expect(() => validatePersonalDataTaxonomyDocument(top)).toThrow(/must sit beneath a DPV concept/);
      const bare = rawDocument();
      bare.concepts.push({ id: "dpx:Thing", broader: "pd:Name" });
      expect(() => validatePersonalDataTaxonomyDocument(bare)).toThrow(/needs a definition/);
    });

    it("rejects duplicates, cycles and snake_case names", () => {
      const dup = rawDocument();
      dup.concepts.push({ id: "pd:Name", broader: "pd:Identifying" });
      expect(() => validatePersonalDataTaxonomyDocument(dup)).toThrow(/duplicate concept 'pd:Name'/);
      const cycle = rawDocument();
      cycle.concepts.push({ id: "dpx:A", broader: "dpx:B", definition: "x" }, { id: "dpx:B", broader: "dpx:A", definition: "x" });
      expect(() => validatePersonalDataTaxonomyDocument(cycle)).toThrow(/cycle/);
      const snake = rawDocument();
      snake.concepts.push({ id: "email_address", broader: "pd:Contact" });
      expect(() => validatePersonalDataTaxonomyDocument(snake)).toThrow();
    });
  });
});
