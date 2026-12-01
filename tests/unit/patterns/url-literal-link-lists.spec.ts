import type { FileInfo } from "../../../src/core/types/file";
import { detectExternalApiCalls } from "../../../src/analyzers/typescript/third-party-detection";
import { buildCodeModel } from "../../../src/analyzers/typescript/parser";

function typescriptFile(filePath: string, content: string): FileInfo {
  return { path: filePath, name: filePath.split("/").pop() ?? filePath, language: "typescript", size: content.length, content };
}

function externalApiCallUrlsIn(file: FileInfo): string[] {
  return detectExternalApiCalls(file, buildCodeModel(file))
    .map((finding) => finding.properties?.url)
    .filter((url): url is string => typeof url === "string")
    .sort();
}

describe("url: literals in a list of links (DATAP-782)", () => {
  it("does not report a list of company links as API calls", () => {
    const surveyParticipants = typescriptFile(
      "data/surveys/state-of-startups-participants.ts",
      [
        "export const participants = [",
        "  { company: '440Hz', url: 'https://440hz.uk' },",
        "  { company: 'Abriz', url: 'https://abriz.ai' },",
        "  { company: 'Algebro', url: 'https://algebro.ai' },",
        "  { company: 'Annsa', url: 'https://annsa.ai' },",
        "  { company: 'Apdate', url: 'https://apdate.dev' },",
        "]",
        "",
      ].join("\n"),
    );
    expect(externalApiCallUrlsIn(surveyParticipants)).toEqual([]);
  });

  it("still reports a url: literal passed to a client in a file with few hosts", () => {
    const vendorClient = typescriptFile(
      "src/vendor/client.ts",
      [
        "const primary = { url: 'https://api.vendor-one.com/v1' };",
        "const fallback = { url: 'https://api.vendor-two.com/v1' };",
        "request(primary);",
        "request(fallback);",
        "",
      ].join("\n"),
    );
    expect(externalApiCallUrlsIn(vendorClient)).toEqual([
      "https://api.vendor-one.com/v1",
      "https://api.vendor-two.com/v1",
    ]);
  });
});
