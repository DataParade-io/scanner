import { linesListingRemovedFields } from "../../../src/data-flow/removed-field-lists";
import { readFileSync } from "fs";
import path from "path";

/**
 * A line with many backslashes and a quote that never closes, as in a Jest snapshot or a bundled
 * editor. A backslash that can match two ways makes the time double with each one.
 */
const UNCLOSED_WITH_BACKSLASHES = `const page = "${'\\n'.repeat(500)}`;

const elapsedMs = (run: () => unknown): number => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

describe("string literals with many backslashes", () => {
  // The first call loads the rule packs, which is slow on CI and is not what this measures.
  beforeAll(() => {
    linesListingRemovedFields([""]);
  });

  it("reads an unclosed one in linear time", () => {
    expect(elapsedMs(() => linesListingRemovedFields([UNCLOSED_WITH_BACKSLASHES]))).toBeLessThan(1000);
  });

  it("still drops closed strings, with escaped quotes and backslashes, before it looks for a removed-field list", () => {
    expect([...linesListingRemovedFields([String.raw`log("denylist = [\"email\"] \\");`])]).toEqual([]);
    expect([...linesListingRemovedFields(["DENYLIST = [", '  "email",', "]"])]).toEqual([0, 1, 2]);
  });

  /** The three files that drop strings from a line; each must keep a backslash to one alternative. */
  it.each(["flow-authentication", "flow-controls", "removed-field-lists"])("%s matches a backslash one way only", (name) => {
    const source = readFileSync(path.join(__dirname, `../../../src/data-flow/${name}.ts`), "utf8");
    expect(source).not.toContain(String.raw`(?:\\.|(?!\1).)`);
  });
});
