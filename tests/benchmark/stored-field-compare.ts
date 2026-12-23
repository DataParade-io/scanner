/**
 * Comparison of two census passes over the same source file(s). Pure: takes two lists of parsed censuses.
 *
 * Pairing. A field of pass A pairs with the field of pass B in the same file and the same entity that has the same
 * name; a name under `also` pairs with the field that holds it. A field with no partner is "one pass only", and the
 * result says whether the other pass put its line in a `non_field` range (and the reason).
 *
 * Per pair, agreement on: state; types (the same set, or, when both fields are personal, a related type for each
 * type: ancestor or descendant in the taxonomy); exact types; `mixed`; `settled_by`; `name_says_type`; `shape`.
 * Each rate has its own denominator, named in the result: types, `mixed` and `name_says_type` are compared on pairs
 * where both passes say personal, `settled_by` on pairs where both say personal or possible.
 *
 * A pair is "agreed" when state, types, `mixed` and `name_says_type` agree. A difference in `settled_by` or `shape`
 * alone does not make a dispute; the adjudicator picks those values. Everything else is a dispute.
 *
 * The adjudication list says which field is in dispute and gives two labels per field, A and B, with their reasons.
 * Which pass wrote A is random per field (seeded) and is NOT in the list; it is in the key, which the adjudicator
 * must not get. The list holds no model name, date, id or provenance. It also holds a seeded sample of agreed
 * fields to audit. The scanner is never consulted.
 */
import { typesRelated } from "./stored-field-score";
import {
  type FieldLabel,
  type StoredFieldCensus,
  expectedTypes,
  fieldLineRanges,
} from "./stored-field-census";

export const PASS_COMPARISON_VERSION = "stored-field-pass-comparison/1";

export const COMPARED_ATTRIBUTES = [
  "presence",
  "state",
  "types",
  "types_exact",
  "mixed",
  "settled_by",
  "name_says_type",
  "shape",
] as const;
export type ComparedAttribute = (typeof COMPARED_ATTRIBUTES)[number];

export interface Agreement {
  /** Pairs on which this attribute is compared. */
  compared: number;
  agreed: number;
  rate: number | null;
}

export interface FieldPair {
  file: string;
  entity: string;
  /** Every name of the field in either pass (name and `also`), sorted. */
  names: string[];
  a: FieldLabel;
  b: FieldLabel;
  /** Attributes on which the passes differ, among those that make a dispute (state, types, mixed, name_says_type). */
  disputed_on: ComparedAttribute[];
  /** Attributes that differ and do not make a dispute (settled_by, shape, exact types). */
  differs_on: ComparedAttribute[];
  /** The pair was made through an `also` name in one of the passes. */
  via_also: boolean;
}

export interface OnePassField {
  file: string;
  entity: string;
  names: string[];
  field: FieldLabel;
  /** Which pass has the field. The other pass does not list it. */
  pass: "a" | "b";
  /** The other pass put the line of the field in this `non_field` range, with this reason. */
  other_pass_non_field?: string;
}

export interface PassComparison {
  version: typeof PASS_COMPARISON_VERSION;
  files: string[];
  /** Files in only one pass. */
  filesInOnePassOnly: Array<{ file: string; pass: "a" | "b" }>;
  fields: { paired: number; onePassOnly: number; union: number };
  agreement: Record<ComparedAttribute, Agreement>;
  /** Pairs on which state, types, `mixed` and `name_says_type` agree. */
  agreed: FieldPair[];
  disputed: FieldPair[];
  onePassOnly: OnePassField[];
  /** Counts of the disputed fields by the attribute they differ on. */
  disputeCauses: Partial<Record<ComparedAttribute, number>>;
}

const norm = (name: string): string => name.toLowerCase();

function namesOf(field: FieldLabel): string[] {
  return [field.name, ...(field.also ?? []).map((a) => a.name)];
}

