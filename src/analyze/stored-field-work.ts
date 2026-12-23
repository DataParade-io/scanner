/**
 * A count of the work the stored-field reader does, kept so that a test can prove that the work grows with the
 * size of the input and not with its square. It counts units (characters given to a rule, object members read,
 * service-root lookups) and not time, so the answer is the same on every machine. Adding to a number is cheap.
 */
export type WorkKind =
  /** Characters of text given to a rule of the stored-fields pack, searched for a name, or scanned for a closing bracket. */
  | "ruleChars"
  /** Members of an object literal read to find the keys and strings beside a key. */
  | "objectReads"
  /** Service-root lookups (one for each call, whatever the length of the path). */
  | "rootLookups"
  /** Comparisons of two service roots, to join the files of one store. */
  | "rootComparisons"
  /** Characters of a file indexed to find the lines of a declaration. */
  | "lineIndexChars";

const counts: Record<WorkKind, number> = { ruleChars: 0, objectReads: 0, rootLookups: 0, rootComparisons: 0, lineIndexChars: 0 };

export function countWork(kind: WorkKind, amount: number): void {
  counts[kind] += amount;
}

/** Sets every count to zero. */
export function resetWork(): void {
  for (const kind of Object.keys(counts) as WorkKind[]) counts[kind] = 0;
}

/** A copy of the counts. */
export function readWork(): Record<WorkKind, number> {
  return { ...counts };
}
