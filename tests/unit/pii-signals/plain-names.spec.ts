import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";
import { GROUP_CONCEPTS, lookAlikes, positives } from "./plain-names.cases";

const hitIds = (file: string, code: string): Set<string> =>
  new Set(matchPiiSignalsInFile({ filePath: file, content: code }).map((hit) => hit.id));

describe("plainly named stored fields: a declared field", () => {
  it.each(positives.map((c) => [`${c.group}: ${c.name}`, c] as const))("%s", (_name, c) => {
    expect([c.code, hitIds(c.file, c.code).has(c.concept)]).toEqual([c.code, true]);
  });
});

describe("plainly named stored fields: the same word in another meaning", () => {
  it.each(lookAlikes.map((c) => [`${c.group}: ${c.name}`, c] as const))("%s", (_name, c) => {
    const ids = hitIds(c.file, c.code);
    expect([c.code, GROUP_CONCEPTS[c.group].filter((concept) => ids.has(concept))]).toEqual([c.code, []]);
  });
});
