import { buildStoredFields } from "../../../src/analyze/stored-fields";
import { ensureDeclarationEngine, buildPersonalDataInventoryFromIngest } from "../../../src/eval-layers/personal-data-inventory";
import { schemaFileKind, type SchemaFile } from "../../../src/ingest/schema-files";
import type { FileInfo } from "../../../src/core/types/file";

// Invented generators: each builds one file with n fields in one style. The time of the whole analysis
// at n and at 2n must grow about twice, not four times (a reader that is quadratic in the size of one
// object, class or table shows up here).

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

function analyse(files: FileInfo[], schemaFiles: SchemaFile[]): { ms: number; count: number } {
  const started = process.hrtime.bigint();
  const inventory = buildPersonalDataInventoryFromIngest(files, [], schemaFiles);
  const { storedFields } = buildStoredFields({ files, schemaFiles, hits: inventory.hits, components: [] });
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  return { ms: elapsed, count: storedFields.length };
}

/** The smallest of several runs, in milliseconds: noise and garbage collection only ever add time. */
function best(run: () => { ms: number }): number {
  let lowest = Infinity;
  for (let i = 0; i < RUNS; i++) lowest = Math.min(lowest, run().ms);
  return lowest;
}

const RUNS = 4;
const SMALL = 2000;
// Four times the input: linear time grows 4 times, quadratic time 16 times. The limit sits between, far from both.
const FACTOR = 4;
const LIMIT = 6;

beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

describe("stored fields: the time of a reader grows with the size of its input, not with its square", () => {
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
    const warm = c.make(100);
    analyse(warm.files, warm.schemas);
    const small = c.make(SMALL);
    const large = c.make(SMALL * FACTOR);
    const first = best(() => analyse(small.files, small.schemas));
    const second = best(() => analyse(large.files, large.schemas));
    if (!c.none) {
      expect(analyse(large.files, large.schemas).count).toBeGreaterThan(SMALL);
    }
    // Linear is 4; quadratic is 16. A floor so that a few milliseconds are not a ratio.
    expect(second / Math.max(first, 30)).toBeLessThan(LIMIT);
  }, 120_000);
});
