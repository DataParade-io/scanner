import { detectIntraComponentLineage } from "../../../src/data-flow/intra-component-lineage";
import { detectVendorClientCalls } from "../../../src/data-flow/vendor-client-calls";
import type { DetectedComponent } from "../../../src/core/types/component";
import type { RawFinding } from "../../../src/core/types/detection";
import type { FileInfo } from "../../../src/core/types/file";

const file = (path: string, language: string, lines: string[]) =>
  ({ path, language, content: lines.join("\n") }) as unknown as FileInfo;

const asset = (id: string, subType: string) =>
  ({ id, name: id, type: "asset", subType, confidence: 1, detectedFrom: [], sourceLocations: [], properties: {} }) as unknown as DetectedComponent;

describe("job queue calls", () => {
  const mailer = file("app/services/signup.rb", "ruby", ["class Signup", "  def run(user)", "    UserMailer.welcome(user).deliver_later", "  end", "end"]);

  it("a mail that Rails delivers later is a flow into the job queue", () => {
    const { flows } = detectIntraComponentLineage([mailer], [asset("service", "service"), asset("queue", "message_queue"), asset("db", "database")], 0);
    expect(flows.map((flow) => [flow.sourceComponentId, flow.targetComponentId, flow.type, flow.sourceLocation?.startLine])).toEqual([["service", "queue", "message_queue", 3]]);
  });

  it("a project with no queue gets no such flow", () => {
    const { flows } = detectIntraComponentLineage([mailer], [asset("service", "service"), asset("db", "database")], 0);
    expect(flows).toEqual([]);
  });
});

describe("calls on the client of a vendor", () => {
  const vendor = (path: string, name: string) =>
    ({ pattern: "external_api_call", name, confidence: 0.9, location: { filePath: path, startLine: 1, endLine: 1 }, properties: { serviceName: name } }) as unknown as RawFinding;
  const lines = (files: FileInfo[], finding: RawFinding) =>
    detectVendorClientCalls(files, [finding], { isTestFile: () => false, isCommentLine: () => false }).map((call) => `${call.location?.filePath}:${call.location?.startLine}`);

  it("a client that is built on the line below its declaration is followed to its calls", () => {
    const source = file("src/telemetry.ts", "typescript", [
      'import { PostHog } from "posthog-node";',
      "const analytics =",
      "  key !== undefined",
      "    ? new PostHog(key)",
      "    : undefined;",
      'analytics.capture({ event: "x" });',
    ]);
    expect(lines([source], vendor("src/telemetry.ts", "PostHog"))).toEqual(["src/telemetry.ts:6"]);
  });

  it("a type of the project that names the vendor client is followed into the files that import it", () => {
    const provider = file("src/provider.ts", "typescript", ['import { Svix } from "svix";', "export type SvixClient = Svix | undefined;"]);
    const user = file("src/send.ts", "typescript", [
      "import { SvixClient } from './provider';",
      "class Send {",
      "  constructor(private readonly svix: SvixClient) {}",
      "  run() {",
      "    return this.svix.message.create(id, payload);",
      "  }",
      "}",
    ]);
    expect(lines([provider, user], vendor("src/provider.ts", "Svix"))).toEqual(["src/send.ts:5"]);
  });
});
