import type { FileInfo } from "../core/types/file";
import type { SchemaFile } from "../ingest/schema-files";
import { getRuleEngine } from "../rules";
import { splitWords } from "../pii-signals/signal-token";
import { ruleIdField } from "../rules/provenance";
import type { ColumnEvidence } from "./column-catalog";
import { collectStoredColumnCandidates, type StoredCatalog } from "./column-catalog";
import { matchPiiSignalsInFile } from "../pii-signals/match-pii-signals";
import { piiRuleIdForConcept } from "../pii-signals/pii-signal-rules";
import { ruleNamesField } from "./name-coverage";
import type { LineIndex } from "./line-index";
import { declaredReference } from "./stored-field-details";
import { declarationReader, fieldCandidates, groupFields, sourceRank } from "./stored-fields";

/**
 * Decisions on stored fields from their parsed store (patterns/stored-field-decisions.rules.yaml).
 *
 * A store is written as text: one header line with the store, one line per field with its name, type and declaration
 * text. The rules of the pack match the line of the field they judge and read the other lines of the store, so the
 * fields beside a field, the neighbours and the word of the store are the company of a name, in every language and
 * style that the stored-field list reads. The code holds no word: names, company, vetoes and reasons are the pack's.
 */

export type FieldState = "personal" | "not_personal" | "undecided";

/** One field of a store, as the pack reads it. */
export interface FieldToJudge {
  name: string;
  type?: string;
  /** The declaration of the field, its default and its values; one line. */
  text?: string;
  /** The table or model the declaration points at. */
  references?: string;
}

/** A field that the pack leaves open without a type it can name: free text, open JSON. */
export interface OpenFieldVerdict {
  name: string;
  state: "undecided";
  ruleId: string;
  reason: string;
}

/** The pack's answer for one field and one type. */
export interface FieldVerdict {
  name: string;
  concept: string;
  category: "identifiers" | "profile_data" | "credentials";
  state: FieldState;
  /** False when an undecided field is not worth a question: the table points to a thing or a status. */
  ask?: false;
  /** The rule of the pack that decided. */
  ruleId: string;
  /** Why, in words for a customer. */
  reason: string;
}

const snake = (name: string): string => splitWords(name).join("_");
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 240);

/** The table a declaration points at, without its schema or module, as the header writes a store (`auth.User` is `user`). */
const target = (references: string): string => snake(references.slice(references.lastIndexOf(".") + 1));

/**
 * The text the pack reads for a store: a header line, then a line for each field (tab between name, type and text). A
 * field that points at another table ends with one more column, `-> table`.
 */
export function renderStore(store: string, fields: readonly FieldToJudge[]): string[] {
  const line = (f: FieldToJudge): string =>
    [snake(f.name), f.type ? oneLine(f.type) : "-", oneLine(f.text ?? ""), ...(f.references ? [`-> ${target(f.references)}`] : [])].join("\t");
  return [`# store: ${snake(store)}`, ...fields.map(line)];
}

/**
 * The verdicts of the pack for the fields of one store. For each field and type the rule with the highest priority that
 * matches decides (a veto, a yes, or `undecided` when only the last rule matches). A field no rule matches has none.
 */
export function judgeStore(store: string, fields: readonly FieldToJudge[]): FieldVerdict[] {
  return judgeWithOpen(store, fields).verdicts;
}

