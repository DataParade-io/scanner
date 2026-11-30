import fs from "fs";
import path from "path";
import YAML from "yaml";
import { z } from "zod";

/**
 * The scanner's personal-data taxonomy (DATAP-947): W3C DPV personal-data concepts at the
 * top, our more specific types beneath them. Every personal-data type the scanner emits is a
 * concept id here, written as a CURIE (`pd:EmailAddress`, `dpx:FirstName`). See
 * patterns/personal-data-taxonomy.yaml and docs/dpv-taxonomy.md.
 */

/** The DPV root every top-level concept hangs from; not itself a concept in the file. */
export const PERSONAL_DATA_ROOT = "dpv:PersonalData";

const CURIE = /^([a-z][a-z0-9]*):([A-Z][A-Za-z0-9]*)$/;

const conceptSchema = z
  .object({
    id: z.string().regex(CURIE),
    broader: z.string().regex(CURIE),
    definition: z.string().min(1).optional(),
  })
  .strict();

const documentSchema = z
  .object({
    version: z.string().min(1),
    dpv_version: z.string().min(1),
    namespaces: z.record(z.string(), z.string().url()),
    concepts: z.array(conceptSchema).min(1),
  })
  .strict();

export interface PersonalDataConcept {
  /** CURIE, e.g. `pd:EmailAddress`. */
  id: string;
  /** Full IRI, e.g. `https://w3id.org/dpv/pd#EmailAddress`. */
  iri: string;
  /** Direct parent CURIE; `dpv:PersonalData` for a top-level DPV category. */
  broader: string;
  /** Present on our extension concepts, which DPV does not define. */
  definition?: string;
}

export interface PersonalDataTaxonomy {
  version: string;
  dpvVersion: string;
  namespaces: Readonly<Record<string, string>>;
  concepts: ReadonlyMap<string, PersonalDataConcept>;
}

/** Prefix of DPV's personal-data extension; its concepts are DPV's own terms. */
export const DPV_PD_PREFIX = "pd";
/** Prefix of our extension namespace; its concepts sit beneath a DPV concept. */
export const EXTENSION_PREFIX = "dpx";

function splitCurie(curie: string): { prefix: string; local: string } {
  const match = CURIE.exec(curie);
  if (!match) throw new Error(`personal-data taxonomy: '${curie}' is not a CURIE like pd:EmailAddress`);
  return { prefix: match[1], local: match[2] };
}

/**
 * Validate a parsed taxonomy document: known prefixes, unique ids, every `broader` a
 * concept or the DPV root, no cycles, extension concepts defined and beneath DPV, and no
 * extension local name that repeats a DPV term in the file.
 */
