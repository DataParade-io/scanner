import { buildStoredFields, storeIdentities } from "../../../src/analyze/stored-fields";
import { ensureDeclarationEngine, buildPersonalDataInventoryFromIngest } from "../../../src/eval-layers/personal-data-inventory";
import { schemaFileKind, type SchemaFile } from "../../../src/ingest/schema-files";
import { readWork, resetWork, type WorkKind } from "../../../src/analyze/stored-field-work";
import type { FileInfo } from "../../../src/core/types/file";

// Invented generators: each builds one file with n fields in one style. The work of the reader at n and at
// 4n must grow about four times, not sixteen (a reader that is quadratic in the size of one object, class,
// table or line shows up here).

type Language = FileInfo["language"];

interface Case {
  name: string;
  path: string;
  language: Language;
  build: (n: number) => string;
  /** A plain lookup object or similar: no stored fields are expected. */
  none?: boolean;
}

const rows = (n: number, make: (i: number) => string): string => Array.from({ length: n }, (_, i) => make(i)).join("\n");

const CASES: Case[] = [
  { name: "Mongoose schema, one field a line", path: "src/m.js", language: "javascript", build: (n) => `const s = new mongoose.Schema({\n${rows(n, (i) => `  f${i}: { type: String, maxlength: 5 },`)}\n});` },
  { name: "Mongoose schema, one line (minified)", path: "src/min.js", language: "javascript", build: (n) => `const s=new mongoose.Schema({${Array.from({ length: n }, (_, i) => `f${i}:{type:String,maxlength:5}`).join(",")}});` },
  { name: "Sequelize model", path: "src/s.js", language: "javascript", build: (n) => `sequelize.define('Item', {\n${rows(n, (i) => `  f${i}: { type: DataTypes.STRING },`)}\n});` },
  { name: "schema object", path: "src/o.js", language: "javascript", build: (n) => `export default {\n  items: {\n${rows(n, (i) => `    f${i}: { type: 'string', maxLength: 5 },`)}\n  },\n};` },
  { name: "plain lookup object", path: "src/lookup.js", language: "javascript", none: true, build: (n) => `export const CODES = {\n${rows(n, (i) => `  code_${i}: { label: 'v${i}', order: ${i} },`)}\n};` },
  { name: "plain string lookup object", path: "src/strings.js", language: "javascript", none: true, build: (n) => `export const TEXT = {\n${rows(n, (i) => `  key_${i}: 'text ${i}',`)}\n};` },
  { name: "TypeORM entity", path: "src/e.ts", language: "typescript", build: (n) => `@Entity()\nexport class Item {\n${rows(n, (i) => `  @Column({ length: 5 })\n  f${i}: string;`)}\n}` },
  { name: "Drizzle table", path: "src/d.ts", language: "typescript", build: (n) => `export const items = pgTable('items', {\n${rows(n, (i) => `  f${i}: text('f${i}'),`)}\n});` },
  { name: "Django model", path: "app/models.py", language: "python", build: (n) => `from django.db import models\n\nclass Item(models.Model):\n${rows(n, (i) => `    f${i} = models.CharField(max_length=5)`)}\n` },
  { name: "SQLAlchemy model", path: "app/db.py", language: "python", build: (n) => `class Item(Base):\n    __tablename__ = 'items'\n${rows(n, (i) => `    f${i} = Column(String(5))`)}\n` },
  { name: "JPA entity", path: "src/Item.java", language: "java", build: (n) => `@Entity\npublic class Item {\n${rows(n, (i) => `  @Column(length = 5)\n  private String f${i};`)}\n}` },
  { name: "Go struct", path: "models/item.go", language: "go", build: (n) => `type Item struct {\n${rows(n, (i) => `  F${i} string \`db:"f${i}"\``)}\n}` },
  { name: "Rails annotate block", path: "app/models/item.rb", language: "ruby", build: (n) => `# == Schema Information\n#\n# Table name: items\n#\n${rows(n, (i) => `#  f${i} :string(5)`)}\n#\nclass Item < ApplicationRecord\nend\n` },
  { name: "PHPDoc @property lines", path: "app/Models/Item.php", language: "php", build: (n) => `<?php\nuse Illuminate\\Database\\Eloquent\\Model;\n/**\n${rows(n, (i) => ` * @property string $f${i}`)}\n */\nclass Item extends Model\n{\n}\n` },
  { name: "Eloquent $fillable list", path: "app/Models/Listed.php", language: "php", build: (n) => `<?php\nclass Listed extends Model\n{\n    protected $fillable = [\n${rows(n, (i) => `        'f${i}',`)}\n    ];\n}\n` },
  { name: "Entity Framework entity", path: "Data/Item.cs", language: "csharp", build: (n) => `public class Ctx : DbContext { public DbSet<Item> Items { get; set; } }\npublic class Item\n{\n${rows(n, (i) => `    public string F${i} { get; set; }`)}\n}\n` },
  { name: "Entity Framework, many entities", path: "Data/Many.cs", language: "csharp", build: (n) => `public class Ctx : DbContext\n{\n${rows(n, (i) => `    public DbSet<E${i}> E${i}s { get; set; }`)}\n}\n${rows(n, (i) => `public class E${i} { public string A { get; set; } }`)}\n` },
  { name: "Rails annotate, many Table name lines in one block", path: "app/models/big.rb", language: "ruby", none: true, build: (n) => `class Big < ApplicationRecord\nend\n${rows(n, (i) => `# Table name: t${i}`)}\n` },
  { name: "Rails annotate, one block of columns (markdown)", path: "app/models/user.rb", language: "ruby", build: (n) => `# Table name: \`users\`\n#\n${rows(n, (i) => `# **\`c${i}\`**  | \`string\` | \`not null\``)}\nclass User < ApplicationRecord\nend\n` },
  { name: "Django migration, one model", path: "app/migrations/0001_initial.py", language: "python", build: (n) => `from django.db import migrations, models\nclass Migration(migrations.Migration):\n    operations = [\n        migrations.CreateModel(\n            name='Item',\n            fields=[\n${rows(n, (i) => `                ('f${i}', models.CharField(max_length=5)),`)}\n            ],\n        ),\n    ]\n` },
  { name: "Django migration, many operations", path: "app/migrations/0002_more.py", language: "python", build: (n) => `from django.db import migrations, models\nclass Migration(migrations.Migration):\n    operations = [\n${rows(n, (i) => `        migrations.AddField(model_name='item', name='f${i}', field=models.CharField(max_length=5)),`)}\n    ]\n` },
];

const SCHEMA_CASES: Array<{ name: string; path: string; build: (n: number) => string }> = [
  { name: "Prisma model", path: "prisma/schema.prisma", build: (n) => `model Item {\n${rows(n, (i) => `  f${i} String`)}\n}` },
  { name: "SQL, one table", path: "db/schema.sql", build: (n) => `CREATE TABLE items (\n${rows(n, (i) => `  f${i} VARCHAR(5),`)}\n  last INT\n);` },
  { name: "SQL, many tables", path: "db/many.sql", build: (n) => rows(n, (i) => `CREATE TABLE t${i} (\n  a VARCHAR(5),\n  b INT\n);`) },
  { name: "Rails schema.rb", path: "db/schema.rb", build: (n) => `ActiveRecord::Schema.define do\n  create_table "items" do |t|\n${rows(n, (i) => `    t.string "f${i}"`)}\n  end\nend` },
  { name: "Laravel migration", path: "database/migrations/2020_01_01_000000_create_items.php", build: (n) => `<?php\nSchema::create('items', function (Blueprint $table) {\n${rows(n, (i) => `    $table->string('f${i}');`)}\n});` },
];

function toFile(path: string, language: Language, content: string): FileInfo {
  return { path, name: path.split("/").pop() as string, language, content, size: content.length };
}

function toSchema(path: string, content: string): SchemaFile {
  const kind = schemaFileKind(path);
  if (!kind) throw new Error(`not a schema file: ${path}`);
  return { path, kind, content };
}

function analyse(files: FileInfo[], schemaFiles: SchemaFile[]): { work: Record<WorkKind, number>; count: number } {
  const inventory = buildPersonalDataInventoryFromIngest(files, [], schemaFiles);
  resetWork();
  const { storedFields } = buildStoredFields({ files, schemaFiles, hits: inventory.hits, components: [] });
  return { work: readWork(), count: storedFields.length };
}

// The reader counts its work (characters given to a rule, object members read, service-root lookups, characters
// indexed) instead of timing it, so the answer is the same on a busy machine and a quiet one. At four times the
// input, linear work is four times larger and quadratic work sixteen times. Each count may grow 4.4 times, plus
// a constant for the fixed costs of a file.
const SMALL = 250;
const FACTOR = 4;
const GROWTH = 4.4;
const CONSTANT = 300;

beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

describe("stored fields: the work of a reader grows with the size of its input, not with its square", () => {
  const all = [
    ...CASES.map((c) => ({ name: c.name, none: c.none, make: (n: number) => ({ files: [toFile(c.path, c.language, c.build(n))], schemas: [] as SchemaFile[] }) })),
    ...SCHEMA_CASES.map((c) => ({
      name: c.name,
      none: false,
      make: (n: number) => {
        const schema = toSchema(c.path, c.build(n));
        const language: Language = schema.kind === "prisma" ? "prisma" : schema.kind === "rails" ? "ruby" : "php";
        return { files: [toFile(c.path, language, schema.content)], schemas: [schema] };
      },
    })),
  ];
  it.each(all.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const small = c.make(SMALL);
    const large = c.make(SMALL * FACTOR);
    const first = analyse(small.files, small.schemas);
    const second = analyse(large.files, large.schemas);
    if (!c.none) expect(second.count).toBeGreaterThan(SMALL);
    for (const kind of Object.keys(first.work) as WorkKind[]) {
      expect({ kind, work: second.work[kind] <= first.work[kind] * GROWTH + CONSTANT }).toEqual({ kind, work: true });
    }
  }, 60_000);
});

