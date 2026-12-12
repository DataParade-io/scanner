/** Small statistics for the benchmark reports. */

export interface Interval {
  lower: number;
  upper: number;
}

/** Wilson score interval for a proportion, as fractions 0 to 1. Null when there are no trials. */
export function wilsonInterval(successes: number, trials: number, z = 1.96): Interval | null {
  if (trials <= 0) return null;
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) };
}

/** Mean of the values that exist. Null when none do. Each value counts once, whatever the size of its group. */
export function macroAverage(values: Array<number | null>): number | null {
  const present = values.filter((v): v is number => typeof v === "number");
  return present.length === 0 ? null : present.reduce((a, b) => a + b, 0) / present.length;
}
