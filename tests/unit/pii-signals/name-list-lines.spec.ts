import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStoredFields } from "../../../src/analyze/stored-fields";
import { buildPersonalDataInventoryFromIngest, ensureDeclarationEngine } from "../../../src/eval-layers/personal-data-inventory";
import { ingestFileSystemWithOutcomes } from "../../../src/ingest/file-system";
import { readSchemaFiles } from "../../../src/ingest/schema-files";

beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

/** The CLI's scan path over a small repository: ingest, schema files, inventory. */
async function hitsOf(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "name-list-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content);
    }
    const ingest = await ingestFileSystemWithOutcomes(root);
    const inventory = buildPersonalDataInventoryFromIngest(ingest.files, ingest.outcomes, await readSchemaFiles(root));
    return inventory.hits.map((hit) => `${hit.evidence.filePath}:${hit.evidence.startLine}:${hit.id}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const MODEL = ["<?php", "class User extends Model", "{", "    protected $hidden = ['password', 'totp_secret'];", "}"].join("\n");
const FILTER = ["Rails.application.config.filter_parameters += [", "  :totp_secret", "]"].join("\n");
const MIGRATION = ["<?php", "Schema::create('users', function (Blueprint $table) {", "    $table->string('totp_secret')->nullable();", "});"].join("\n");

describe("a list of field names is not a declaration", () => {
  it("drops the occurrence on a log filter when a declaration of the field is found, and keeps the declaration", async () => {
    const hits = await hitsOf({ "config/initializers/filter_parameter_logging.rb": FILTER, "database/migrations/2020_01_01_000000_create_users_table.php": MIGRATION });
    expect(hits.filter((hit) => hit.startsWith("config/initializers/") && hit.endsWith("pd:SecretText"))).toEqual([]);
    expect(hits.some((hit) => hit.startsWith("database/migrations/") && hit.endsWith("pd:SecretText"))).toBe(true);
  });

  it("keeps the occurrence on a model's own hidden list, whatever else is declared", async () => {
    const hits = await hitsOf({ "app/Models/User.php": MODEL, "database/migrations/2020_01_01_000000_create_users_table.php": MIGRATION });
    expect(hits.some((hit) => hit.startsWith("app/Models/User.php:4:") && hit.endsWith("pd:SecretText"))).toBe(true);
  });

  it("keeps the occurrence on the list when no declaration of the field is found", async () => {
    const hits = await hitsOf({ "app/Models/User.php": MODEL });
    expect(hits.some((hit) => hit.startsWith("app/Models/User.php:4:") && hit.endsWith("pd:SecretText"))).toBe(true);
  });
});

describe("a plain class that a DbSet in another file registers", () => {
  it("is judged by the same rules as a declared field", async () => {
    const hits = await hitsOf({
      "Models/Enrollment.cs": "public class Enrollment\n{\n    public string GuardianName { get; set; }\n}\n",
      "Models/Visit.cs": "public class Visit\n{\n    public string Dclid { get; set; }\n}\n",
      "Data/AppDbContext.cs": "public class AppDbContext : DbContext\n{\n    public DbSet<Enrollment> Enrollments { get; set; }\n    public DbSet<Visit> Visits { get; set; }\n}\n",
    });
    expect(hits.some((hit) => hit.startsWith("Models/Enrollment.cs:3:"))).toBe(true);
    expect(hits.some((hit) => hit.startsWith("Models/Visit.cs:3:"))).toBe(true);
  });
});

describe("a list that the parsed store lists as a place of its own field", () => {
  it("keeps a model's fillable list when only an unrelated table declares the same names", async () => {
    const hits = await hitsOf({
      "app/Models/Borrower.php": ["<?php", "class Borrower extends Model", "{", "    protected $fillable = ['email', 'phone', 'password'];", "}"].join("\n"),
      "database/migrations/2020_01_01_000000_create_agents_table.php": [
        "<?php",
        "Schema::create('agents', function (Blueprint $table) {",
        "    $table->string('email');",
        "    $table->string('phone');",
        "    $table->string('password');",
        "});",
      ].join("\n"),
    });
    const onList = hits.filter((hit) => hit.startsWith("app/Models/Borrower.php:4:")).map((hit) => hit.split(":").slice(2).join(":"));
    expect(onList.sort()).toEqual(["pd:EmailAddress", "pd:Password", "pd:TelephoneNumber"]);
  });
});

describe("contact settings follow the declared type", () => {
  const annotate = (name: string, type: string): string => ["class Patron < ApplicationRecord", "end", "", "# == Schema Information", "#", "# Table name: patrons", "#", `#  ${name} :${type}`].join("\n");

  it("keeps the hit of a text-typed address in a schema comment, a fillable list and a Mongoose key", async () => {
    const comment = await hitsOf({ "app/models/patron.rb": annotate("invoice_notifications_email", "string") });
    expect(comment.some((hit) => hit.startsWith("app/models/patron.rb:8:") && hit.endsWith("pd:EmailAddress"))).toBe(true);
    const list = await hitsOf({
      "app/Models/Referee.php": ["<?php", "class Referee extends Model", "{", "    protected $fillable = [", "        'match_notifications_email',", "    ];", "}"].join("\n"),
      "database/migrations/2020_01_01_000000_create_referees_table.php": ["<?php", "Schema::create('referees', function (Blueprint $table) {", "    $table->string('match_notifications_email');", "});"].join("\n"),
    });
    expect(list.some((hit) => hit.startsWith("app/Models/Referee.php:5:") && hit.endsWith("pd:EmailAddress"))).toBe(true);
    const mongoose = await hitsOf({
      "src/models/Guest.js": ["const guest = new mongoose.Schema({", "  notifications_email: {", "    type: String,", "  },", "});", "module.exports = mongoose.model('Guest', guest);"].join("\n"),
    });
    expect(mongoose.some((hit) => hit.startsWith("src/models/Guest.js:2:") && hit.endsWith("pd:EmailAddress"))).toBe(true);
  });

  it("drops the hit of a flag, on its own line and where the parsed store knows the type", async () => {
    const comment = await hitsOf({ "app/models/patron.rb": annotate("receive_reimbursement_email", "boolean") });
    expect(comment.filter((hit) => hit.startsWith("app/models/patron.rb:8:"))).toEqual([]);
    const nextLine = await hitsOf({
      "app/models.py": ["from django.db import models", "", "class Profile(models.Model):", "    new_string_notifications_email = models.BooleanField(default=False)"].join("\n"),
      "app/migrations/0002_profile.py": ["migrations.AddField(", '    model_name="profile",', '    name="new_string_notifications_email",', "    field=models.BooleanField(default=False),", ")"].join("\n"),
    });
    expect(nextLine.filter((hit) => hit.endsWith("pd:EmailAddress"))).toEqual([]);
  });
});