describe("stored fields: the services of one store", () => {
  // Many files of one store, each in a folder of its own: the comparisons of services are counted.
  it("joining the services of a store grows with their number, not with its square", () => {
    const work = (n: number): { rootComparisons: number; rootLookups: number; count: number } => {
      const schemas = Array.from({ length: n }, (_, i) => toSchema(`pkg${i}/db/schema.sql`, `CREATE TABLE users (email text);`));
      const files = schemas.map((schema) => toFile(schema.path, "sql" as Language, schema.content));
      const result = analyse(files, schemas);
      return { rootComparisons: result.work.rootComparisons, rootLookups: result.work.rootLookups, count: result.count };
    };
    const first = work(SMALL);
    const second = work(SMALL * FACTOR);
    expect(second.count).toBe(SMALL * FACTOR);
    expect(second.rootComparisons).toBeLessThanOrEqual(first.rootComparisons * GROWTH + CONSTANT);
    expect(second.rootLookups).toBeLessThanOrEqual(first.rootLookups * GROWTH + CONSTANT);
  });

  // Copying a list for each field cannot be counted, so the time is compared with a control that does one pass
  // over the same fields in the same run: a busy machine slows both. Linear is a few times the control; the old
  // code was 150 times at 4,000 fields and 1,900 times at 16,000.
  it("giving the fields of one store and one service an identity takes a few passes over the fields, not one for each field", () => {
    const fields = Array.from({ length: 12_000 }, (_, i) => ({ store: "items", name: `f${i}`, file: "src/a.js" })) as unknown as Parameters<typeof storeIdentities>[0];
    let identity = Infinity;
    let control = Infinity;
    for (let run = 0; run < 7; run++) {
      let started = process.hrtime.bigint();
      storeIdentities(fields, (store) => store.toLowerCase());
      identity = Math.min(identity, Number(process.hrtime.bigint() - started));
      started = process.hrtime.bigint();
      const pass = new Map<unknown, string>();
      for (const field of fields) pass.set(field, `${field.store.toLowerCase()}\u0000${field.file}`);
      control = Math.min(control, Number(process.hrtime.bigint() - started));
    }
    expect(identity / control).toBeLessThan(25);
  });
});

