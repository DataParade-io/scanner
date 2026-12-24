import { namesPersonalData } from "../../../src/data-flow/intra-component-lineage";
import { loadPiiSignalRules } from "../../../src/pii-signals/pii-signal-rules";

/** The answer without anything kept from the line before. */
function readInFull(line: string, scopeText: string): boolean {
  const text = `${line}\n${scopeText}`;
  return loadPiiSignalRules().some((rule) => rule.patterns.some((pattern) => pattern.test(text)));
}

const plain = "  total = add(total, count);\n".repeat(400);
const scopes = {
  "long scope with no personal data": plain,
  "long scope with personal data at the end": `${plain}  const email = user.email;\n`,
  "long scope that starts with personal data": `  email: string;\n${plain}`,
  "short scope": "  total = 1;\n",
};
const lines = ["  save(total);", "  save(user.email);", "  total = 2;", "  phone_number:", "  string email", ""];

describe("namesPersonalData gives the same answer as a full read, line after line of one scope", () => {
  it.each(Object.entries(scopes))("%s", (_name, scopeText) => {
    for (const line of [...lines, ...lines.reverse()]) {
      expect({ line, found: namesPersonalData(line, scopeText) }).toEqual({ line, found: readInFull(line, scopeText) });
    }
  });

  it("does not carry an answer from one scope to the next", () => {
    expect(namesPersonalData("  save(a);", scopes["long scope with personal data at the end"])).toBe(true);
    expect(namesPersonalData("  save(a);", plain)).toBe(false);
    expect(namesPersonalData("  save(a);", scopes["long scope with personal data at the end"])).toBe(true);
  });
});