export function validatePersonalDataTaxonomyDocument(parsed: unknown): PersonalDataTaxonomy {
  const doc = documentSchema.parse(parsed);
  for (const prefix of ["dpv", DPV_PD_PREFIX, EXTENSION_PREFIX]) {
    if (!doc.namespaces[prefix]) {
      throw new Error(`personal-data taxonomy: namespace '${prefix}' is missing`);
    }
  }

  const concepts = new Map<string, PersonalDataConcept>();
  for (const row of doc.concepts) {
    const { prefix, local } = splitCurie(row.id);
    if (prefix !== DPV_PD_PREFIX && prefix !== EXTENSION_PREFIX) {
      throw new Error(`personal-data taxonomy: '${row.id}' must use the '${DPV_PD_PREFIX}' or '${EXTENSION_PREFIX}' prefix`);
    }
    if (concepts.has(row.id)) {
      throw new Error(`personal-data taxonomy: duplicate concept '${row.id}'`);
    }
    if (prefix === EXTENSION_PREFIX && !row.definition) {
      throw new Error(`personal-data taxonomy: extension concept '${row.id}' needs a definition`);
    }
    if (prefix === DPV_PD_PREFIX && row.definition) {
      throw new Error(`personal-data taxonomy: '${row.id}' is a DPV term; DPV defines it, so give no definition`);
    }
    concepts.set(row.id, {
      id: row.id,
      iri: `${doc.namespaces[prefix]}${local}`,
      broader: row.broader,
      ...(row.definition ? { definition: row.definition } : {}),
    });
  }

  const dpvLocalNames = new Set(
    [...concepts.keys()].filter((id) => splitCurie(id).prefix === DPV_PD_PREFIX).map((id) => splitCurie(id).local),
  );
  for (const concept of concepts.values()) {
    const { prefix, local } = splitCurie(concept.id);
    if (prefix === EXTENSION_PREFIX && dpvLocalNames.has(local)) {
      throw new Error(`personal-data taxonomy: '${concept.id}' repeats the DPV term pd:${local}; use the DPV term`);
    }
    if (concept.broader !== PERSONAL_DATA_ROOT && !concepts.has(concept.broader)) {
      throw new Error(`personal-data taxonomy: '${concept.id}' has unknown broader concept '${concept.broader}'`);
    }
    if (prefix === EXTENSION_PREFIX && concept.broader === PERSONAL_DATA_ROOT) {
      throw new Error(`personal-data taxonomy: extension concept '${concept.id}' must sit beneath a DPV concept`);
    }
    if (prefix === DPV_PD_PREFIX && splitCurie(concept.broader).prefix === EXTENSION_PREFIX) {
      throw new Error(`personal-data taxonomy: DPV concept '${concept.id}' cannot sit beneath an extension concept`);
    }
  }

  const taxonomy: PersonalDataTaxonomy = {
    version: doc.version,
    dpvVersion: doc.dpv_version,
    namespaces: doc.namespaces,
    concepts,
  };
  for (const id of concepts.keys()) ancestryIn(taxonomy, id);
  return taxonomy;
}

function ancestryIn(taxonomy: PersonalDataTaxonomy, id: string): string[] {
  const chain: string[] = [];
  let current: string | undefined = id;
  while (current && current !== PERSONAL_DATA_ROOT) {
    if (chain.includes(current)) {
      throw new Error(`personal-data taxonomy: cycle through '${current}'`);
    }
    const concept = taxonomy.concepts.get(current);
    if (!concept) throw new Error(`personal-data taxonomy: unknown concept '${current}'`);
    chain.unshift(current);
    current = concept.broader;
  }
  return chain;
}

let cached: PersonalDataTaxonomy | undefined;

export function clearPersonalDataTaxonomyCacheForTest(): void {
  cached = undefined;
}

function taxonomyPath(): string {
  const parts = __dirname.split(path.sep);
  const distIndex = parts.lastIndexOf("dist");
  const root = distIndex !== -1 ? parts.slice(0, distIndex).join(path.sep) : path.resolve(__dirname, "..", "..");
  return path.join(root, "patterns", "personal-data-taxonomy.yaml");
}

export function loadPersonalDataTaxonomy(): PersonalDataTaxonomy {
  if (cached) return cached;
  const file = taxonomyPath();
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Personal-data taxonomy is required but could not be read from '${file}': ${message}`);
  }
  cached = validatePersonalDataTaxonomyDocument(YAML.parse(raw));
  return cached;
}

export function isPersonalDataConcept(id: string): boolean {
  return loadPersonalDataTaxonomy().concepts.has(id);
}

/** The concept, or a thrown error naming the unknown id. */
export function requirePersonalDataConcept(id: string): PersonalDataConcept {
  const concept = loadPersonalDataTaxonomy().concepts.get(id);
  if (!concept) throw new Error(`'${id}' is not a concept in patterns/personal-data-taxonomy.yaml`);
  return concept;
}

/**
 * Ancestry of a concept from its top-level DPV category down to the concept itself, e.g.
 * `["pd:External", "pd:Identifying", "pd:Name", "dpx:FirstName"]`. The DPV root is left out.
 */
export function personalDataAncestry(id: string): string[] {
  return ancestryIn(loadPersonalDataTaxonomy(), id);
}