describe("stored fields: a long line of one reader's own syntax", () => {
  // A regex that backtracks cannot be counted: a line of `a<a<a<...` took 11 s with the old property rule. The bound
  // is far above the time of the linear rule (half a second here) and far below the old one.
  it("a long C# line of generic brackets is read in a few seconds at most", () => {
    const context = toFile("Data/Db.cs", "csharp", "public class Db : DbContext { public DbSet<Item> Items { get; set; } }");
    const item = toFile("Domain/Item.cs", "csharp", `public class Item\n{\n    public ${"a<".repeat(60_000)}\n`);
    const started = process.hrtime.bigint();
    analyse([context, item], []);
    expect(Number(process.hrtime.bigint() - started) / 1e9).toBeLessThan(4);
  });

  it("many classes that never close are read once, not each to the end of the file", () => {
    const classes = (n: number): FileInfo[] => [
      toFile("Data/Db.cs", "csharp", "public class Db : DbContext { public DbSet<N0> Items { get; set; } }"),
      toFile("Data/x.cs", "csharp", Array.from({ length: n }, (_, i) => `public class N${i}\n{\n public string A${i} { get; set; }\n`).join("")),
    ];
    const first = analyse(classes(SMALL), []);
    const second = analyse(classes(SMALL * FACTOR), []);
    for (const kind of Object.keys(first.work) as WorkKind[]) expect(second.work[kind]).toBeLessThanOrEqual(first.work[kind] * GROWTH + CONSTANT);
  });

  it("migrations in a chain of files are replayed in work that grows with their number", () => {
    const chain = (n: number): FileInfo[] =>
      Array.from({ length: n }, (_, i) => {
        const name = `${String(i + 1).padStart(4, "0")}_step`;
        const previous = i === 0 ? "" : `('shop', '${String(i).padStart(4, "0")}_step')`;
        const operation = i === 0 ? "migrations.CreateModel(name='Item', fields=[('id', models.AutoField(primary_key=True))])" : `migrations.AddField(model_name='item', name='f${i}', field=models.CharField(max_length=5))`;
        return toFile(`shop/migrations/${name}.py`, "python", `from django.db import migrations, models\nclass Migration(migrations.Migration):\n    dependencies = [${previous}]\n    operations = [${operation}]\n`);
      });
    const first = analyse(chain(SMALL / 5), []);
    const second = analyse(chain((SMALL / 5) * FACTOR), []);
    expect(second.count).toBe((SMALL / 5) * FACTOR);
    for (const kind of Object.keys(first.work) as WorkKind[]) expect(second.work[kind]).toBeLessThanOrEqual(first.work[kind] * GROWTH + CONSTANT);
  });
});
