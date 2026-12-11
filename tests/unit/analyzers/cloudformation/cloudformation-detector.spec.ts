import { detectCloudFormationResources, looksLikeCloudFormationTemplate } from "../../../../src/analyzers/cloudformation/detector";
import type { FileInfo } from "../../../../src/core/types/file";

function templateFile(filePath: string, content: string): FileInfo {
  return { path: filePath, name: filePath.split("/").pop() ?? filePath, language: "yaml", size: content.length, content };
}

const samTemplate = `AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Globals:
  Function:
    Timeout: 30
    Environment:
      Variables:
        UPLOADS_BUCKET: !Ref UploadsBucket
Parameters:
  StageName:
    Type: String
Resources:
  ApiFunction:
    Type: AWS::Serverless::Function
    Properties:
      PackageType: Image
      Environment:
        Variables:
          MAIL_HELPER_FUNCTION_NAME: !Ref MailHelperFunction
          STAGE: !Ref StageName
          TABLE_ARN: !GetAtt SessionsTable.Arn
      Policies:
        - Statement:
            - Effect: Allow
              Action: lambda:InvokeFunction
              Resource: !GetAtt MailHelperFunction.Arn
  MailHelperFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: lambdas/mail-helper/
      Handler: index.handler
  UploadsBucket:
    Type: AWS::S3::Bucket
  SessionsTable:
    Type: AWS::DynamoDB::Table
    Properties:
      TableName: !Sub "\${StageName}-sessions"
  ApiLogGroup:
    Type: AWS::Logs::LogGroup
  Host:
    Type: AWS::EC2::Instance
    Properties:
      UserData:
        Fn::Base64: !Sub |
          #!/bin/bash
          echo \${UploadsBucket}
`;

describe("CloudFormation and SAM templates as a source (DATAP-967)", () => {
  it("recognizes a template and leaves other YAML alone", () => {
    expect(looksLikeCloudFormationTemplate(templateFile("backend/template.yaml", samTemplate))).toBe(true);
    expect(looksLikeCloudFormationTemplate(templateFile(".github/workflows/ci.yml", "on: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n"))).toBe(false);
  });

  it("emits each mapped resource under its Terraform-equivalent type with its line range", () => {
    const findings = detectCloudFormationResources(templateFile("backend/template.yaml", samTemplate));
    const findingsByAddress = new Map(findings.map((finding) => [finding.name, finding]));
    expect([...findingsByAddress.keys()].sort()).toEqual([
      "aws_dynamodb_table.SessionsTable",
      "aws_instance.Host",
      "aws_lambda_function.ApiFunction",
      "aws_lambda_function.MailHelperFunction",
      "aws_s3_bucket.UploadsBucket",
    ]);
    const mailHelper = findingsByAddress.get("aws_lambda_function.MailHelperFunction");
    expect(mailHelper?.pattern).toBe("terraform_resource");
    expect(mailHelper?.location.code).toBe("  MailHelperFunction:");
    expect(mailHelper?.properties).toMatchObject({
      resource_type: "aws_lambda_function",
      infrastructure_as_code: "cloudformation",
      cloudformation_type: "AWS::Serverless::Function",
      cloudformation_logical_id: "MailHelperFunction",
      cloudformation_template_path: "backend/template.yaml",
      code_folder: "backend/lambdas/mail-helper",
      invoked_by_name_from_environment: true,
    });
    expect(mailHelper?.producedByRules).toEqual([
      "cloudformation-resource-types/aws-lambda-function",
      "cloudformation-signals/resource-type",
      "cloudformation-signals/template-version-key",
      "terraform-resource-types/aws-lambda-function",
    ]);
  });

  it("turns Ref, GetAtt and Sub into references, leaving function-to-function references to the invoke edges", () => {
    const findingsByAddress = new Map(
      detectCloudFormationResources(templateFile("backend/template.yaml", samTemplate)).map((finding) => [finding.name, finding]),
    );
    expect(findingsByAddress.get("aws_lambda_function.ApiFunction")?.properties.terraform_references).toEqual(["aws_dynamodb_table.SessionsTable"]);
    expect(findingsByAddress.get("aws_instance.Host")?.properties.terraform_references).toEqual(["aws_s3_bucket.UploadsBucket"]);
  });

  it("records which environment variables carry which resources, including the function globals", () => {
    const apiFunction = detectCloudFormationResources(templateFile("backend/template.yaml", samTemplate)).find(
      (finding) => finding.name === "aws_lambda_function.ApiFunction",
    );
    expect(apiFunction?.properties.environment_variable_resources).toEqual({
      MAIL_HELPER_FUNCTION_NAME: ["aws_lambda_function.MailHelperFunction"],
      TABLE_ARN: ["aws_dynamodb_table.SessionsTable"],
      UPLOADS_BUCKET: ["aws_s3_bucket.UploadsBucket"],
    });
    expect(apiFunction?.properties.code_folder).toBeUndefined();
  });

  it("reads JSON templates too", () => {
    const jsonTemplate = JSON.stringify({ AWSTemplateFormatVersion: "2010-09-09", Resources: { Assets: { Type: "AWS::S3::Bucket" } } }, null, 2);
    const file: FileInfo = { ...templateFile("infra/template.json", jsonTemplate), language: "json" };
    expect(detectCloudFormationResources(file).map((finding) => finding.name)).toEqual(["aws_s3_bucket.Assets"]);
  });
});