function sameSet(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

function typesAgree(a: FieldLabel, b: FieldLabel): boolean {
  const ta = expectedTypes(a);
  const tb = expectedTypes(b);
  if (sameSet(ta, tb)) return true;
  if (a.state !== "personal" || b.state !== "personal") return false;
  return (
    ta.every((x) => tb.some((y) => typesRelated(x, y))) &&
    tb.every((y) => ta.some((x) => typesRelated(x, y)))
  );
}

function pairFields(
  a: FieldLabel[],
  b: FieldLabel[],
): {
  pairs: Array<{ a: FieldLabel; b: FieldLabel; viaAlso: boolean }>;
  onlyA: FieldLabel[];
  onlyB: FieldLabel[];
} {
  const key = (f: FieldLabel) => norm(f.entity);
  const usedB = new Set<FieldLabel>();
  const pairs: Array<{ a: FieldLabel; b: FieldLabel; viaAlso: boolean }> = [];
  const onlyA: FieldLabel[] = [];
  // First by the field's own name, then through `also` names.
  const pairBy = (viaAlso: boolean, pending: FieldLabel[]): FieldLabel[] => {
    const left: FieldLabel[] = [];
    for (const fa of pending) {
      const wanted = viaAlso ? namesOf(fa) : [fa.name];
      const partner = b.find(
        (fb) =>
          !usedB.has(fb) &&
          key(fb) === key(fa) &&
          (viaAlso ? namesOf(fb) : [fb.name]).some((n) =>
            wanted.some((w) => norm(w) === norm(n)),
          ),
      );
      if (partner) {
        usedB.add(partner);
        pairs.push({ a: fa, b: partner, viaAlso });
      } else left.push(fa);
    }
    return left;
  };
  const afterName = pairBy(false, a);
  onlyA.push(...pairBy(true, afterName));
  return { pairs, onlyA, onlyB: b.filter((f) => !usedB.has(f)) };
}

function rateOf(compared: number, agreed: number): Agreement {
  return {
    compared,
    agreed,
    rate: compared === 0 ? null : agreed / compared,
  };
}

function nonFieldReason(
  census: StoredFieldCensus | undefined,
  field: FieldLabel,
): string | undefined {
  if (!census) return undefined;
  for (const range of fieldLineRanges(field)) {
    const hit = census.non_field.find(
      (r) => r.from <= range.to && r.to >= range.from,
    );
    if (hit) return `${hit.reason} (lines ${hit.from}-${hit.to})`;
  }
  return undefined;
}

export function comparePasses(
  passA: StoredFieldCensus[],
  passB: StoredFieldCensus[],
): PassComparison {
  const byFile = (list: StoredFieldCensus[]) =>
    new Map(list.map((c) => [c.file_path, c]));
  const mapA = byFile(passA);
  const mapB = byFile(passB);
  const files = [...mapA.keys()].filter((f) => mapB.has(f)).sort();
  const filesInOnePassOnly = [
    ...[...mapA.keys()]
      .filter((f) => !mapB.has(f))
      .map((file) => ({ file, pass: "a" as const })),
    ...[...mapB.keys()]
      .filter((f) => !mapA.has(f))
      .map((file) => ({ file, pass: "b" as const })),
  ].sort((x, y) => x.file.localeCompare(y.file));

  const agreed: FieldPair[] = [];
  const disputed: FieldPair[] = [];
  const onePassOnly: OnePassField[] = [];
  const tally = Object.fromEntries(
    COMPARED_ATTRIBUTES.map((k) => [k, { compared: 0, agreed: 0 }]),
  ) as Record<ComparedAttribute, { compared: number; agreed: number }>;
  const count = (k: ComparedAttribute, ok: boolean) => {
    tally[k].compared += 1;
    if (ok) tally[k].agreed += 1;
  };
  const rejected = (f: FieldLabel) => f.review_state !== "rejected";

  for (const file of files) {
    const ca = mapA.get(file)!;
    const cb = mapB.get(file)!;
    const { pairs, onlyA, onlyB } = pairFields(
      ca.fields.filter(rejected),
      cb.fields.filter(rejected),
    );
    for (const { a, b, viaAlso } of pairs) {
      const bothPersonal = a.state === "personal" && b.state === "personal";
      const bothSettable =
        a.state !== "not_personal" && b.state !== "not_personal";
      const disputedOn: ComparedAttribute[] = [];
      const differsOn: ComparedAttribute[] = [];
      count("presence", true);
      const stateOk = a.state === b.state;
      count("state", stateOk);
      if (!stateOk) disputedOn.push("state");
      if (bothPersonal) {
        const t = typesAgree(a, b);
        count("types", t);
        if (!t) disputedOn.push("types");
        const te = sameSet(expectedTypes(a), expectedTypes(b));
        count("types_exact", te);
        if (t && !te) differsOn.push("types_exact");
        const m = (a.mixed === true) === (b.mixed === true);
        count("mixed", m);
        if (!m) disputedOn.push("mixed");
        const n = a.name_says_type === b.name_says_type;
        count("name_says_type", n);
        if (!n) disputedOn.push("name_says_type");
      }
      if (bothSettable) {
        const s = a.settled_by === b.settled_by;
        count("settled_by", s);
        if (!s) differsOn.push("settled_by");
      }
      const shape = (a.shape ?? "plain") === (b.shape ?? "plain");
      count("shape", shape);
      if (!shape) differsOn.push("shape");
      const pair: FieldPair = {
        file,
        entity: a.entity,
        names: [...new Set([...namesOf(a), ...namesOf(b)])].sort(),
        a,
        b,
        disputed_on: disputedOn,
        differs_on: differsOn,
        via_also: viaAlso,
      };
      (disputedOn.length === 0 ? agreed : disputed).push(pair);
    }
    for (const field of onlyA) {
      count("presence", false);
      const reason = nonFieldReason(cb, field);
      onePassOnly.push({
        file,
        entity: field.entity,
        names: namesOf(field),
        field,
        pass: "a",
        ...(reason ? { other_pass_non_field: reason } : {}),
      });
    }
    for (const field of onlyB) {
      count("presence", false);
      const reason = nonFieldReason(ca, field);
      onePassOnly.push({
        file,
        entity: field.entity,
        names: namesOf(field),
        field,
        pass: "b",
        ...(reason ? { other_pass_non_field: reason } : {}),
      });
    }
  }
  const disputeCauses: Partial<Record<ComparedAttribute, number>> = {};
  for (const pair of disputed)
    for (const k of pair.disputed_on)
      disputeCauses[k] = (disputeCauses[k] ?? 0) + 1;
  const agreement = Object.fromEntries(
    COMPARED_ATTRIBUTES.map((k) => [
      k,
      rateOf(tally[k].compared, tally[k].agreed),
    ]),
  ) as Record<ComparedAttribute, Agreement>;
  return {
    version: PASS_COMPARISON_VERSION,
    files,
    filesInOnePassOnly,
    fields: {
      paired: agreed.length + disputed.length,
      onePassOnly: onePassOnly.length,
      union: agreed.length + disputed.length + onePassOnly.length,
    },
    agreement,
    agreed,
    disputed,
    onePassOnly,
    disputeCauses,
  };
}

// ---- adjudication list ----

/** Seeded generator (mulberry32 over a string seed), so a sample and an order can be repeated. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** A label as the adjudicator sees it: what the code shows, no model, date, id or review state. */
export type BlindLabel = Record<string, unknown>;

const BLIND_KEYS: Array<keyof FieldLabel> = [
  "name",
  "line",
  "start_line",
  "end_line",
  "also",
  "state",
  "type",
  "types",
  "possible_types",
  "settled_by",
  "name_says_type",
  "shape",
  "mixed",
  "person_attribute",
  "in_comment",
  "rationale",
];

export function blindLabel(field: FieldLabel): BlindLabel {
  const out: BlindLabel = {};
  for (const key of BLIND_KEYS)
    if (field[key] !== undefined) out[key] = field[key];
  return out;
}

export interface AdjudicationItem {
  /** Order number in this list; the same number is in the key. */
  n: number;
  file: string;
  entity: string;
  names: string[];
  /** Two labels in random order. A label is `{ not_a_field: "<reason>" }` when the other pass put the lines in a non_field range, or `{ absent: true }` when the other pass has no entry for them. */
  labels: { A: BlindLabel; B: BlindLabel };
}

export interface AuditItem {
  n: number;
  file: string;
  entity: string;
  names: string[];
  label: BlindLabel;
}

export interface AdjudicationKey {
  version: typeof PASS_COMPARISON_VERSION;
  seed: string;
  /** For each item of `disputes`, which pass wrote label A. */
  disputes: Array<{
    n: number;
    A: "a" | "b";
    disputed_on: ComparedAttribute[];
    file: string;
    entity: string;
    names: string[];
  }>;
  /** Fields on which the passes agree, to be accepted with `two_pass_agreement`. Not for the adjudicator. */
  agreed: Array<{ file: string; entity: string; names: string[] }>;
}

export interface AdjudicationList {
  version: typeof PASS_COMPARISON_VERSION;
  disputes: AdjudicationItem[];
  audit: AuditItem[];
}

export function buildAdjudication(
  comparison: PassComparison,
  options: { seed?: string; auditSize?: number } = {},
): { list: AdjudicationList; key: AdjudicationKey } {
  const seed = options.seed ?? "adjudication";
  const random = seededRandom(seed);
  const auditSize = options.auditSize ?? 25;
  type Dispute = {
    file: string;
    entity: string;
    names: string[];
    label: { a: BlindLabel; b: BlindLabel };
    disputed_on: ComparedAttribute[];
  };
  const disputes: Dispute[] = [
    ...comparison.disputed.map((p) => ({
      file: p.file,
      entity: p.entity,
      names: p.names,
      label: { a: blindLabel(p.a), b: blindLabel(p.b) },
      disputed_on: p.disputed_on,
    })),
    ...comparison.onePassOnly.map((o) => {
      const other: BlindLabel = o.other_pass_non_field
        ? { not_a_field: o.other_pass_non_field }
        : { absent: true };
      const mine = blindLabel(o.field);
      return {
        file: o.file,
        entity: o.entity,
        names: [...o.names].sort(),
        label: o.pass === "a" ? { a: mine, b: other } : { a: other, b: mine },
        disputed_on: ["presence"] as ComparedAttribute[],
      };
    }),
  ];
  const order = shuffle(disputes, random);
  const items: AdjudicationItem[] = [];
  const keyed: AdjudicationKey["disputes"] = [];
  order.forEach((d, i) => {
    const swap = random() < 0.5;
    const A = swap ? d.label.b : d.label.a;
    const B = swap ? d.label.a : d.label.b;
    items.push({
      n: i + 1,
      file: d.file,
      entity: d.entity,
      names: d.names,
      labels: { A, B },
    });
    keyed.push({
      n: i + 1,
      A: swap ? "b" : "a",
      disputed_on: d.disputed_on,
      file: d.file,
      entity: d.entity,
      names: d.names,
    });
  });
  const sample = shuffle(comparison.agreed, random).slice(0, auditSize);
  const audit: AuditItem[] = sample.map((p, i) => ({
    n: i + 1,
    file: p.file,
    entity: p.entity,
    names: p.names,
    label: blindLabel(random() < 0.5 ? p.a : p.b),
  }));
  return {
    list: { version: PASS_COMPARISON_VERSION, disputes: items, audit },
    key: {
      version: PASS_COMPARISON_VERSION,
      seed,
      disputes: keyed,
      agreed: comparison.agreed.map((p) => ({
        file: p.file,
        entity: p.entity,
        names: p.names,
      })),
    },
  };
}

// ---- report ----

const pct = (r: number | null): string =>
  r === null ? "n/a" : `${(r * 100).toFixed(1)}%`;

const ATTRIBUTE_TITLES: Record<ComparedAttribute, string> = {
  presence: "field listed by both passes",
  state: "state",
  types: "types (a related type counts when both are personal)",
  types_exact: "types, exactly the same set",
  mixed: "mixed (both personal)",
  settled_by: "settled_by (both personal or possible)",
  name_says_type: "name_says_type (both personal)",
  shape: "shape",
};

export function renderPassComparisonMarkdown(c: PassComparison): string {
  const out: string[] = [];
  out.push("# Census pass comparison", "");
  out.push(
    `Version \`${c.version}\`. Files in both passes: ${c.files.length}. Fields: ${c.fields.union} (${c.fields.paired} paired, ${c.fields.onePassOnly} in one pass only).`,
    "",
  );
  if (c.filesInOnePassOnly.length > 0) {
    out.push("Files with a census in one pass only, not compared:");
    for (const f of c.filesInOnePassOnly)
      out.push(`- ${f.file} (pass ${f.pass})`);
    out.push("");
  }
  out.push("## Agreement", "");
  out.push(
    "| Attribute | Compared | Agreed | Rate |",
    "| --- | ---: | ---: | ---: |",
  );
  for (const k of COMPARED_ATTRIBUTES) {
    const a = c.agreement[k];
    out.push(
      `| ${ATTRIBUTE_TITLES[k]} | ${a.compared} | ${a.agreed} | ${pct(a.rate)} |`,
    );
  }
  out.push("");
  out.push(
    `Agreed fields (state, types, mixed and name_says_type agree): ${c.agreed.length}. Disputed: ${c.disputed.length}. In one pass only: ${c.onePassOnly.length}.`,
    "",
  );
  const causes = Object.entries(c.disputeCauses);
  if (causes.length > 0)
    out.push(
      `Disputes by attribute (a field can differ on several): ${causes.map(([k, n]) => `${k} ${n}`).join(", ")}.`,
      "",
    );
  out.push("## Fields to adjudicate", "");
  if (c.disputed.length + c.onePassOnly.length === 0) out.push("None.");
  for (const p of c.disputed)
    out.push(
      `- ${p.file} ${p.entity}.${p.names.join("/")}: differs on ${p.disputed_on.join(", ")}`,
    );
  for (const o of c.onePassOnly)
    out.push(
      `- ${o.file} ${o.entity}.${o.names.join("/")}: listed in one pass only${o.other_pass_non_field ? `; the other pass has the lines in non_field: ${o.other_pass_non_field}` : ""}`,
    );
  out.push("");
  return out.join("\n");
}
