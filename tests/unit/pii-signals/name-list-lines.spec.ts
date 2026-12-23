import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
const MIGRATION = ["<?php", "Schema::create('users', function (Blueprint $table) {", "    $table->string('totp_secret')->nullable();", "});"].join("\n");

describe("a list of field names is not a declaration", () => {
  it("drops the occurrence on a hidden list when a declaration of the field is found, and keeps the declaration", async () => {
    const hits = await hitsOf({ "app/Models/User.php": MODEL, "database/migrations/2020_01_01_000000_create_users_table.php": MIGRATION });
    expect(hits.filter((hit) => hit.startsWith("app/Models/User.php:4:") && hit.endsWith("pd:SecretText"))).toEqual([]);
    expect(hits.some((hit) => hit.startsWith("database/migrations/") && hit.endsWith("pd:SecretText"))).toBe(true);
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
