import path from "path";

import { findPackageRoot } from "../../src/package-root";

export { findPackageRoot };

/** Benchmark metadata and cache live under tests/benchmark, not dist/. */
export function resolveDefaultBenchmarkRoot(moduleDir: string = __dirname): string {
  return path.join(findPackageRoot(moduleDir), "tests", "benchmark");
}

/**
 * Run-log set of a benchmark root: `benchmark` for the main root, `<name>-dev` for a development set in
 * `heldout/<name>` (`heldout/components` is `components-dev`). The third-party set keeps its historical
 * name `heldout` in its own runner.
 */
export function developmentSetName(benchmarkRoot: string | undefined, moduleDir: string = __dirname): string {
  const defaultRoot = path.resolve(resolveDefaultBenchmarkRoot(moduleDir));
  if (benchmarkRoot === undefined || path.resolve(benchmarkRoot) === defaultRoot) return "benchmark";
  return `${path.basename(path.resolve(benchmarkRoot))}-dev`;
}
