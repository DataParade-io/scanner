/**
 * The accepted census: the agreed fields of two passes plus the adjudicator's decisions, with provenance.
 *
 * Input: the two passes (parsed censuses), their comparison, the adjudication key (which pass wrote label A of each
 * disputed field) and the decisions file. Output: one census per file, `accepted`, with
 * - `review_method: two_pass_agreement` and both model names in `reviewed_by` for a field the passes agree on;
 * - `review_method: two_pass_adjudication` and the adjudicator's model in `reviewed_by` for a field with a decision;
 * - `adjudicated_in_run`, `reviewed_at`, and `adjudication_note` when the decision has a note.
 * A field the adjudicator leaves open stays `proposed`, with the question in `rationale` and `outcome: open` in the
 * provenance; `--accepted-only` leaves it out of the score.
 *
 * Decisions file (`stored-field-decisions/1`):
 *
 *   run: <name of the pass-pair run>
 *   adjudicated_by: <model>
 *   date: "2026-12-22"
 *   decisions:
 *     - { file, entity (optional), name, choose, label, non_field, question, note }
 *
 * `choose` is one of
 *   A, B        take the label that the adjudication list showed as A (or B). On a field that one pass lacks, the
 *               side that has the field keeps it, and the side that lacks it drops it;
 *   custom      take pass 1's label (or the other pass's when pass 1 lacks the field) and change the values in `label`;
 *   not_a_field drop the field; `non_field` says which lines go to a non_field range instead;
 *   add         a stored field neither pass listed; `label` gives all its values;
 *   open        leave the field proposed with `question`.
 * With no `choose`, the decision changes an agreed field: `label` holds the values to change (the adjudicator
 * picks `settled_by` or `shape` where the passes differed, or an audit corrected the field).
 * Every disputed field and every field only one pass lists needs a decision. A decision that matches no field is a
 * problem. Nothing here looks at scanner output.
 */
import {
  type FieldLabel,
  type NonFieldRange,
  type StoredFieldCensus,
  checkCensusAgainstText,
  fieldLineRanges,
  validateCensusStructure,
} from "./stored-field-census";
import type {
  AdjudicationKey,
  PassComparison,
  FieldPair,
  OnePassField,
} from "./stored-field-compare";

export const DECISIONS_VERSION = "stored-field-decisions/1";

export const CHOICES = [
  "A",
  "B",
  "custom",
  "not_a_field",
  "add",
  "open",
] as const;
export type Choice = (typeof CHOICES)[number];

export interface Decision {
  file: string;
  entity?: string;
  /** The field name. Not needed for a decision that leaves out a whole file. */
  name: string;
  /** Leave the whole file out of the accepted censuses, for this reason (a table that another file owns). */
  omit_file?: string;
  choose?: Choice;
  label?: Partial<FieldLabel>;
  non_field?: NonFieldRange;
  question?: string;
  note?: string;
}

export interface DecisionFile {
  version: typeof DECISIONS_VERSION;
  run: string;
  adjudicated_by: string;
  date: string;
  decisions: Decision[];
}

export function parseDecisions(raw: unknown): DecisionFile {
  const doc = raw as Partial<DecisionFile> | null;
  if (!doc || typeof doc !== "object")
    throw new Error("decisions: expected a mapping");
  if (doc.version !== DECISIONS_VERSION)
    throw new Error(`decisions: version must be ${DECISIONS_VERSION}`);
  for (const key of ["run", "adjudicated_by", "date"] as const)
    if (typeof doc[key] !== "string" || doc[key] === "")
      throw new Error(`decisions: ${key} must be a non-empty string`);
  if (!Array.isArray(doc.decisions))
    throw new Error("decisions: decisions must be a list");
  doc.decisions.forEach((d, i) => {
    if (typeof d?.file !== "string")
      throw new Error(`decisions[${i}]: file is required`);
    if (d.omit_file !== undefined) {
      if (typeof d.omit_file !== "string" || d.omit_file === "")
        throw new Error(`decisions[${i}]: omit_file needs a reason`);
      return;
    }
    if (typeof d.name !== "string")
      throw new Error(`decisions[${i}]: file and name are required`);
    if (
      d.choose !== undefined &&
      !(CHOICES as readonly string[]).includes(d.choose)
    )
      throw new Error(
        `decisions[${i}]: choose must be one of ${CHOICES.join(", ")}`,
      );
    if (d.choose === "open" && !d.question)
      throw new Error(`decisions[${i}]: an open decision needs a question`);
    if (d.choose === "add" && !d.label)
      throw new Error(`decisions[${i}]: an add decision needs a label`);
  });
  return doc as DecisionFile;
}

export interface AcceptSummary {
  files: number;
  agreed: number;
  adjudicated: number;
  open: number;
  added: number;
  dropped: number;
  /** Files left out by a decision, with the reason. */
  omitted: Array<{ file: string; reason: string }>;
}

