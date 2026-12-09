import { allMatches } from "../../../../src/analyzers/shared/manifest-span";

describe("allMatches", () => {
  it("finds every match with its offset, without the g flag", () => {
    const text = "a=1 b=22 c=333";
    const found = [...allMatches(/(\w)=(\d+)/, text)].map(({ match, index }) => [match[1], match[2], index]);
    expect(found).toEqual([
      ["a", "1", 0],
      ["b", "22", 4],
      ["c", "333", 9],
    ]);
  });

  it("makes progress on an empty match", () => {
    expect([...allMatches(/x*/, "ab")].length).toBeLessThanOrEqual(3);
  });

  it("returns nothing when there is no match", () => {
    expect([...allMatches(/z/, "abc")]).toEqual([]);
  });
});
