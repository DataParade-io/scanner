/** Items with a line range, found by the lines they overlap without reading every item of the file. */
export interface LineRange {
  startLine: number;
  endLine: number;
}

export class LineIndex<T> {
  /** Entries examined by every query so far, for a test that counts the work. */
  static examined = 0;

  private readonly sorted: Array<{ item: T; start: number; end: number; order: number }>;
  private readonly longest: number;

  constructor(items: readonly T[], range: (item: T) => LineRange) {
    this.sorted = items
      .map((item, order) => ({ item, start: range(item).startLine, end: range(item).endLine, order }))
      .sort((a, b) => a.start - b.start || a.order - b.order);
    this.longest = this.sorted.reduce((most, entry) => Math.max(most, entry.end - entry.start), 0);
  }

  /** The items that overlap the lines from..to, in the order they were given. */
  overlapping(from: number, to: number): T[] {
    const earliest = from - this.longest;
    let low = 0;
    let high = this.sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.sorted[mid].start < earliest) low = mid + 1;
      else high = mid;
    }
    const found: Array<(typeof this.sorted)[number]> = [];
    for (let i = low; i < this.sorted.length && this.sorted[i].start <= to; i++) {
      LineIndex.examined += 1;
      if (this.sorted[i].end >= from) found.push(this.sorted[i]);
    }
    return found.sort((a, b) => a.order - b.order).map((entry) => entry.item);
  }
}