export interface AcceptResult {
  censuses: StoredFieldCensus[];
  problems: string[];
  summary: AcceptSummary;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const lower = (s: string): string => s.toLowerCase();

function subtractLines(
  ranges: NonFieldRange[],
  from: number,
  to: number,
): NonFieldRange[] {
  const out: NonFieldRange[] = [];
  for (const r of ranges) {
    if (r.to < from || r.from > to) {
      out.push(r);
      continue;
    }
    if (r.from < from) out.push({ ...r, to: from - 1 });
    if (r.to > to) out.push({ ...r, from: to + 1 });
  }
  return out;
}

export function acceptPasses(
  passA: StoredFieldCensus[],
  passB: StoredFieldCensus[],
  comparison: PassComparison,
  key: AdjudicationKey,
  decisionFile: DecisionFile,
  options: {
    sourceText?: (file: string) => string | undefined;
    /** Write every census as partial, for this reason (the schema is known only in part). */
    partialReason?: string;
  } = {},
): AcceptResult {
  const problems: string[] = [];
  const summary: AcceptSummary = {
    files: 0,
    agreed: 0,
    adjudicated: 0,
    open: 0,
    added: 0,
    dropped: 0,
    omitted: [],
  };
  const accepted: StoredFieldCensus[] = [];
  const used = new Set<Decision>();
  const mapA = new Map(passA.map((c) => [c.file_path, c]));
  const mapB = new Map(passB.map((c) => [c.file_path, c]));
  const passOf = (file: string, entity: string, names: string[]) => {
    const wanted = names.map(lower);
    return key.disputes.find(
      (d) =>
        d.file === file &&
        lower(d.entity) === lower(entity) &&
        d.names.some((n) => wanted.includes(lower(n))),
    );
  };
  const find = (file: string, entity: string, names: string[]) => {
    const wanted = names.map(lower);
    return decisionFile.decisions.filter(
      (d) =>
        d.omit_file === undefined &&
        d.file === file &&
        (d.entity === undefined || lower(d.entity) === lower(entity)) &&
        wanted.includes(lower(d.name)),
    );
  };
  const provenance = (
    method: string,
    reviewedBy: string,
    extra: Record<string, string | number> = {},
  ): Record<string, string | number> => ({
    review_method: method,
    reviewed_by: reviewedBy,
    adjudicated_in_run: decisionFile.run,
    reviewed_at: decisionFile.date,
    ...extra,
  });
  const adjudicated = (
    label: FieldLabel,
    decision: Decision | undefined,
    extra: Record<string, string | number> = {},
  ): FieldLabel => {
    const out = clone(label);
    out.review_state = "accepted";
    out.provenance = provenance(
      "two_pass_adjudication",
      decisionFile.adjudicated_by,
      {
        ...(decision?.note ? { adjudication_note: decision.note } : {}),
        ...extra,
      },
    );
    return out;
  };
  const withValues = (label: FieldLabel, values?: Partial<FieldLabel>) => {
    const out = clone(label);
    if (!values) return out;
    for (const [k, v] of Object.entries(values))
      if (v === null) delete (out as unknown as Record<string, unknown>)[k];
      else (out as unknown as Record<string, unknown>)[k] = v;
    // A change of type: the other of `type` and `types` goes.
    if (values.type !== undefined && values.types === undefined)
      delete out.types;
    if (values.types !== undefined && values.type === undefined)
      delete out.type;
    return out;
  };
  const bothNames = (a: FieldLabel, b?: FieldLabel): string =>
    b ? `${a.proposed_by}, ${b.proposed_by}` : a.proposed_by;

  const omitted = new Map<string, string>();
  for (const d of decisionFile.decisions)
    if (d.omit_file !== undefined) {
      omitted.set(d.file, d.omit_file);
      used.add(d);
    }
  for (const file of comparison.files) {
    if (omitted.has(file)) {
      summary.omitted.push({ file, reason: omitted.get(file)! });
      // The decisions about its fields are not needed; they are not a problem.
      for (const d of decisionFile.decisions) if (d.file === file) used.add(d);
      continue;
    }
    const ca = mapA.get(file)!;
    const cb = mapB.get(file)!;
    summary.files += 1;
    const entities = clone(ca.entities);
    let nonField = clone(ca.non_field);
    const fields: FieldLabel[] = [];
    const keep = (field: FieldLabel, from: StoredFieldCensus) => {
      for (const r of fieldLineRanges(field))
        nonField = subtractLines(nonField, r.from, r.to);
      if (!entities.some((e) => lower(e.name) === lower(field.entity))) {
        const e = from.entities.find(
          (x) => lower(x.name) === lower(field.entity),
        );
        if (e) entities.push(clone(e));
      }
      fields.push(field);
    };
    const drop = (decision: Decision | undefined) => {
      summary.dropped += 1;
      const range = decision?.non_field;
      if (!range) return;
      nonField = subtractLines(nonField, range.from, range.to);
      nonField.push(clone(range));
    };
    for (const pair of comparison.agreed.filter((p) => p.file === file)) {
      const override = find(file, pair.entity, pair.names).filter(
        (d) => d.choose === undefined,
      );
      override.forEach((d) => used.add(d));
      const stray = find(file, pair.entity, pair.names).filter(
        (d) => d.choose !== undefined && !used.has(d),
      );
      for (const d of stray)
        problems.push(
          `${file}: '${d.name}': the passes agree on this field, so a decision has no 'choose'`,
        );
      const base = withValues(pair.a, undefined);
      if (override.length > 0) {
        const merged = override.reduce(
          (label, d) => withValues(label, d.label),
          base,
        );
        keep(adjudicated(merged, override[override.length - 1]), ca);
        summary.adjudicated += 1;
      } else {
        const out = clone(base);
        out.review_state = "accepted";
        out.provenance = provenance(
          "two_pass_agreement",
          bothNames(pair.a, pair.b),
        );
        keep(out, ca);
        summary.agreed += 1;
      }
    }

    const labelOf = (side: "a" | "b", pair: FieldPair | OnePassField) =>
      "a" in pair
        ? side === "a"
          ? pair.a
          : pair.b
        : pair.pass === side
          ? pair.field
          : undefined;

    const decide = (
      names: string[],
      entity: string,
      pair: FieldPair | OnePassField,
    ) => {
      const decisions = find(file, entity, names);
      decisions.forEach((d) => used.add(d));
      const decision = decisions[0];
      const label = names[0] ?? "?";
      if (!decision || decision.choose === undefined) {
        problems.push(
          `${file}: no decision for '${entity}.${label}' (${"a" in pair ? `differs on ${pair.disputed_on.join(", ")}` : "listed by one pass only"})`,
        );
        return;
      }
      const meta = passOf(file, entity, names);
      const pickSide = (c: "A" | "B"): "a" | "b" =>
        meta ? (c === "A" ? meta.A : meta.A === "a" ? "b" : "a") : "a";
      const baseLabel = labelOf("a", pair) ?? labelOf("b", pair)!;
      const source = (side: "a" | "b") => (side === "a" ? ca : cb);
      switch (decision.choose) {
        case "A":
        case "B": {
          const side = pickSide(decision.choose);
          const chosen = labelOf(side, pair);
          if (!chosen) {
            drop(decision);
            return;
          }
          keep(adjudicated(chosen, decision), source(side));
          summary.adjudicated += 1;
          return;
        }
        case "custom": {
          const side = labelOf("a", pair) ? "a" : "b";
          keep(
            adjudicated(withValues(baseLabel, decision.label), decision),
            source(side),
          );
          summary.adjudicated += 1;
          return;
        }
        case "not_a_field":
          drop(decision);
          return;
        case "open": {
          const out = clone(baseLabel);
          out.review_state = "proposed";
          out.rationale = `Open question: ${decision.question}`;
          out.provenance = provenance(
            "two_pass_adjudication",
            decisionFile.adjudicated_by,
            { outcome: "open" },
          );
          keep(out, labelOf("a", pair) ? ca : cb);
          summary.open += 1;
          return;
        }
        case "add":
          problems.push(
            `${file}: '${entity}.${label}': 'add' is for a field neither pass lists`,
          );
      }
    };
    for (const pair of comparison.disputed.filter((p) => p.file === file))
      decide(pair.names, pair.entity, pair);
    for (const one of comparison.onePassOnly.filter((p) => p.file === file))
      decide(one.names, one.entity, one);

    for (const d of decisionFile.decisions.filter(
      (x) => x.file === file && x.choose === "add",
    )) {
      used.add(d);
      const values = d.label as FieldLabel;
      const label: FieldLabel = {
        ...({
          id: `${values.entity}.${d.name}`,
          name: d.name,
          review_state: "accepted",
          proposed_by: decisionFile.adjudicated_by,
          proposed_at: decisionFile.date,
        } as Partial<FieldLabel>),
        ...values,
      } as FieldLabel;
      keep(adjudicated(label, d, { outcome: "added" }), ca);
      summary.added += 1;
    }

    const bothComplete =
      !options.partialReason &&
      ca.completeness === "complete" &&
      cb.completeness === "complete";
    const census: StoredFieldCensus = {
      version: ca.version,
      file_path: file,
      completeness: bothComplete ? "complete" : "partial",
      entities: entities.sort((x, y) => x.from - y.from),
      non_field: nonField.sort((x, y) => x.from - y.from),
      fields: fields.sort(
        (x, y) => x.line - y.line || x.id.localeCompare(y.id),
      ),
    };
    if (!bothComplete)
      census.partial_reason =
        options.partialReason ??
        ca.partial_reason ??
        cb.partial_reason ??
        "partial";
    problems.push(...validateCensusStructure(census));
    const text = options.sourceText?.(file);
    if (text !== undefined)
      problems.push(...checkCensusAgainstText(census, text));
    accepted.push(census);
  }
  for (const f of comparison.filesInOnePassOnly.filter(
    (x) => !omitted.has(x.file),
  ))
    problems.push(`${f.file}: has a census in one pass only; not accepted`);
  for (const d of decisionFile.decisions)
    if (!used.has(d))
      problems.push(
        `${d.file}: decision for '${d.name}' matches no field of the comparison`,
      );
  return { censuses: accepted, problems, summary };
}
