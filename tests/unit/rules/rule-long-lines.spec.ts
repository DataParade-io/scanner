import { getRuleEngine } from "../../../src/rules";

/**
 * No regex of any rule pack, guards included, may take time that grows faster than the length of a line.
 * Minified bundles, base64 data and generated code put 100,000 characters and more on one line, and a
 * regex that is quadratic there takes minutes. `pii-signals/rule-timing.spec.ts` measures the personal-data
 * packs at larger sizes and on more kinds of lines; this test is a cheaper check of every pack.
 *
 * Fixes that keep the same matches:
 * - drop an optional prefix that the outcome does not read (`(?:\w+\.)*db\.` matches where `db\.` does);
 * - start only at the start of a name (`(?<!\w)(\w+)=`), not at each of its letters;
 * - match the rare text first and look behind from there (`\.(?=where\()(?<=...)`);
 * - put an optional token and its spaces in one group (`\s*(?:,\s*)?$`, not `\s*,?\s*$`).
 */

const SMALL = 1_000;
const LARGE = 4_000;
/** Linear is 4 and quadratic is 16. */
const MAX_RATIO = 8;
/** A regex that reads the large line faster than this is not slow, whatever its ratio. */
const FLOOR_MS = 2;

const repeat = (unit: string, chars: number): string => unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);

const kinds: Record<string, (n: number) => string> = {
  "word run": (n) => repeat("a", n),
  "camel-case name": (n) => repeat("aB", n),
  "snake-case name": (n) => repeat("user_", n),
  "dotted chain": (n) => repeat("a.", n),
  "scoped name": (n) => repeat("a::", n),
  "dashed name": (n) => repeat("a-", n),
  "path": (n) => repeat("/ab", n),
  "base64 data": (n) => repeat("QmFzZTY0/+x9", n),
  "spaces": (n) => `x${repeat(" ", n)}x`,
  "minified script": (n) => repeat('var a=function(b,c){return b.d(c,"e")};', n),
  "arguments without a close": (n) => `f(${repeat("a, ", n)}`,
  "string without a close": (n) => `x = "${repeat("a b ", n)}`,
  "string of escapes without a close": (n) => `"${repeat("\\a", n)}`,
  "nested parens": (n) => repeat("(", n),
  "nested braces": (n) => repeat("{a", n),
  "quoted words": (n) => repeat('"ab", ', n),
  "keys and values": (n) => repeat("name: value, ", n),
  "assignments": (n) => repeat("a = ", n),
  "C# generics without a close": (n) => repeat("Foo<Bar, ", n),
  "C# attributes": (n) => repeat('[A("b")] ', n),
  "Ruby symbols": (n) => repeat(":email, ", n),
};

/** Rules known to be quadratic on one kind of line, and why each stays. */
const KNOWN: Record<string, string> = {
  // A name after `::` may start the match on purpose (`config::user.mobile`). Real `::` chains are short.
  "pii-signals/telephone-number #5 on scoped name": "starts at each part of a `::` chain",
};

/** The lowest of `rounds` runs, in milliseconds: the run that other work on the machine disturbed least. */
function lowestTime(regex: RegExp, line: string, rounds: number): number {
  let lowest = Infinity;
  for (let round = 0; round < rounds; round += 1) {
    regex.lastIndex = 0;
    const start = process.hrtime.bigint();
    regex.test(line);
    lowest = Math.min(lowest, Number(process.hrtime.bigint() - start) / 1e6);
    if (lowest < FLOOR_MS) break;
  }
  return lowest;
}

function isSlow(regex: RegExp, make: (n: number) => string): boolean {
  const slowAt = (small: number, large: number): boolean => {
    const long = lowestTime(regex, make(large), 7);
    return long >= FLOOR_MS && long / Math.max(lowestTime(regex, make(small), 7), 0.02) > MAX_RATIO;
  };
  // A pause of the machine can make one size look slow. A quadratic regex is slow at every size.
  return slowAt(SMALL, LARGE) && slowAt(SMALL * 2, LARGE * 2);
}

describe("every rule reads a long line in time proportional to its length", () => {
  const regexes = [...getRuleEngine().packs.values()].flatMap((pack) =>
    pack.rules.flatMap((rule) => {
      const { fileHas = [], fileLacks = [], near, notNear, inside } = rule.guards ?? {};
      const guards = [...fileHas, ...fileLacks, ...(near?.any ?? []), ...(notNear?.any ?? []), ...(inside ? [inside.start, ...(inside.end ? [inside.end] : [])] : [])];
      return [...rule.regexes, ...guards].map((regex, index) => ({ name: `${rule.id} #${index}`, regex }));
    }),
  );

  it("measures the rules of every pack", () => {
    expect(regexes.length).toBeGreaterThan(1_000);
  });

  it.each(Object.entries(kinds))("%s", (kind, make) => {
    const slow = regexes.filter(({ name, regex }) => !(`${name} on ${kind}` in KNOWN) && isSlow(regex, make));
    expect(slow.map(({ name }) => name)).toEqual([]);
  });
});