/** The verdicts of the pack on a store, and the fields it leaves open without a type. */
export function judgeWithOpen(store: string, fields: readonly FieldToJudge[]): { verdicts: FieldVerdict[]; open: OpenFieldVerdict[] } {
  if (fields.length === 0) return { verdicts: [], open: [] };
  const pack = getRuleEngine().pack("stored-field-decisions", "field_decision");
  const lines = renderStore(store, fields);
  const verdicts: FieldVerdict[] = [];
  const open: OpenFieldVerdict[] = [];
  const seen = new Set<string>();
  for (const match of pack.matchLines({ path: store, lines })) {
    const field = fields[match.evidence.startLine - 2];
    if (!field) continue;
    const concept = "concept" in match.outcome ? match.outcome.concept : "";
    const key = `${match.evidence.startLine}\u0000${concept}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!("concept" in match.outcome)) {
      open.push({ name: field.name, state: "undecided", ruleId: match.ruleId, reason: match.reason });
      continue;
    }
    verdicts.push({
      name: field.name,
      concept: match.outcome.concept,
      category: match.outcome.category,
      state: match.outcome.decision,
      ...(match.outcome.ask === false ? { ask: false as const } : {}),
      ruleId: match.ruleId,
      reason: match.reason,
    });
  }
  return { verdicts, open };
}

/** A verdict with the places of the field it is about. */
export interface StoredFieldVerdict extends FieldVerdict {
  store: string;
  /** Every place that declares the field: the model, the migrations, the DDL. */
  locations: Array<{ file: string; line: number; endLine: number; evidence: ColumnEvidence }>;
  /** The verdict is a match of a signal rule on the declaration of the field, not a decision of the stored-field rules. */
  fromSignal?: true;
}

/** An open field with the places of its declaration. */
export interface StoredOpenField extends OpenFieldVerdict {
  store: string;
  locations: StoredFieldVerdict["locations"];
}

export interface JudgedStoredFields {
  /** The stored-field rules' decisions, store by store. */
  verdicts: StoredFieldVerdict[];
  /** Matches of the signal rules on fields that no source scan reads (SQL files), once per field. */
  signalVerdicts: StoredFieldVerdict[];
  /** Fields that may hold personal data of a type the rules cannot name. */
  openFields: StoredOpenField[];
}

/**
 * The signal rules on the declaration of one field, run alone: the declaration is put in a table of its own, so a
 * word of a neighbour cannot vouch for it. A match counts when it covers the name of the field.
 */
function signalVerdictsOf(store: string, field: FieldToJudge, place: StoredFieldVerdict["locations"][number], declared: readonly string[]): FieldVerdict[] {
  if (declared.length === 0) return [];
  const content = [`CREATE TABLE ${snake(store)} (`, ...declared, ");"].join("\n");
  const verdicts: FieldVerdict[] = [];
  const seen = new Set<string>();
  for (const hit of matchPiiSignalsInFile({ filePath: place.file, content })) {
    if (hit.location === "comment" || hit.evidence.startLine < 2 || seen.has(hit.id)) continue;
    if (!ruleNamesField(hit.id, place.file, field.name, declared)) continue;
    seen.add(hit.id);
    verdicts.push({
      name: field.name,
      concept: hit.id,
      category: hit.category as FieldVerdict["category"],
      state: "personal",
      ruleId: piiRuleIdForConcept(hit.id) ?? hit.id,
      reason: `The name of the field is an occurrence of ${hit.id}.`,
    });
  }
  return verdicts;
}

/** The decisions for every stored field of the repository, store by store. A store split over several sources is judged whole. */
export function judgeStoredFields(
  files: readonly FileInfo[],
  schemaFiles: readonly SchemaFile[],
  catalog?: StoredCatalog,
  hitLines: ReadonlyMap<string, LineIndex<unknown>> = new Map(),
): JudgedStoredFields {
  const all = (catalog ?? collectStoredColumnCandidates(files, schemaFiles)).candidates;
  const used = fieldCandidates(all);
  const { linesOf, blockOf } = declarationReader(files, schemaFiles, used);
  const groups = groupFields(used);
  const stores = new Map<string, { text: string; rank: number; groups: typeof groups }>();
  for (const group of groups) {
    for (const entry of group.entries) {
      const rank = sourceRank(entry.evidence);
      const known = stores.get(group.identity);
      if (!known) stores.set(group.identity, { text: entry.table ?? entry.model ?? "?", rank, groups: [group] });
      else {
        if (rank < known.rank) {
          known.rank = rank;
          known.text = entry.table ?? entry.model ?? "?";
        }
        if (!known.groups.includes(group)) known.groups.push(group);
      }
    }
  }
  const verdicts: StoredFieldVerdict[] = [];
  const signalVerdicts: StoredFieldVerdict[] = [];
  const openFields: StoredOpenField[] = [];
  for (const store of stores.values()) {
    const judged = store.groups.map((group) => {
      const entries = [...group.entries].sort((a, b) => sourceRank(a.evidence) - sourceRank(b.evidence) || a.file.localeCompare(b.file) || a.line - b.line);
      const main = entries[0];
      const type = entries.find((e) => e.type !== undefined)?.type;
      const block = blockOf(main.file, main.line, main);
      const locations = entries.map((e) => {
        const entryLines = linesOf(e.file);
        const end = entryLines ? (blockOf(e.file, e.line, e)?.end ?? e.line) : e.line;
        return { file: e.file, line: e.line, endLine: Math.max(end, e.line), evidence: e.evidence };
      });
      const readBySource = locations.some((place) => (hitLines.get(place.file)?.overlapping(place.line, place.endLine).length ?? 0) > 0);
      const references = entries.find((e) => e.references !== undefined)?.references ?? declaredReference(block?.text ?? "");
      return { field: { name: main.column, type, text: block?.text, references } as FieldToJudge, locations, readBySource, mainFile: main.file };
    });
    const byName = new Map<string, (typeof judged)[number]>();
    for (const j of judged) if (!byName.has(j.field.name)) byName.set(j.field.name, j);
    const fields = [...byName.values()];
    const judgement = judgeWithOpen(store.text, fields.map((f) => f.field));
    for (const field of judgement.open) {
      const home = byName.get(field.name);
      if (home) openFields.push({ ...field, store: store.text, locations: home.locations });
    }
    for (const verdict of judgement.verdicts) {
      const home = byName.get(verdict.name);
      if (home) verdicts.push({ ...verdict, store: store.text, locations: home.locations });
    }
    // A field that no signal rule read (a SQL file, or a class of a file the rules skip because the DbSet is elsewhere) is judged here.
    for (const home of fields) {
      if (home.readBySource) continue;
      const place = home.locations[0];
      const fileLines = linesOf(place.file);
      if (!fileLines) continue;
      const declared = fileLines.slice(place.line - 1, place.endLine);
      for (const verdict of signalVerdictsOf(store.text, home.field, place, declared)) {
        signalVerdicts.push({ ...verdict, store: store.text, locations: home.locations, fromSignal: true });
      }
    }
  }
  return { verdicts, signalVerdicts, openFields };
}

/** Provenance fields (rule ids) of verdicts, for a result that carries them. */
export const verdictRuleIds = (verdicts: readonly FieldVerdict[]): ReturnType<typeof ruleIdField> => ruleIdField(verdicts.map((v) => v.ruleId));