describe("the work of reading a SQL file grows with its columns", () => {
  /** A schema of `columns` columns in tables of ten, every name an occurrence. */
  const schema = (columns: number): string => {
    const names = ["email", "first_name", "city", "status", "phone", "note", "zip", "token", "last_name", "ip_address"];
    const lines: string[] = [];
    for (let table = 0; table * names.length < columns; table++) {
      lines.push(`CREATE TABLE t${table} (`, ...names.map((name) => `  ${name} varchar(80),`), "  id int", ");");
    }
    return lines.join("\n");
  };

  /** Reads of the lines of an occurrence while the list of stored fields is built. */
  async function reads(columns: number): Promise<number> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "sql-growth-"));
    try {
      fs.writeFileSync(path.join(root, "schema.sql"), schema(columns));
      const ingest = await ingestFileSystemWithOutcomes(root);
      const schemaFiles = await readSchemaFiles(root);
      const inventory = buildPersonalDataInventoryFromIngest(ingest.files, ingest.outcomes, schemaFiles);
      expect(inventory.hits.length).toBeGreaterThan(columns / 2);
      let count = 0;
      const counted = inventory.hits.map((hit) => ({
        ...hit,
        evidence: new Proxy(hit.evidence, {
          get(target, key) {
            count += 1;
            return Reflect.get(target, key);
          },
        }),
      }));
      buildStoredFields({ files: inventory.files, schemaFiles, hits: counted, components: [], ...(inventory.storedCatalog ? { catalog: inventory.storedCatalog } : {}) });
      return count;
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it("reads a number of lines in proportion to the columns, not to their square", async () => {
    const small = await reads(400);
    const large = await reads(1600);
    expect(small).toBeGreaterThan(0);
    // Four times the columns: linear work is about four times, quadratic work sixteen times.
    expect(large / small).toBeLessThan(6);
  });
});
