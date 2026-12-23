import { getRuleEngine } from "../../../src/rules";
import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

/**
 * No rule of the PII packs may take time that grows faster than the length of a line. A scan once hung
 * on one long line; a rule with an unbounded look-behind or a repeat inside a repeat does that.
 * The test runs every regex of the pii-signals and pii-text-blanking packs on lines of several kinds at
 * 50k and 200k characters. A linear regex takes 4 times as long on the longer line, a quadratic one 16
 * times. The test compares that ratio after a warm-up (lowest of five runs), never an absolute time. When a
 * rule's ratio is above the limit, the ratio of a known linear regex on the same lines is measured too and
 * divides it (never below the linear 4), so load on the machine does not fail a linear rule.
 * A regex that is quadratic must not hang the test: each regex is probed first at 5k and 20k characters,
 * which costs milliseconds even for a quadratic one. A regex that fails the probe is reported at once and
 * is not run at the long sizes, and one kind of line has a time budget, so a fault shows in seconds.
 */

const SMALL = 50_000;
const LARGE = 200_000;
const MAX_RATIO = 9;
const FLOOR_MS = 12;
const PROBE_SMALL = 5_000;
const PROBE_LARGE = 20_000;
const PROBE_FLOOR_MS = 3;
const BUDGET_MS = 25_000;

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
  "annotate comment lines": (n) => repeat("#  ip             :string  ", n),
  "type then name": (n) => repeat("string ip, string zip, string state, string country, ", n),
  "long snake name": (n) => `${repeat("a_", n)}ip_address`,
  "long camel name": (n) => `${repeat("aB", n)}Ip`,
  "class of a long name": (n) => `class ${repeat("a_", n)}user`,
  "role names": (n) => repeat("student_name, guardian_name, name, ", n),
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

/** A regex known to run in linear time: one pass over the line, no repeat inside a repeat. */
const CONTROL = /\bzqxjv(?:kw|wk)\b/;
const controlRun = (line: string): void => {
  CONTROL.lastIndex = 0;
  CONTROL.test(line);
};

/**
 * The growth of the run time from the small to the large line, as the lowest of five runs each, divided
 * by the growth of the control regex on the same two lines. Load on the machine (a full test run, GC) slows
 * the small and the large run alike, so the control takes it out: a linear rule gives a ratio near 4 for
 * itself and for the control, a quadratic one near 16 against 4. The ratio is scaled to the 4 of a linear
 * run (the control's ratio is never taken below 4, so the limit is not loosened).
 */
function ratioAt(
  fn: (line: string) => void,
  make: (n: number) => string,
  sizes: { small: number; large: number; floor: number },
): { small: number; large: number; ratio: number } {
  const small = make(sizes.small);
  const large = make(sizes.large);
  fn(make(2_000));
  const growth = (run: (line: string) => void): { smallMs: number; largeMs: number; ratio: number } => {
    const smallMs = bestOf(5, () => run(small));
    const largeMs = bestOf(5, () => run(large));
    return { smallMs, largeMs, ratio: largeMs / Math.max(smallMs, sizes.floor) };
  };
  const rule = growth(fn);
  if (rule.ratio <= MAX_RATIO) return { small: rule.smallMs, large: rule.largeMs, ratio: rule.ratio };
  const control = growth(controlRun);
  const noise = Math.max(control.ratio / (sizes.large / sizes.small), 1);
  return { small: rule.smallMs, large: rule.largeMs, ratio: rule.ratio / noise };
}

/** The cheap probe first; the long sizes only for a function that passed it. */
function ratio(fn: (line: string) => void, make: (n: number) => string): { small: number; large: number; ratio: number; probe: boolean } {
  const probe = ratioAt(fn, make, { small: PROBE_SMALL, large: PROBE_LARGE, floor: PROBE_FLOOR_MS });
  if (probe.ratio > MAX_RATIO) return { ...probe, probe: true };
  return { ...ratioAt(fn, make, { small: SMALL, large: LARGE, floor: FLOOR_MS }), probe: false };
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
        const started = Date.now();
        for (const rule of rules) {
          if (Date.now() - started > BUDGET_MS) {
            slow.push(`time budget of ${BUDGET_MS} ms used up before ${rule.id}`);
            break;
          }
          rule.regexes.forEach((re, index) => {
            const result = ratio((line) => {
              re.lastIndex = 0;
              re.test(line);
            }, make);
            if (result.ratio > MAX_RATIO) {
              const [a, b] = result.probe ? [PROBE_SMALL, PROBE_LARGE] : [SMALL, LARGE];
              slow.push(`${rule.id} #${index}: ${result.small.toFixed(1)} ms at ${a}, ${result.large.toFixed(1)} ms at ${b}`);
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
