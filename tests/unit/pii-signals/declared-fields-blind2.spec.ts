import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

/**
 * Cases in common frameworks, written before the fourth version of the declared-field shapes
 * (2026-12-23) and different from every earlier case. A positive is a field of the concept; a
 * negative is the same word in another meaning, in the same style where one exists.
 */
const PHONE = "pd:TelephoneNumber";
const USER = "pd:Username";

const has = (file: string, content: string, concept: string): boolean =>
  matchPiiSignalsInFile({ filePath: file, content }).some((hit) => hit.id === concept);

const positives: Array<[string, string, string, string]> = [
  ["sql alter add without column", "db/003.sql", PHONE, "ALTER TABLE customers ADD mobile VARCHAR(30) NULL;"],
  ["sql insert column list", "db/seed.sql", PHONE, "INSERT INTO members (name, mobile, city) VALUES ('a', 'b', 'c');"],
  ["sql insert column list login", "db/seed.sql", USER, "INSERT INTO members (login, city) VALUES ('a', 'b');"],
  ["sql in a python string", "app/db.py", USER, 'cur.execute("ALTER TABLE staff ADD COLUMN login TEXT")'],
  ["sql insert in a js string", "src/db.js", PHONE, 'await db.run("INSERT INTO staff (name, tel) VALUES (?, ?)", [n, t]);'],
  ["django cell", "app/models.py", PHONE, "class Member(models.Model):\n    cell = models.CharField(max_length=15, blank=True)\n"],
  ["rails add_column mobile", "db/migrate/2_add.rb", PHONE, "    add_column :members, :mobile, :string, null: true"],
  ["laravel migration", "database/migrations/1_x.php", PHONE, "            $table->string('mobile', 20)->nullable();"],
  ["prisma", "prisma/schema.prisma", PHONE, "model Member {\n  id     Int     @id\n  mobile String? @unique\n}\n"],
  ["typeorm", "src/member.entity.ts", PHONE, "  @Column({ type: 'varchar', length: 20, nullable: true })\n  mobile: string;\n"],
  ["sequelize add column", "migrations/4-x.js", PHONE, "await queryInterface.addColumn('Members', 'mobile', { type: Sequelize.STRING });"],
  ["mongoose", "src/member.js", USER, "const schema = new Schema({\n  login: { type: String, required: true, unique: true },\n});\n"],
  ["jpa column name", "src/main/java/Member.java", PHONE, '  @Column(name = "mobile", length = 20)\n  private String contact;\n'],
  ["entity framework", "Models/Member.cs", PHONE, "public class Member\n{\n    public string? Tel { get; set; }\n}\n"],
  ["go package type", "db/member.go", PHONE, "type Member struct {\n\tID   int64\n\tCell sql.NullString\n}\n"],
  ["go pointer type", "db/member.go", PHONE, "type Member struct {\n\tID     int64\n\tMobile *string\n}\n"],
  ["sqlalchemy", "app/models.py", USER, "    login = Column(String(64), nullable=False, unique=True)"],
  ["marshmallow", "app/schemas.py", PHONE, "class MemberSchema(Schema):\n    tel = fields.String(allow_none=True)\n"],
  ["marshmallow mobile", "app/schemas.py", PHONE, "class MemberSchema(Schema):\n    mobile = fields.Str()\n"],
  ["pydantic", "app/schemas.py", PHONE, "class Member(BaseModel):\n    mobile: Optional[str] = Field(None, max_length=20)\n"],
  ["pydantic union", "app/schemas.py", PHONE, "class Member(BaseModel):\n    cell: str | None = None\n"],
  ["pony", "app/entities.py", PHONE, "class Member(db.Entity):\n    mobile = Optional(str)\n"],
  ["room annotation", "app/Member.kt", PHONE, '    @ColumnInfo(name = "mobile") val contact: String?'],
];

const negatives: Array<[string, string, string, string]> = [
  ["sql boolean column", "db/003.sql", PHONE, "ALTER TABLE devices ADD mobile BOOLEAN DEFAULT false;"],
  ["sql where", "db/q.sql", PHONE, "SELECT id FROM devices WHERE mobile = true;"],
  ["sql other column", "db/003.sql", USER, "ALTER TABLE users ADD login_count INT DEFAULT 0;"],
  ["django boolean", "app/models.py", PHONE, "class Layout(models.Model):\n    mobile = models.BooleanField(default=False)\n"],
  ["rails boolean", "db/migrate/2_add.rb", PHONE, "    t.boolean :mobile, default: false"],
  ["laravel view", "app/Http/Controllers/A.php", USER, "        return view('auth.login');"],
  ["prisma boolean", "prisma/schema.prisma", PHONE, "model Layout {\n  id     Int     @id\n  mobile Boolean @default(false)\n}\n"],
  ["typeorm boolean", "src/layout.entity.ts", PHONE, "  @Column({ type: 'boolean', default: false })\n  mobile: boolean;\n"],
  ["mongoose boolean", "src/layout.js", PHONE, "const schema = new Schema({\n  mobile: { type: Boolean, default: false },\n});\n"],
  ["sequelize boolean column", "migrations/5-x.js", PHONE, "await queryInterface.addColumn('Layouts', 'mobile', { type: Sequelize.BOOLEAN });"],
  ["jpa boolean", "src/main/java/Layout.java", PHONE, "  private boolean mobile;"],
  ["entity framework boolean", "Models/Layout.cs", PHONE, "public class Layout\n{\n    public bool Mobile { get; set; }\n}\n"],
  ["go boolean", "ui/layout.go", PHONE, "type Layout struct {\n\tMobile bool\n}\n"],
  ["go package type other", "ui/layout.go", PHONE, "type Layout struct {\n\tMobile layout.Breakpoint\n}\n"],
  ["sqlalchemy boolean", "app/models.py", PHONE, "    mobile = Column(Boolean, default=False)"],
  ["marshmallow boolean", "app/schemas.py", PHONE, "class LayoutSchema(Schema):\n    mobile = fields.Boolean()\n"],
  ["pydantic boolean", "app/schemas.py", PHONE, "class Layout(BaseModel):\n    mobile: bool = False\n"],
  ["express path", "src/app.js", USER, "if (req.path === '/login') return next();"],
  ["openpyxl cell", "scripts/x.py", PHONE, "cell = ws.cell(row=2, column=3)"],
  ["login redirect", "app/a.py", USER, "return redirect(url_for('login'))"],
];

describe("blind set 3: a declared field in a common framework", () => {
  it.each(positives)("%s", (_n, file, concept, code) => {
    expect([code, has(file, code, concept)]).toEqual([code, true]);
  });
});

describe("blind set 3: the same word in another meaning", () => {
  it.each(negatives)("%s", (_n, file, concept, code) => {
    expect([code, has(file, code, concept)]).toEqual([code, false]);
  });
});
