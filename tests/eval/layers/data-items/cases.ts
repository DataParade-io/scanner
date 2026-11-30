import type { EvalCase } from "../../types";
import { withExhaustiveScope } from "../../exhaustive-scopes";

/**
 * Ground-truth data-item cases: identity (type/name/aliases) independent of a
 * single line. Evidence file anchors unread detection; matching is key-only.
 */
const dataItemEvalCaseList: EvalCase[] = [
  {
    id: "data-item-ruby-email",
    fixture: "ruby-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:EmailAddress", name: "email" },
    evidence: {
      file_path: "app/controllers/api/users_controller.rb",
      start_line: 8,
      end_line: 8,
    },
    expected: { status: "positive", labels: ["pd:EmailAddress"] },
    rationale: "Rails strong parameters admit the customer's email field.",
  },
  {
    id: "data-item-jvm-username",
    fixture: "jvm-manifests-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Username", name: "username" },
    evidence: {
      file_path: "src/main/resources/application.yml",
      start_line: 6,
      end_line: 6,
    },
    expected: { status: "positive", labels: ["pd:Username"] },
    rationale:
      "Fixture contains a username data item (Spring datasource username property).",
  },
  {
    id: "data-item-jvm-username-multi-file",
    fixture: "jvm-manifests-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Username", name: "username" },
    evidence: {
      file_path: "src/main/resources/bootstrap.yml",
      start_line: 6,
      end_line: 6,
    },
    expected: { status: "positive", labels: ["pd:Username"] },
    rationale:
      "Username in application.yml and bootstrap.yml rolls up to one data_item:pd:Username.",
  },
  {
    id: "data-item-jvm-username-identity-only",
    fixture: "jvm-manifests-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Username", name: "username" },
    evidence: {
      file_path: "src/main/resources/application.yml",
      start_line: 7,
      end_line: 7,
    },
    expected: { status: "positive", labels: ["pd:Username"] },
    rationale:
      "Data items match by identity only; evidence line need not overlap the username hit span.",
  },
  {
    id: "data-item-jvm-password",
    fixture: "jvm-manifests-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Password", name: "password" },
    evidence: {
      file_path: "src/main/resources/application.yml",
      start_line: 7,
      end_line: 7,
    },
    expected: { status: "positive", labels: ["pd:Password"] },
    rationale:
      "Fixture contains a password data item (Spring datasource password property).",
  },
  {
    id: "data-item-java-email",
    fixture: "java-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:EmailAddress", name: "email" },
    evidence: {
      file_path: "src/main/java/com/acme/billing/data/CustomerRepository.java",
      start_line: 9,
      end_line: 9,
    },
    expected: { status: "positive", labels: ["pd:EmailAddress"] },
    rationale:
      "Fixture contains an email data item (repository email parameter).",
  },
  {
    id: "data-item-dotnet-username",
    fixture: "dotnet-manifests-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Username", name: "username" },
    evidence: {
      file_path: "src/Api/appsettings.json",
      start_line: 8,
      end_line: 8,
    },
    expected: { status: "positive", labels: ["pd:Username"] },
    rationale:
      "Fixture contains a username data item (connection string Username token).",
  },
  {
    id: "data-item-tf-no-address",
    fixture: "terraform-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:PhysicalAddress", name: "address" },
    evidence: { file_path: "main.tf", start_line: 29, end_line: 29 },
    expected: { status: "negative", labels: [] },
    rationale:
      "Terraform db instance address attribute must not surface a postal-address data item.",
  },
  {
    id: "data-item-ts-no-passport",
    fixture: "typescript-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Passport", name: "passport" },
    evidence: { file_path: "server.ts", start_line: 23, end_line: 23 },
    expected: { status: "negative", labels: [] },
    rationale:
      "passport.authenticate middleware must not surface a passport-number data item.",
  },
  {
    id: "data-item-tf-no-bind-address",
    fixture: "terraform-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:PhysicalAddress", name: "address" },
    evidence: { file_path: "main.tf", start_line: 36, end_line: 36 },
    expected: { status: "negative", labels: [] },
    rationale:
      "Terraform bind_address output must not surface a postal-address data item.",
  },
  {
    id: "data-item-ts-no-passport-strategy",
    fixture: "typescript-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:Passport", name: "passport" },
    evidence: { file_path: "server.ts", start_line: 31, end_line: 31 },
    expected: { status: "negative", labels: [] },
    rationale:
      "passport_strategy must not surface a passport-number data item.",
  },
  {
    id: "data-item-py-no-email",
    fixture: "python-basic",
    layer: "data-items",
    subject: { key: "data_item:pd:EmailAddress", name: "email" },
    evidence: { file_path: "app.py", start_line: 11, end_line: 11 },
    expected: { status: "negative", labels: [] },
    rationale:
      "python-basic has no email data item; keeps the fixture in the PII precision world.",
  },
];

export const dataItemEvalCases = withExhaustiveScope(dataItemEvalCaseList);
