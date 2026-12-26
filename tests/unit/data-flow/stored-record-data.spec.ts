import fs from "fs";
import os from "os";
import path from "path";

import { createDefaultScanConfiguration } from "../../../src/core/pipeline/orchestrator";
import { runDeterministicScan } from "../../../src/core/pipeline/deterministic-scan";

/** The data categories of the flows into a database that a scan finds at one line. */
async function databaseData(files: Record<string, string>, at: string): Promise<string[] | undefined> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-stored-record-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const absolutePath = path.join(root, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content, "utf8");
    }
    const configuration = { ...createDefaultScanConfiguration(), enableAiInference: false };
    const { scanResult } = await runDeterministicScan(root, configuration);
    const databases = new Set(scanResult.components.filter((component) => component.subType === "database").map((component) => component.id));
    const flows = scanResult.dataFlows.filter(
      (flow) => databases.has(flow.targetComponentId) && `${flow.sourceLocation?.filePath}:${flow.sourceLocation?.startLine}` === at,
    );
    return flows.length === 0 ? undefined : [...new Set(flows.flatMap((flow) => flow.dataCategories ?? []))].sort();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const DJANGO = {
  "requirements.txt": "django==5.0\npsycopg2==2.9\n",
  "app/settings.py": "DATABASES = {'default': {'ENGINE': 'django.db.backends.postgresql', 'NAME': 'app'}}\n",
  "app/models.py": ["from django.db import models", "", "class Project(models.Model):", "    title = models.TextField()"].join("\n"),
};

describe("data of the record that a database call reads or writes", () => {
  it("gives the key of the person to a record that is built with a reference to a person", async () => {
    const view = [
      "from django.shortcuts import redirect",
      "from app.models import Project",
      "",
      "def add_project(request):",
      "    project = Project(owner=request.user)",
      "    project.title = 'new'",
      "    project.save()",
      "    return redirect('home')",
    ].join("\n");
    expect(await databaseData({ ...DJANGO, "app/views.py": view }, "app/views.py:7")).toContain("pd:UID");
  });

  it("gives no key of a person to a record without a person", async () => {
    const view = [
      "from django.shortcuts import redirect",
      "from app.models import Project",
      "",
      "def rename(request, code):",
      "    user = request.user",
      "    project = Project(code=code)",
      "    project.title = 'new'",
      "    project.save()",
      "    return redirect('home')",
    ].join("\n");
    const data = await databaseData({ ...DJANGO, "app/views.py": view }, "app/views.py:8");
    expect(data).toBeDefined();
    expect(data).not.toContain("pd:UID");
  });

  const RAILS = {
    Gemfile: 'source "https://rubygems.org"\ngem "rails"\ngem "pg"\n',
    "config/database.yml": "production:\n  adapter: postgresql\n  database: app\n",
    "app/models/child.rb": "class Child < ApplicationRecord\n  belongs_to :family\nend\n",
  };
  const controller = [
    "class ChildrenController < ApplicationController",
    "  def create",
    "    child = family.children.new(child_params)",
    "    if child.save",
    "      redirect_to child",
    "    end",
    "  end",
    "",
    "  def update",
    "    if child.update(child_params)",
    "      redirect_to child",
    "    end",
    "  end",
    "",
    "  def child_params",
    "    params.require(:child).permit(:first_name, :guardian_last_name, :guardian_zip_code)",
    "  end",
    "end",
  ].join("\n");

  it.each([
    ["the save of a record that was built from permitted parameters", 4],
    ["the update of a record with permitted parameters", 10],
  ])("reads the permitted fields at %s", async (_name, line) => {
    const data = await databaseData({ ...RAILS, "app/controllers/children_controller.rb": controller }, `app/controllers/children_controller.rb:${line}`);
    expect(data).toEqual(expect.arrayContaining(["dpx:FirstName", "dpx:LastName", "pd:PostalCode"]));
  });

  const NODE = {
    "package.json": '{ "name": "app", "dependencies": { "drizzle-orm": "^0.30.0", "pg": "^8.0.0" } }',
  };

  it("reads a chained call to its end, and the name that is stored with an email address", async () => {
    const source = [
      "import { drizzle } from 'drizzle-orm/node-postgres';",
      "import { users } from './schema';",
      "const db = drizzle(process.env.DATABASE_URL!);",
      "export async function save(id: number, name: string, email: string) {",
      "  await db",
      "    .update(users)",
      "    .set({ name, email });",
      "}",
    ].join("\n");
    const data = await databaseData({ ...NODE, "src/save.ts": source }, "src/save.ts:5");
    expect(data).toEqual(expect.arrayContaining(["pd:EmailAddress", "pd:Name", "pd:UID"]));
  });

  it("follows an object that is declared with its type", async () => {
    const source = [
      "import { drizzle } from 'drizzle-orm/node-postgres';",
      "import { logs, type NewLog } from './schema';",
      "const db = drizzle(process.env.DATABASE_URL!);",
      "export async function log(address: string) {",
      "  const entry: NewLog = {",
      "    ipAddress: address,",
      "  };",
      "  await db.insert(logs).values(entry);",
      "}",
    ].join("\n");
    expect(await databaseData({ ...NODE, "src/log.ts": source }, "src/log.ts:8")).toContain("pd:IPAddress");
  });

  it("reads the function that holds the call, not an earlier function of the file", async () => {
    const source = [
      "const mongoose = require('mongoose');",
      "const Account = require('./models/Account');",
      "",
      "const load = async (account) => {",
      "  account.phoneNumber = '';",
      "};",
      "",
      "exports.update = async (req, res) => {",
      "  const account = await Account.findById(req.params.key);",
      "  account.email = req.body.email;",
      "  await account.save();",
      "};",
    ].join("\n");
    const files = {
      "package.json": '{ "name": "app", "dependencies": { "mongoose": "^8.0.0" } }',
      "models/Account.js": "const mongoose = require('mongoose');\nmodule.exports = mongoose.model('Account', new mongoose.Schema({ email: String }));\n",
      "account.js": source,
    };
    const data = await databaseData(files, "account.js:11");
    expect(data).toContain("pd:EmailAddress");
    expect(data).not.toContain("pd:TelephoneNumber");
  });
});
