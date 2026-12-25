import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";
import type { DetectedComponent } from "../../../src/core/types/component";
import type { DetectedDataFlow } from "../../../src/core/types/data-flow";
import { LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON, LAMBDA_INVOCATION_BY_PERMISSION_REASON } from "../../../src/data-flow/lambda-invocations-by-function-name";

interface ScannedGraph {
  components: DetectedComponent[];
  dataFlows: DetectedDataFlow[];
}

async function scanTemporaryRepository(filesByRelativePath: Record<string, string>): Promise<ScannedGraph> {
  const temporaryRepositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-lambda-invoke-"));
  try {
    for (const [relativePath, content] of Object.entries(filesByRelativePath)) {
      const absolutePath = path.join(temporaryRepositoryRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const { scanResult } = await runDeterministicScan(temporaryRepositoryRoot, configuration);
    return { components: scanResult.components, dataFlows: scanResult.dataFlows };
  } finally {
    fs.rmSync(temporaryRepositoryRoot, { recursive: true, force: true });
  }
}

function lambdaInvocationEdges(graph: ScannedGraph): string[] {
  const componentsById = new Map(graph.components.map((component) => [component.id, component]));
  return graph.dataFlows
    .filter((flow) => flow.targetScopeReason === LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON || flow.targetScopeReason === LAMBDA_INVOCATION_BY_PERMISSION_REASON)
    .map((flow) => `${componentsById.get(flow.sourceComponentId)?.name} -> ${componentsById.get(flow.targetComponentId)?.name}`)
    .sort();
}

const backendTemplate = `AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Resources:
  BackendApiFunction:
    Type: AWS::Serverless::Function
    Properties:
      PackageType: Image
      Environment:
        Variables:
          MAIL_HELPER_FUNCTION_NAME: !Ref MailHelperFunction
          AI_HELPER_FUNCTION_NAME: !Ref AiHelperFunction
          REPORTS_BUCKET: !Ref ReportsBucket
  MailHelperFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: lambdas/mail-helper
      Handler: index.handler
      Environment:
        Variables:
          AUDIT_HELPER_FUNCTION_NAME: !Ref AuditHelperFunction
  AuditHelperFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: lambdas/audit-helper
      Handler: index.handler
  AiHelperFunction:
    Type: AWS::Serverless::Function
    Properties:
      PackageType: Image
  ReportsBucket:
    Type: AWS::S3::Bucket
`;

const monorepoWithSamBackend = {
  "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["backend", "backend/lambdas/*", "frontend"] }),
  "frontend/package.json": JSON.stringify({ name: "frontend", dependencies: { next: "14.0.0", react: "18.2.0" } }),
  "frontend/app/page.tsx": `export default function Home() { return <main>Hello</main>; }
`,
  "backend/package.json": JSON.stringify({ name: "backend", dependencies: { express: "4.18.0", "@aws-sdk/client-lambda": "3.500.0" } }),
  "backend/template.yaml": backendTemplate,
  "backend/src/server.ts": `import express from "express";
const app = express();
app.get("/health", (_request, response) => response.json({ ok: true }));
app.listen(3000);
`,
  "backend/src/lambda-invoke.ts": `import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
const lambdaClient = new LambdaClient({});
export async function invokeByName(functionName: string, payload: unknown) {
  return lambdaClient.send(new InvokeCommand({ FunctionName: functionName, Payload: Buffer.from(JSON.stringify(payload)) }));
}
`,
  "backend/src/mail.ts": `import { invokeByName } from "./lambda-invoke";
export async function sendMail(to: string) {
  return invokeByName(process.env.MAIL_HELPER_FUNCTION_NAME ?? "", { to });
}
`,
  "backend/src/ai.ts": `import { invokeByName } from "./lambda-invoke";
export async function complete(prompt: string) {
  return invokeByName(process.env["AI_HELPER_FUNCTION_NAME"] ?? "", { prompt });
}
`,
  "backend/src/unused.ts": `export const reportsBucket = process.env.REPORTS_BUCKET;
`,
  "backend/lambdas/mail-helper/package.json": JSON.stringify({ name: "mail-helper", dependencies: { "@aws-sdk/client-lambda": "3.500.0" } }),
  "backend/lambdas/mail-helper/index.js": `const { LambdaClient, InvokeCommand } = require("@aws-sdk/client-lambda");
const client = new LambdaClient({});
exports.handler = async (event) => {
  await client.send(new InvokeCommand({ FunctionName: process.env.AUDIT_HELPER_FUNCTION_NAME, InvocationType: "Event", Payload: JSON.stringify(event) }));
  return { sent: true };
};
`,
  "backend/lambdas/audit-helper/package.json": JSON.stringify({ name: "audit-helper" }),
  "backend/lambdas/audit-helper/index.js": `exports.handler = async () => ({ audited: true });
`,
};

describe("Lambda functions invoked by the name a SAM template passes in (DATAP-967)", () => {
  it("draws an edge from the code reading the variable to the function the template names", async () => {
    const graph = await scanTemporaryRepository(monorepoWithSamBackend);
    expect(lambdaInvocationEdges(graph)).toEqual([
      "MailHelperFunction (aws_lambda_function) -> AuditHelperFunction (aws_lambda_function)",
      "backend -> AiHelperFunction (aws_lambda_function)",
      "backend -> MailHelperFunction (aws_lambda_function)",
    ]);
    const mailInvocation = graph.dataFlows.find(
      (flow) => flow.targetScopeReason === LAMBDA_INVOCATION_BY_FUNCTION_NAME_REASON && graph.components.find((component) => component.id === flow.targetComponentId)?.name.startsWith("MailHelper"),
    );
    expect(mailInvocation?.sourceLocation?.filePath).toBe("backend/src/mail.ts");
    expect(mailInvocation?.description).toContain("MAIL_HELPER_FUNCTION_NAME");
    expect(mailInvocation?.producedByRules).toEqual(["cloudformation-signals/env-read-property", "cloudformation-signals/lambda-invoke-call"]);
  });

  it("keeps the functions that run repository code in a monorepo and puts each in the section of its code folder", async () => {
    const graph = await scanTemporaryRepository(monorepoWithSamBackend);
    const templateComponents = graph.components.filter((component) => component.properties?.infrastructure_as_code === "cloudformation");
    const sectionByName = Object.fromEntries(templateComponents.map((component) => [component.name, component.properties?.section_id]));
    expect(Object.keys(sectionByName).sort()).toEqual([
      "AiHelperFunction (aws_lambda_function)",
      "AuditHelperFunction (aws_lambda_function)",
      "MailHelperFunction (aws_lambda_function)",
    ]);
    expect(sectionByName["MailHelperFunction (aws_lambda_function)"]).not.toBe(sectionByName["AiHelperFunction (aws_lambda_function)"]);
    expect(sectionByName["MailHelperFunction (aws_lambda_function)"]).toBe("backend/lambdas");
    expect(sectionByName["AiHelperFunction (aws_lambda_function)"]).toBe("backend");
  });

  it("draws nothing when no code next to the template calls Lambda invoke", async () => {
    const withoutInvokeCalls = Object.fromEntries(
      Object.entries(monorepoWithSamBackend).filter(([relativePath]) => relativePath !== "backend/src/lambda-invoke.ts" && !relativePath.startsWith("backend/lambdas/mail-helper/index")),
    );
    const graph = await scanTemporaryRepository(withoutInvokeCalls);
    expect(lambdaInvocationEdges(graph)).toEqual([]);
  });
});

/** The API gives the archiver the name of the function to call when the archive is ready. */
function monorepoWhereAFunctionNameIsHandedOn(apiPolicies: string) {
  return {
    "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["backend", "backend/lambdas/*", "frontend"] }),
    "frontend/package.json": JSON.stringify({ name: "frontend", dependencies: { next: "14.0.0", react: "18.2.0" } }),
    "frontend/app/page.tsx": `export default function Home() { return <main>Hello</main>; }
`,
    "backend/package.json": JSON.stringify({ name: "backend", dependencies: { express: "4.18.0", "@aws-sdk/client-lambda": "3.500.0" } }),
    "backend/template.yaml": `AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Resources:
  ApiFunction:
    Type: AWS::Serverless::Function
    Metadata:
      Dockerfile: backend/Dockerfile
      DockerContext: ..
    Properties:
      PackageType: Image
      Environment:
        Variables:
          ARCHIVER_FUNCTION_NAME: !Ref ArchiverFunction
          NOTIFIER_FUNCTION_NAME: !Ref NotifierFunction
${apiPolicies}
  ArchiverFunction:
    Type: AWS::Serverless::Function
    Metadata:
      Dockerfile: backend/Dockerfile.archiver
      DockerContext: ..
    Properties:
      PackageType: Image
      Policies:
        - AWSLambdaBasicExecutionRole
        - Statement:
            - Effect: Allow
              Action: lambda:InvokeFunction
              Resource: !GetAtt NotifierFunction.Arn
  NotifierFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: lambdas/notifier
      Handler: index.handler
`,
    "backend/Dockerfile": `FROM public.ecr.aws/lambda/nodejs:24
COPY backend ./
CMD ["entry.handler"]
`,
    "backend/entry.js": `exports.handler = async () => ({ statusCode: 200 });
`,
    "backend/Dockerfile.archiver": `FROM public.ecr.aws/lambda/nodejs:24
COPY backend/lambdas/archiver/package.json ./
RUN npm ci
COPY backend/lambdas/archiver/index.js ./
CMD ["index.handler"]
`,
    "backend/src/server.ts": `import express from "express";
const app = express();
app.get("/health", (_request, response) => response.json({ ok: true }));
app.listen(3000);
`,
    "backend/src/archive.ts": `import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
const lambdaClient = new LambdaClient({});
export async function startArchive(jobId: string) {
  const archiverName = process.env.ARCHIVER_FUNCTION_NAME;
  const notifierName = process.env.NOTIFIER_FUNCTION_NAME;
  const payload = { jobId, notifierFunctionName: notifierName };
  await lambdaClient.send(new InvokeCommand({ FunctionName: archiverName, Payload: Buffer.from(JSON.stringify(payload)) }));
}
`,
    "backend/lambdas/archiver/package.json": JSON.stringify({ name: "archiver", dependencies: { "@aws-sdk/client-lambda": "3.500.0" } }),
    "backend/lambdas/archiver/index.js": `const { LambdaClient, InvokeCommand } = require("@aws-sdk/client-lambda");
const client = new LambdaClient({});
exports.handler = async (event) => {
  await client.send(new InvokeCommand({ FunctionName: event.notifierFunctionName, Payload: JSON.stringify({ jobId: event.jobId }) }));
};
`,
    "backend/lambdas/notifier/package.json": JSON.stringify({ name: "notifier" }),
    "backend/lambdas/notifier/index.js": `exports.handler = async () => ({ notified: true });
`,
  };
}

const POLICIES_THAT_ALLOW_ONLY_THE_ARCHIVER = `      Policies:
        - Statement:
            - Effect: Allow
              Action: lambda:InvokeFunction
              Resource: !GetAtt ArchiverFunction.Arn`;

describe("A function name that the code hands on (DATAP-1086)", () => {
  const archiverInvokesNotifier = "ArchiverFunction (aws_lambda_function) -> NotifierFunction (aws_lambda_function)";
  const apiInvokesArchiver = "backend -> ArchiverFunction (aws_lambda_function)";
  const apiInvokesNotifier = "backend -> NotifierFunction (aws_lambda_function)";

  it("draws the edge from the function that invokes, not from the code that read the name", async () => {
    const graph = await scanTemporaryRepository(monorepoWhereAFunctionNameIsHandedOn(POLICIES_THAT_ALLOW_ONLY_THE_ARCHIVER));
    expect(lambdaInvocationEdges(graph)).toEqual([archiverInvokesNotifier, apiInvokesArchiver]);
    const handedOn = graph.dataFlows.find((flow) => flow.targetScopeReason === LAMBDA_INVOCATION_BY_PERMISSION_REASON);
    expect(handedOn?.sourceLocations).toEqual([expect.objectContaining({ filePath: "backend/lambdas/archiver/index.js", startLine: 4 })]);
    expect(handedOn?.producedByRules).toEqual(["cloudformation-signals/lambda-invoke-site"]);
  });

  it.each([
    ["the policies are a role from elsewhere", "      Role: !Ref SharedRoleArn"],
    ["the policy allows every function", `      Policies:
        - Statement:
            - Effect: Allow
              Action: lambda:InvokeFunction
              Resource: '*'`],
    ["the template lists no permission to invoke", "      Policies:\n        - AWSLambdaBasicExecutionRole"],
  ])("keeps the edge from the code that reads the name when %s", async (_case, policies) => {
    const graph = await scanTemporaryRepository(monorepoWhereAFunctionNameIsHandedOn(policies));
    expect(lambdaInvocationEdges(graph)).toEqual([archiverInvokesNotifier, apiInvokesArchiver, apiInvokesNotifier]);
  });
});
