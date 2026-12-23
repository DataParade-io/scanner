import { getRuleEngine } from "../../../src/rules";
import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

/**
 * No rule of the PII packs may take time that grows faster than the length of a line. A scan once hung
 * on one long line; a rule with an unbounded look-behind or a repeat inside a repeat does that.
 * The test runs every regex of the pii-signals and pii-text-blanking packs on lines of several kinds at
 * 50k and 200k characters. A linear regex takes 4 times as long on the longer line, a quadratic one 16
 * times. The test compares that ratio after a warm-up (best of three runs), never an absolute time.
 */

const SMALL = 50_000;
const LARGE = 200_000;
const MAX_RATIO = 9;
const FLOOR_MS = 12;

const repeat = (unit: string, chars: number): string => unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);

const kinds: Record<string, (n: number) => string> = {
  "prose with the short words": (n) => repeat("the mobile cell and tel login pass secret of a mail swift bic ", n),
  "keys word:value": (n) => repeat('mobile:"x",login:"y",secret:"z",tel:1,', n),
  "csv header": (n) => repeat("id,name,mobile,login,tel,", n),
  "yaml flow list": (n) => `[${repeat("mobile, login, secret, ", n)}]`,
  "class list": (n) => `<div class="${repeat("a mobile b tel ", n)}">`,
  "union type": (n) => repeat("'a' | 'mobile' | 'tel' | 'login' | ", n),
  "minified bundle": (n) => repeat("function a(b,c){return b.mobile?c.login:{mobile:b,login:c,tel:'x'}}var d=e.cell||f.secret;", n),
  "dotted chain": (n) => `${repeat("a.", n)}mobile`,
  "dotted chain with spaces": (n) => repeat("user.profile.contact.mobile ", n),
  "assignment to a chain": (n) => `mobile = ${repeat("a.", n)}`,
  "word run": (n) => `${repeat("a", n)} mobile`,
  "spaces then word": (n) => `${repeat(" ", n)}mobile varchar`,
  "column calls": (n) => repeat('string("mobile",', n),
  "tags": (n) => repeat('json:"a,b;c:mobile" ', n),
  "annotation calls without a close": (n) => repeat("@Column(length = 20, ", n),
  "xml elements without a close": (n) => `${repeat('<column a="b" ', n)}name="mobile">`,
  "doc tags": (n) => repeat("@param {", n),
  "braces type": (n) => repeat("mobile: { type: ", n),
  "typed keys after an open paren": (n) => `f(${repeat("mobile: str, login: str, ", n)}`,
  "nested parens": (n) => `${repeat("(", n)}mobile: string`,
  "quoted words": (n) => repeat("'mobile','login','secret',", n),
  "sql columns": (n) => repeat("`mobile` varchar(20), [login] NVARCHAR(20), ", n),
};

function bestOf(runs: number, fn: () => void): number {
  let best = Infinity;
  for (let i = 0; i < runs; i += 1) {
    const start = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - start) / 1e6);
  }
  return best;
}

function ratio(fn: (line: string) => void, make: (n: number) => string): { small: number; large: number; ratio: number } {
  const small = make(SMALL);
  const large = make(LARGE);
  fn(make(2_000));
  const smallMs = bestOf(3, () => fn(small));
  const largeMs = bestOf(3, () => fn(large));
  return { small: smallMs, large: largeMs, ratio: largeMs / Math.max(smallMs, FLOOR_MS) };
}

describe("PII rules take time in proportion to the length of a line", () => {
  const engine = getRuleEngine();
  const packs = [
    { name: "pii-signals", kind: "pii_signal" as const },
    { name: "pii-text-blanking", kind: "text_rewrite" as const },
  ];

  for (const pack of packs) {
    const rules = (engine.pack(pack.name, pack.kind).rules as unknown) as Array<{ id: string; regexes: RegExp[] }>;
    it(`has rules to measure in ${pack.name}`, () => {
      expect(rules.length).toBeGreaterThan(10);
    });
    for (const [kind, make] of Object.entries(kinds)) {
      it(`${pack.name}: every regex on ${kind}`, () => {
        const slow: string[] = [];
        for (const rule of rules) {
          rule.regexes.forEach((re, index) => {
            const result = ratio((line) => {
              re.lastIndex = 0;
              re.test(line);
            }, make);
            if (result.ratio > MAX_RATIO) {
              slow.push(`${rule.id} #${index}: ${result.small.toFixed(1)} ms at ${SMALL}, ${result.large.toFixed(1)} ms at ${LARGE}`);
            }
          });
        }
        expect(slow).toEqual([]);
      });
    }
  }

  for (const [kind, make] of Object.entries(kinds)) {
    it(`matchPiiSignalsInFile on ${kind}`, () => {
      const result = ratio((line) => {
        matchPiiSignalsInFile({ filePath: "src/bundle.min.js", content: line });
      }, make);
      expect(result.ratio).toBeLessThan(MAX_RATIO);
    });
  }
});
