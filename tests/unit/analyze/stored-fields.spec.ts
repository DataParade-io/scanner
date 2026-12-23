import { collectColumnFacts, collectStoredColumnCandidates } from "../../../src/analyze/column-catalog";
import { buildStoredFields } from "../../../src/analyze/stored-fields";
import { declarationBlock, declaredNullable } from "../../../src/analyze/stored-field-details";
import { ensureDeclarationEngine, buildPersonalDataInventoryFromIngest } from "../../../src/eval-layers/personal-data-inventory";
import { schemaFileKind, type SchemaFile } from "../../../src/ingest/schema-files";
import type { FileInfo } from "../../../src/core/types/file";
import type { StoredField, StoredFieldCoverage } from "../../../src/core/types/stored-field";

// All fixtures are invented for these tests.

function source(path: string, language: FileInfo["language"], lines: string[]): FileInfo {
  const content = lines.join("\n");
  return { path, name: path.split("/").pop() as string, language, content, size: content.length };
}

function schema(path: string, lines: string[]): SchemaFile {
  const kind = schemaFileKind(path);
  if (!kind) throw new Error(`not a schema file: ${path}`);
  return { path, kind, content: lines.join("\n") };
}

/** A schema file as the scan also ingests it: Prisma, Ruby and PHP schema files are source files too. */
function ingested(file: SchemaFile): FileInfo {
  const language = file.kind === "prisma" ? "prisma" : file.kind === "rails" ? "ruby" : "php";
  return { path: file.path, name: file.path.split("/").pop() as string, language, content: file.content, size: file.content.length };
}

function run(
  files: FileInfo[],
  schemaFiles: SchemaFile[] = [],
  components: Array<{ id: string; name: string; type: "asset"; subType?: string }> = [],
): { fields: StoredField[]; coverage: StoredFieldCoverage } {
  const inventory = buildPersonalDataInventoryFromIngest(files, [], schemaFiles);
  const { storedFields, coverage } = buildStoredFields({ files, schemaFiles, hits: inventory.hits, components });
  expectInvariants(storedFields, coverage, [...files.map((f) => f.path), ...schemaFiles.map((f) => f.path)]);
  return { fields: storedFields, coverage };
}

/**
 * What holds for every result, whatever the style: ids are unique, the counts equal the list, every location is
 * a file that was read, and a store lists a field once (a name repeats only as often as the scan counts more
 * stores than names, that is, for tables of two services).
 */
function expectInvariants(fields: StoredField[], coverage: StoredFieldCoverage, paths: string[]): void {
  expect(new Set(fields.map((f) => f.id)).size).toBe(fields.length);
  expect(coverage.fields).toBe(fields.length);
  expect(coverage.personal + coverage.unknown + coverage.possible + coverage.notPersonal).toBe(fields.length);
  for (const field of fields) {
    for (const location of [{ file: field.file, line: field.line }, ...field.locations]) expect(paths).toContain(location.file);
    expect(field.locations.some((l) => l.file === field.file && l.line === field.line)).toBe(true);
  }
  const names = new Map<string, number>();
  for (const field of fields) names.set(`${field.store.toLowerCase()}\u0000${field.name.toLowerCase()}`, (names.get(`${field.store.toLowerCase()}\u0000${field.name.toLowerCase()}`) ?? 0) + 1);
  const stores = new Set(fields.map((f) => f.store.toLowerCase()));
  const surplus = [...names.values()].reduce((sum, count) => sum + count - 1, 0);
  expect(surplus).toBeLessThanOrEqual(Math.max(0, coverage.stores - stores.size));
}

/** `store.name type length nullable ->reference state` for compact assertions. */
function line(field: StoredField): string {
  return [
    `${field.store}.${field.name}`,
    field.declaredType ?? "-",
    field.length ?? "-",
    field.nullable === undefined ? "?" : field.nullable ? "null" : "notnull",
    field.references ? `->${field.references}` : "",
    field.state,
  ]
    .filter((part) => part !== "")
    .join(" ");
}

function lines(fields: StoredField[]): string[] {
  return fields.map(line);
}

beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

describe("stored fields: one style at a time", () => {
  it("TypeORM: every column type, a join column, a doc comment, validators; a many-to-many is no field", () => {
    const file = source("src/person.entity.ts", "typescript", [
      "@Entity('people')", //                                                         1
      "export class Person {", //                                                     2
      "  /** The address a person signs in with. */", //                              3
      "  @Column({ type: 'varchar', length: 254, unique: true })", //                 4
      "  @IsEmail()", //                                                              5
      "  email: string;", //                                                          6
      "", //                                                                          7
      "  @PrimaryGeneratedColumn('uuid')", //                                         8
      "  id: string;", //                                                             9
      "", //                                                                          10
      "  @Column({ type: 'int', nullable: true })", //                                11
      "  loginCount: number;", //                                                     12
      "", //                                                                          13
      "  @ManyToOne(() => Team, (team) => team.people)", //                           14
      "  @JoinColumn({ name: 'team_id' })", //                                         15
      "  team: Team;", //                                                             16
      "", //                                                                          17
      "  @ManyToMany(() => Tag)", //                                                  18
      "  tags: Tag[];", //                                                            19
      "}", //                                                                         20
    ]);
    const { fields, coverage } = run([file]);
    expect(lines(fields)).toEqual([
      "people.email varchar 254 notnull personal",
      "people.id uuid - notnull unknown",
      "people.loginCount int - null unknown",
      "people.team_id relation - notnull ->Team unknown",
    ]);
    const email = fields[0];
    expect(email.validators).toEqual(["IsEmail"]);
    expect(email.docComment).toBe(true);
    expect(email.types).toEqual(["pd:EmailAddress"]);
    expect(email.reasons).toEqual([{ ruleId: expect.any(String), text: expect.any(String) }]);
    expect(email.decidedBy).toBe("scanner");
    expect(email.possibleTypes).toEqual([]);
    expect(fields[1].docComment).toBe(false);
    expect(coverage).toMatchObject({ stores: 1, fields: 4, personal: 1, storesWithNoPersonalField: 0 });
  });

  it("Prisma: scalars, enums and a foreign key column; the relation property is no field", () => {
    const file = schema("prisma/schema.prisma", [
      "enum Role {", //                                                                1
      "  ADMIN", //                                                                    2
      "  MEMBER", //                                                                   3
      "}", //                                                                          4
      "", //                                                                           5
      "model Account {", //                                                            6
      "  /// The key of the account", //                                               7
      "  id        Int      @id @default(autoincrement())", //                          8
      "  email     String   @unique @db.VarChar(254)", //                              9
      "  role      Role     @default(MEMBER)", //                                       10
      "  nickname  String?", //                                                        11
      "  ownerId   Int", //                                                            12
      "  owner     Owner    @relation(fields: [ownerId], references: [id])", //         13
      "  createdAt DateTime @default(now())", //                                       14
      "  @@map(\"accounts\")", //                                                      15
      "}", //                                                                          16
      "", //                                                                           17
      "model Owner {", //                                                              18
      "  id Int @id", //                                                               19
      "  accounts Account[]", //                                                       20
      "}", //                                                                          21
    ]);
    const { fields } = run([ingested(file)], [file]);
    expect(lines(fields)).toEqual([
      "accounts.createdAt DateTime - notnull unknown",
      "accounts.email String 254 notnull personal",
      "accounts.id Int - notnull unknown",
      "accounts.nickname String - null unknown",
      "accounts.ownerId Int - notnull ->Owner personal",
      "accounts.role Role - notnull unknown",
      "Owner.id Int - notnull unknown",
    ]);
    expect(fields.find((f) => f.name === "id" && f.store === "accounts")?.docComment).toBe(true);
  });

  it("Django: text, number and foreign key fields, a validator list, a many-to-many; a form is no field", () => {
    const file = source("shop/models.py", "python", [
      "from django.db import models", //                                              1
      "", //                                                                           2
      "class Customer(models.Model):", //                                              3
      "    contact_email = models.CharField(max_length=120, null=True, validators=[validate_email, MinLengthValidator(3)])", // 4
      "    visits = models.IntegerField(default=0)", //                                 5
      "    # The shop that owns the customer", //                                      6
      "    shop = models.ForeignKey(Shop, on_delete=models.CASCADE)", //                7
      "    tags = models.ManyToManyField(Tag)", //                                      8
      "", //                                                                           9
      "class SignupForm(forms.Form):", //                                              10
      "    email = forms.EmailField()", //                                              11
    ]);
    const { fields } = run([file]);
    expect(lines(fields)).toEqual([
      "Customer.contact_email CharField 120 null personal",
      "Customer.shop ForeignKey - notnull ->Shop unknown",
      "Customer.tags ManyToManyField - notnull ->Tag unknown",
      "Customer.visits IntegerField - notnull unknown",
    ]);
    expect(fields[0].validators).toEqual(["validate_email", "MinLengthValidator"]);
    expect(fields[1].docComment).toBe(true);
  });

  it("Rails: schema dump, migrations and an annotate comment are read", () => {
    const dump = schema("db/schema.rb", [
      'ActiveRecord::Schema.define(version: 2024_01_01) do', //                                1
      '  create_table "users", force: :cascade do |t|', //                                     2
      '    t.string "email", limit: 254, null: false', //                                      3
      '    t.integer "login_count", default: 0', //                                            4
      '    t.bigint "team_id"', //                                                             5
      '    t.references :account, foreign_key: true', //                                       6
      '    t.datetime "created_at", null: false', //                                           7
      '    t.index ["email"], name: "index_users_on_email"', //                                8
      '  end', //                                                                              9
      'end', //                                                                                10
    ]);
    const migration = schema("db/migrate/20240102_add_nick_to_users.rb", [
      "class AddNickToUsers < ActiveRecord::Migration[7.0]", //                                1
      "  def change", //                                                                       2
      "    add_column :users, :nickname, :string", //                                          3
      "  end", //                                                                              4
      "end", //                                                                                5
    ]);
    const annotated = source("app/models/invoice.rb", "ruby", [
      "# == Schema Information", //                                                            1
      "#", //                                                                                  2
      "# Table name: invoices", //                                                            3
      "#", //                                                                                  4
      "#  id         :integer          not null, primary key", //                              5
      "#  recipient  :string", //                                                             6
      "class Invoice < ApplicationRecord", //                                                  7
      "end", //                                                                                8
    ]);
    const { fields, coverage } = run([annotated, ingested(dump), ingested(migration)], [dump, migration]);
    expect(lines(fields)).toEqual([
      "invoices.id integer - notnull unknown",
      "invoices.recipient string - null unknown",
      "users.account_id references - null ->account unknown",
      "users.created_at datetime - notnull unknown",
      "users.email string 254 notnull personal",
      "users.login_count integer - null unknown",
      "users.nickname string - null unknown",
      "users.team_id bigint - null unknown",
    ]);
    expect(coverage.notUnderstood).toEqual([]);
    expect(fields.find((f) => f.name === "recipient")).toMatchObject({ source: "rails-annotate", line: 6, file: "app/models/invoice.rb" });
  });

  it("Laravel: migration columns of every type, a nullable, a constrained key; PHPDoc @property lines are read", () => {
    const migration = schema("database/migrations/2024_01_01_000000_create_orders_table.php", [
      "<?php", //                                                                              1
      "Schema::create('orders', function (Blueprint $table) {", //                             2
      "    $table->id();", //                                                                  3
      "    $table->string('customer_email', 191)->nullable();", //                             4
      "    $table->foreignId('user_id')->constrained('users');", //                            5
      "    $table->decimal('total', 8, 2);", //                                                6
      "    $table->timestamps();", //                                                          7
      "    $table->index('customer_email');", //                                               8
      "});", //                                                                                9
    ]);
    const model = source("app/Models/Invoice.php", "php", [
      "<?php", //                                                                              1
      "/**", //                                                                                2
      " * @property int $id", //                                                               3
      " * @property string $recipient", //                                                    4
      " */", //                                                                                5
      "class Invoice extends Model {}", //                                                     6
    ]);
    const { fields, coverage } = run([model, ingested(migration)], [migration]);
    expect(lines(fields)).toEqual([
      "Invoice.id int - ? unknown",
      "Invoice.recipient string - ? unknown",
      "orders.customer_email string 191 null personal",
      "orders.id id - notnull unknown",
      "orders.total decimal - notnull unknown",
      "orders.user_id foreignId - notnull ->users personal",
    ]);
    expect(coverage.notUnderstood).toEqual([]);
  });

  it("JavaScript schema object: a table of columns with lengths, a reference and a validation", () => {
    const file = source("server/schema.js", "javascript", [
      "module.exports = {", //                                                               1
      "  members: {", //                                                                     2
      "    id: { type: 'string', maxlength: 24, nullable: false },", //                      3
      "    email: {", //                                                                      4
      "      type: 'string',", //                                                             5
      "      maxlength: 191,", //                                                             6
      "      nullable: false,", //                                                            7
      "      validations: { isEmail: true }", //                                              8
      "    },", //                                                                            9
      "    visits: { type: 'integer', nullable: false, defaultTo: 0 },", //                  10
      "    created_by: { type: 'string', maxlength: 24, nullable: true, references: 'users.id' }", // 11
      "  },", //                                                                              12
      "};", //                                                                                13
    ]);
    const { fields } = run([file]);
    expect(lines(fields)).toEqual([
      "members.created_by string 24 null ->users unknown",
      "members.email string 191 notnull personal",
      "members.id string 24 notnull unknown",
      "members.visits integer - notnull unknown",
    ]);
    expect(fields.find((f) => f.name === "email")?.validators).toEqual(["isEmail"]);
  });

  it("Go struct tags: every scalar column, a pointer is nullable, a relation field is no column", () => {
    const file = source("internal/models/profile.go", "go", [
      "package models", //                                                                  1
      "", //                                                                                 2
      "type Profile struct {", //                                                            3
      '\tID uuid.UUID `db:"id"`', //                                                        4
      '\tEmail string `db:"email" validate:"required,email"`', //                            5
      '\tLoginCount int `db:"login_count"`', //                                             6
      '\tAccountID uuid.UUID `db:"account_id"`', //             7
      '\tAccount *Account `gorm:"foreignKey:AccountID"`', //                                8
      '\tDeletedAt *time.Time `db:"deleted_at"`', //                                         9
      "}", //                                                                                10
    ]);
    const { fields } = run([file]);
    expect(lines(fields)).toEqual([
      "Profile.account_id uuid.UUID - ? ->Account personal",
      "Profile.deleted_at time.Time - null unknown",
      "Profile.email string - ? personal",
      "Profile.id uuid.UUID - ? unknown",
      "Profile.login_count int - ? unknown",
    ]);
    expect(fields.find((f) => f.name === "email")?.validators).toEqual(["required", "email"]);
  });

  it("JPA: every persisted field, a join column, a length; a collection and a transient field are no fields", () => {
    const file = source("src/main/java/demo/Pet.java", "java", [
      "@Entity", //                                                                          1
      '@Table(name = "pets")', //                                                            2
      "public class Pet {", //                                                               3
      "    @Id", //                                                                          4
      "    @GeneratedValue", //                                                              5
      "    private Long id;", //                                                             6
      "    /** The name of the pet. */", //                                                   7
      '    @Column(name = "name", length = 80, nullable = false)', //                         8
      "    @Size(max = 80)", //                                                               9
      "    private String name;", //                                                          10
      "    private LocalDate birthDate;", //                                                  11
      "    @ManyToOne", //                                                                    12
      '    @JoinColumn(name = "owner_id")', //                                                13
      "    private Owner owner;", //                                                         14
      '    @OneToMany(mappedBy = "pet")', //                                                  15
      "    private Set<Visit> visits;", //                                                    16
      "    @Transient", //                                                                    17
      "    private String scratch;", //                                                      18
      "}", //                                                                                19
    ]);
    const { fields } = run([file]);
    expect(lines(fields)).toEqual([
      "pets.birthDate LocalDate - null personal",
      "pets.id Long - notnull unknown",
      "pets.name String 80 notnull unknown",
      "pets.owner_id Owner - null ->Owner unknown",
    ]);
    expect(fields.find((f) => f.name === "name")?.docComment).toBe(true);
    expect(fields.find((f) => f.name === "name")?.validators).toEqual(["Size"]);
  });

  it("JPA: a mapped superclass is read, a join table gives two columns; a many-to-many with no join table is no field", () => {
    const base = source("src/main/java/demo/AuditBase.java", "java", [
      "@MappedSuperclass", //                                                                1
      "public abstract class AuditBase {", //                                               2
      '    @Column(name = "created_by", length = 50)', //                                    3
      "    private String createdBy;", //                                                    4
      '    @Column(name = "created_at")', //                                                  5
      "    private Instant createdAt;", //                                                    6
      "}", //                                                                                7
    ]);
    const entity = source("src/main/java/demo/Group.java", "java", [
      "@Entity", //                                                                          1
      '@Table(name = "groups")', //                                                          2
      "public class Group extends AuditBase {", //                                           3
      "    @ManyToMany", //                                                                  4
      "    @JoinTable(", //                                                                  5
      '        name = "group_item",', //                                                   6
      '        joinColumns = @JoinColumn(name = "group_id"),', //                             7
      '        inverseJoinColumns = { @JoinColumn(name = "item_id") }', //                  8
      "    )", //                                                                            9
      "    private Set<Member> members;", //                                                  10
      "}", //                                                                                11
    ]);
    const { fields } = run([base, entity]);
    expect(lines(fields)).toEqual([
      "AuditBase.created_at Instant - null unknown",
      "AuditBase.created_by String 50 null unknown",
      "group_item.group_id relation - null unknown",
      "group_item.item_id relation - null unknown",
    ]);
    expect(fields.find((f) => f.name === "item_id")?.line).toBe(8);
    // The concept catalog still reads neither the superclass nor the join table.
    expect(collectColumnFacts([base, entity], []).candidates).toEqual([]);
  });

  it("plain SQL: column types, a length, a check, an inline and a table-level foreign key, a table with no column", () => {
    const file = schema("db/schema.sql", [
      "CREATE TABLE accounts (", //                                                         1
      "  id integer PRIMARY KEY,", //                                                       2
      "  email varchar(254) NOT NULL, -- sign-in address", //                               3
      "  nickname text,", //                                                                4
      "  team_id integer REFERENCES teams(id),", //                                         5
      "  age integer CHECK (age > 0),", //                                                  6
      "  owner_id integer,", //                                                             7
      "  FOREIGN KEY (owner_id) REFERENCES owners (id)", //                                 8
      ");", //                                                                              9
      "", //                                                                                10
      "CREATE TABLE audit_log (", //                                                        11
      ");", //                                                                              12
    ]);
    const { fields, coverage } = run([], [file]);
    expect(lines(fields)).toEqual([
      "accounts.age integer - null unknown",
      // The detection does not read .sql files, so no field of one is classified, whatever its name.
      "accounts.email varchar 254 notnull unknown",
      "accounts.id integer - notnull unknown",
      "accounts.nickname text - null unknown",
      "accounts.owner_id integer - null ->owners unknown",
      "accounts.team_id integer - null ->teams unknown",
    ]);
    expect(fields.find((f) => f.name === "age")?.validators).toEqual(["check"]);
    expect(fields.find((f) => f.name === "email")?.docComment).toBe(true);
    expect(coverage.notUnderstood).toEqual([expect.objectContaining({ kind: "table_without_fields", store: "audit_log", file: "db/schema.sql", line: 11 })]);
  });

  it("plain SQL: a one-line table closes, a continuation line is not a column, two columns on one line are two, a table made from a query has none", () => {
    const file = schema("db/schema.sql", [
      "CREATE TABLE tags (id integer, label text);", //                                       1
      "CREATE TABLE notes (", //                                                              2
      "  id integer,", //                                                                     3
      "  created_at timestamp NOT NULL", //                                                   4
      "    DEFAULT now(),", //                                                                5
      "  title text, body text,", //                                                          6
      "  score numeric(5,2) DEFAULT 0", //                                                    7
      ");", //                                                                                8
      "CREATE TABLE copies AS SELECT * FROM notes;", //                                       9
      "CREATE TABLE later", //                                                               10
      "(", //                                                                                11
      "  word text", //                                                                      12
      ");", //                                                                               13
    ]);
    const { fields } = run([], [file]);
    expect(fields.map((f) => `${f.store}.${f.name}@${f.locations[0].line}`).sort()).toEqual([
      "later.word@12",
      "notes.body@6",
      "notes.created_at@4",
      "notes.id@3",
      "notes.score@7",
      "notes.title@6",
      "tags.id@1",
      "tags.label@1",
    ]);
  });
});

describe("stored fields: declarations the first reading missed", () => {
  it("a second declaration on one line is a field: Rails, Laravel and JPA", () => {
    const rails = schema("db/schema.rb", [
      'create_table "people", force: :cascade do |t|', //                         1
      '  t.string "first_name"; t.string "last_name"', //                          2
      "  t.string :nickname, :handle", //                                          3
      "end", //                                                                    4
    ]);
    const laravel = schema("database/migrations/2024_01_01_000000_create_guests_table.php", [
      "<?php", //                                                                  1
      "Schema::create('guests', function (Blueprint $table) {", //                2
      "    $table->id();", //                                                      3
      "    $table->string('first'); $table->string('last');", //                  4
      "});", //                                                                    5
    ]);
    const java = source("src/Customer.java", "java", [
      "@Entity", //                                                                1
      "public class Customer {", //                                                2
      "    private String firstName, lastName;", //                                3
      "    private static final String PREFIX = \"C-\";", //                       4
      "}", //                                                                      5
    ]);
    const { fields } = run([java, ingested(rails), ingested(laravel)], [rails, laravel]);
    expect(fields.map((f) => `${f.store}.${f.name}`).sort()).toEqual([
      "Customer.firstName",
      "Customer.lastName",
      "guests.first",
      "guests.id",
      "guests.last",
      "people.first_name",
      "people.handle",
      "people.last_name",
      "people.nickname",
    ]);
  });

  it("SQLAlchemy: Mapped without mapped_column is a column; a collection and a quoted class are relations", () => {
    const file = source("app/models.py", "python", [
      "class Patient(Base):", //                                                   1
      "    __tablename__ = 'patients'", //                                          2
      "    id: Mapped[int] = mapped_column(primary_key=True)", //                  3
      "    phone: Mapped[str | None]", //                                           4
      "    visits: Mapped[list[Visit]] = relationship()", //                       5
      "    doctor: Mapped[\"Doctor\"]", //                                          6
      "    notes: Mapped[list[\"Note\"]]", //                                      7
    ]);
    expect(run([file]).fields.map((f) => f.name).sort()).toEqual(["id", "phone"]);
  });

  it("Mongoose: the store is the model name, and a sub-document gives dotted fields; options are no fields", () => {
    const file = source("models/subscriber.js", "javascript", [
      "const subscriberSchema = new mongoose.Schema({", //                           1
      "  email: { type: String, required: true, default: { a: 1 } },", //            2
      "  name: {", //                                                                 3
      "    first: String,", //                                                        4
      "    last: { type: String, trim: true },", //                                   5
      "  },", //                                                                      6
      "});", //                                                                       7
      'module.exports = mongoose.model("Subscriber", subscriberSchema);', //          8
    ]);
    const { fields } = run([file]);
    expect(fields.map((f) => `${f.store}.${f.name}`).sort()).toEqual(["Subscriber.email", "Subscriber.name.first", "Subscriber.name.last"]);
  });

  it("an id holds the file, so two services with a table of one name stay two", () => {
    const one = schema("svc-a/db/schema.sql", ["CREATE TABLE users (email text);"]);
    const two = schema("svc-b/db/schema.sql", ["CREATE TABLE users (email text);"]);
    const { fields } = run([], [one, two]);
    expect(fields.map((f) => f.id).sort()).toEqual(["stored_field:users.email@svc-a/db/schema.sql", "stored_field:users.email@svc-b/db/schema.sql"]);
  });
});

describe("stored fields: details are read from the declaration's own text", () => {
  const detail = (f: StoredField): string => `${f.name} ${f.length ?? "-"} ${f.nullable === undefined ? "?" : f.nullable ? "null" : "notnull"} ${f.references ?? ""}`.trim();

  it("two columns on one line: each gets its own length and reference, never a neighbour's", () => {
    const file = schema("db/schema.sql", ["CREATE TABLE t (", "  a varchar(30) REFERENCES people(id), b varchar(254) NOT NULL,", "  status enum('x','y'), c varchar(7)", ");"]);
    const { fields } = run([], [file]);
    expect(fields.map(detail).sort()).toEqual(["a 30 ? people", "b 254 notnull", "c 7 ?", "status - ?"]);
  });

  it("an enum column followed by another column on the same line is read once each", () => {
    const file = schema("db/schema.sql", ["CREATE TABLE t (status enum('a','b') NOT NULL, note text);"]);
    const { fields } = run([], [file]);
    expect(fields.map(detail).sort()).toEqual(["note - ?", "status - notnull"]);
  });

  it("a name that appears twice on the line leaves the details out", () => {
    const file = schema("db/schema.sql", ["CREATE TABLE t (", "  owner_id integer REFERENCES people(id), id varchar(9) NOT NULL", ");"]);
    const { fields } = run([], [file]);
    expect(fields.find((f) => f.name === "id")).toMatchObject({ name: "id" });
    expect(fields.find((f) => f.name === "id")?.length).toBeUndefined();
    expect(fields.find((f) => f.name === "id")?.nullable).toBeUndefined();
  });

  it("a line over 2000 characters gives no nullable, not the default of its style", () => {
    const file = schema("db/schema.sql", [`CREATE TABLE t (email text NOT NULL, ${"x".repeat(2100)} text);`]);
    const { fields } = run([], [file]);
    expect(fields.find((f) => f.name === "email")?.nullable).toBeUndefined();
  });
});

describe("stored fields: the service root", () => {
  it("a folder with no schema folder is its own root: schema and migrations of one service are one field, two services stay two", () => {
    const files = [
      schema("backend/schema.sql", ["CREATE TABLE users (email text);"]),
      schema("backend/migrations/001.sql", ["ALTER TABLE users ADD COLUMN email text;"]),
      schema("supabase/schema.sql", ["CREATE TABLE users (email text);"]),
      schema("supabase/migrations/001.sql", ["ALTER TABLE users ADD COLUMN email text;"]),
    ];
    const { fields, coverage } = run([], files);
    expect(fields.map((f) => `${f.id} ${f.locations.length}`).sort()).toEqual(["stored_field:users.email@backend/migrations/001.sql 2", "stored_field:users.email@supabase/migrations/001.sql 2"].sort());
    expect(coverage.stores).toBe(2);
    expect(coverage.read).toEqual([{ style: "sql-ddl", stores: 2, fields: 2, files: 4 }]);
  });

  it("the default Maven layout is one service: the model under src/main/java and the migration under src/main/resources/db", () => {
    const model = source("src/main/java/com/shop/Customer.java", "java", [
      "@Entity", "public class Customer {", "  @Id private Long id;", "  @Column(name = \"email\") private String email;", "}",
    ]);
    const migration = schema("src/main/resources/db/migration/V1__init.sql", ["CREATE TABLE customer (id bigint, email varchar(100));"]);
    const { fields, coverage } = run([model], [migration]);
    expect(fields.map((f) => `${f.name} ${f.locations.length}`).sort()).toEqual(["email 2", "id 2"]);
    expect(coverage.stores).toBe(1);
  });

  it("a module in a subfolder is its own service, with the same layout", () => {
    const files = [
      schema("billing/src/main/resources/schema.sql", ["CREATE TABLE invoice (email varchar(100));"]),
      schema("shipping/src/main/resources/schema.sql", ["CREATE TABLE invoice (email varchar(100));"]),
    ];
    const { fields, coverage } = run([], files);
    expect(fields).toHaveLength(2);
    expect(coverage.stores).toBe(2);
  });

  it("roots that are related are one identity for the fields and for the store: tables in app and app/models are one table", () => {
    const files = [
      schema("app/schema.sql", ["CREATE TABLE users (email text, name text);"]),
      schema("app/models/schema.sql", ["CREATE TABLE users (email text, name text);"]),
      schema("app/other/schema.sql", ["CREATE TABLE users (email text, name text);"]),
    ];
    const { fields, coverage } = run([], files);
    expect(fields.map((f) => f.name).sort()).toEqual(["email", "name"]);
    expect(coverage.stores).toBe(1);
  });

  it("a migration does not join a model of another service", () => {
    const modelA = source("svc-a/app/models.py", "python", ["class Person(models.Model):", "    email = models.EmailField()"]);
    const migrationB = schema("svc-b/db/schema.sql", ["CREATE TABLE person (email text);"]);
    const { fields } = run([modelA], [migrationB]);
    expect(fields.map((f) => `${f.file} ${f.locations.length}`).sort()).toEqual(["svc-a/app/models.py 1", "svc-b/db/schema.sql 1"]);
  });
});

describe("stored fields: what the list says it covers", () => {
  it("names the styles and files that were read, gives no share, and keeps unread styles in the notes", () => {
    const prisma = schema("prisma/schema.prisma", ["model User {", "  id Int @id", "  email String", "}"]);
    const diesel = source("src/schema.rs", "rust", ["diesel::table! {", "    donors (id) {", "        id -> Int4,", "    }", "}"]);
    const { coverage } = run([ingested(prisma), diesel], [prisma]);
    expect(coverage.read).toEqual([{ style: "prisma-model", stores: 1, fields: 2, files: 1 }]);
    expect(coverage.note).toContain("2 stored fields in 1 table or collection, read from Prisma schema (1 file)");
    expect(coverage.note).toContain("Other ways of declaring data in this repository may not be listed.");
    expect(JSON.stringify(coverage)).not.toMatch(/%|share|percent/i);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.style}`)).toEqual(["unread_schema_source diesel-table"]);
  });
});

describe("stored fields: what is not understood", () => {
  it("lists a schema built in code and a spread, and does not count them as covered", () => {
    const file = source("server/models.js", "javascript", [
      "const mongoose = require('mongoose');", //                                           1
      "const base = { createdAt: Date };", //                                                2
      "const a = new mongoose.Schema(buildDefinition());", //                                3
      "const b = new mongoose.Schema({ ...base, email: String });", //                        4
    ]);
    const { fields, coverage } = run([file]);
    expect(fields.map((f) => f.name)).toEqual(["email"]);
    expect(coverage.notUnderstood.map((n) => `${n.kind}@${n.line}`)).toEqual(["dynamic_schema@3", "dynamic_schema@4"]);
  });

  it("lists a migration table object that the catalog does not read", () => {
    const sequelize = source("migrations/20240101-create-widgets.js", "javascript", [
      "module.exports = { up: (queryInterface, Sequelize) => queryInterface.createTable('widgets', { id: { type: Sequelize.INTEGER } }) };", // 1
    ]);
    const { coverage } = run([sequelize]);
    expect(coverage.fields).toBe(0);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.style} ${n.file}`)).toEqual(["unread_schema_source migration-table-object migrations/20240101-create-widgets.js"]);
  });

  it("lists a data store with no readable schema when the scan has no field at all", () => {
    const { coverage } = run([], [], [{ id: "c1", name: "Main database", type: "asset", subType: "database" }]);
    expect(coverage).toMatchObject({ stores: 0, fields: 0, dataStoreComponents: 1 });
    expect(coverage.notUnderstood).toEqual([expect.objectContaining({ kind: "store_without_schema", store: "Main database" })]);
  });
});

describe("stored fields: comments, lists and operations", () => {
  it("Rails annotate: a table repeated in several files is one field with every location; a heading ends the block; a line it cannot read is partial", () => {
    const user = source("app/models/user.rb", "ruby", [
      "class User < ApplicationRecord", //                                              1
      "end", //                                                                         2
      "# == Schema Information", //                                                     3
      "#", //                                                                           4
      "# Table name: users", //                                                         5
      "#", //                                                                           6
      "#  id            :bigint           not null, primary key", //                      7
      "#  email         :string(255)      default(\"\"), not null", //                  8
      "#  mystery line the annotate gem would not write", //                            9
      "#", //                                                                           10
      "# Indexes", //                                                                   11
      "#", //                                                                           12
      "#  index_users_on_email  (email) UNIQUE", //                                     13
      "#", //                                                                           14
      "# Foreign Keys", //                                                              15
      "#", //                                                                           16
      "#  fk_rails_1a2b3c  (team_id => teams.id)", //                                   17
    ]);
    const admin = source("app/models/admin.rb", "ruby", [
      "class Admin < User", //                                                          1
      "end", //                                                                         2
      "# Table name: users", //                                                         3
      "#", //                                                                           4
      "#  email         :string(255)      default(\"\"), not null", //                  5
    ]);
    const note = source("app/models/note.rb", "ruby", ["# A note about the table name: it has no annotate block.", "class Note; end"]);
    const { fields, coverage } = run([user, admin, note]);
    expect(fields.map((f) => `${f.store}.${f.name} ${f.declaredType} ${f.nullable} ${f.locations.map((l) => `${l.file}:${l.line}`).join(",")}`)).toEqual([
      "users.email string false app/models/admin.rb:5,app/models/user.rb:8",
      "users.id bigint false app/models/user.rb:7",
      "users.team_id undefined true app/models/user.rb:17",
    ]);
    expect(fields.find((f) => f.name === "team_id")?.references).toBe("teams");
    expect(coverage.notUnderstood).toEqual([expect.objectContaining({ kind: "partly_read_schema_source", style: "rails-annotate-comment", file: "app/models/user.rb", line: 5 })]);
  });

  it("PHP: @property lines and Eloquent attribute lists give the columns; a read-only property and a plain array do not", () => {
    const model = source("app/Models/Backup.php", "php", [
      "<?php", //                                                                                     1
      "/**", //                                                                                       2
      " * @property int $server_id", //                                                               3
      " * @property-read Server $server", //                                                          4
      " */", //                                                                                       5
      "#[Guarded(['id', 'created_at'])]", //                                                          6
      "class Backup extends Model", //                                                                7
      "{", //                                                                                         8
      "    protected $fillable = ['name', 'is_locked'];", //                                           9
      "    protected $casts = [", //                                                                   10
      "        'bytes' => 'integer',", //                                                              11
      "        'is_successful' => 'boolean',", //                                                      12
      "    ];", //                                                                                     13
      "    public function rules(): array { $other = ['not_a_column', 'also_not']; return $other; }", // 14
      "}", //                                                                                         15
    ]);
    const { fields } = run([model]);
    expect(fields.map((f) => `${f.name}@${f.line}`)).toEqual([
      "bytes@11",
      "created_at@6",
      "id@6",
      "is_locked@9",
      "is_successful@12",
      "name@9",
      "server_id@3",
    ]);
    expect(fields.find((f) => f.name === "server_id")).toMatchObject({ declaredType: "int", source: "phpdoc-property" });
  });

  it("Entity Framework: the properties of the entities of a context and their base class are columns; relations, NotMapped and other classes are not", () => {
    const context = source("Data/ShopContext.cs", "csharp", [
      "public class ShopContext : DbContext", //                                                       1
      "{", //                                                                                          2
      "    public DbSet<Order> Orders { get; set; }", //                                                3
      "    public DbSet<Gone> Gones { get; set; }", //                                                  4
      "}", //                                                                                          5
    ]);
    const order = source("Domain/Order.cs", "csharp", [
      "public class Order : Entity", //                                                                1
      "{", //                                                                                          2
      "    public DateTime PlacedAt { get; private set; }", //                                         3
      "    public string BuyerName { get; set; }", //                                                   4
      "    public decimal? Total { get; set; }", //                                                     5
      "    public Customer Customer { get; set; }", //                                                  6
      "    public Postal Ship { get; set; }", //
      "    public ICollection<OrderLine> Lines { get; set; }", //                                       7
      "    [NotMapped]", //                                                                             8
      "    public string Label { get; set; }", //                                                       9
      "    public static int Count { get; set; }", //                                                   10
      "    public void Ship() { }", //                                                                  11
      "}", //                                                                                          12
      "public class OrderLine { public int Qty { get; set; } }", //                                     13
      "public class Postal", "{", "    public string Street { get; set; }", "}", //
    ]);
    const entity = source("Domain/Entity.cs", "csharp", ["public abstract class Entity", "{", "    public virtual int Id", "    {", "        get { return _id; }", "        protected set { _id = value; }", "    }", "}"]);
    const config = source("Data/OrderConfig.cs", "csharp", ["class OrderConfig : IEntityTypeConfiguration<Order>", "{", "    void Configure(B b) { b.OwnsOne(o => o.Ship); }", "}"]);
    const customer = source("Domain/Customer.cs", "csharp", ["public class Customer", "{", "    public string Name { get; set; }", "}"]);
    const other = source("Web/ViewModel.cs", "csharp", ["public class ViewModel", "{", "    public string Title { get; set; }", "}"]);
    const { fields, coverage } = run([context, order, entity, customer, other, config]);
    expect(lines(fields)).toEqual([
      "Entity.Id int - ? unknown",
      "Order.BuyerName string - ? personal",
      "Order.PlacedAt DateTime - ? unknown",
      "Order.Total decimal? - null unknown",
      "Postal.Street string - ? personal",
    ]);
    expect(coverage.notUnderstood).toEqual([expect.objectContaining({ kind: "partly_read_schema_source", style: "ef-core-entity", store: "Gone", file: "Data/ShopContext.cs", line: 4 })]);
  });

  it("Django migrations: fields that a later operation removes or renames, and models it deletes or renames, are not listed as they were created", () => {
    const first = source("shop/migrations/0001_initial.py", "python", [
      "operations = [", //                                                                           1
      "    migrations.CreateModel(name='Old', fields=[('id', models.AutoField(primary_key=True))]),", // 2
      "    migrations.CreateModel(name='Item', fields=[('id', models.AutoField(primary_key=True)), ('label', models.CharField(max_length=5)), ('legacy', models.TextField())]),", // 3
      "    migrations.CreateModel(name='Draft', fields=[('title', models.TextField())]),", //            4
      "]", //                                                                                          5
    ]);
    const second = source("shop/migrations/0002_cleanup.py", "python", [
      "operations = [", //                                                                           1
      "    migrations.DeleteModel(name='Old'),", //                                                    2
      "    migrations.RemoveField(model_name='item', name='legacy'),", //                              3
      "    migrations.RenameField(model_name='item', old_name='label', new_name='caption'),", //       4
      "    migrations.RenameModel(old_name='Draft', new_name='Post'),", //                             5
      "]", //                                                                                          6
    ]);
    const { fields } = run([first, second]);
    expect(fields.map((f) => `${f.store}.${f.name}`).sort()).toEqual(["Item.caption", "Item.id", "Post.title"]);
  });

  it("Django migrations: CreateModel fields and AddField give fields when no models file has them; a field it cannot read is partial", () => {
    const migration = source("shop/migrations/0001_initial.py", "python", [
      "class Migration(migrations.Migration):", //                                                      1
      "    operations = [", //                                                                          2
      "        migrations.CreateModel(", //                                                              3
      "            name='Ghost',", //                                                                    4
      "            fields=[", //                                                                         5
      "                ('id', models.AutoField(primary_key=True)),", //                                  6
      "                ('email', models.EmailField(max_length=254)),", //                                7
      "                ('owner', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to='shop.owner')),", // 8
      "                (make_name(), models.TextField()),", //                                                               9
      "            ],", //                                                                               10
      "        ),", //                                                                                   11
      "        migrations.AddField(", //                                                                 12
      "            model_name='ghost',", //                                                              13
      "            name='nickname',", //                                                                 14
      "            field=models.CharField(max_length=40, null=True),", //                                15
      "        ),", //                                                                                   16
      "        migrations.RemoveField(model_name='ghost', name='old'),", //                              17
      "    ]",
    ]);
    const { fields, coverage } = run([migration]);
    expect(fields.map((f) => `${f.name} ${f.declaredType} ${f.line}`).sort()).toEqual(["email EmailField 7", "id AutoField 6", "nickname CharField 12", "owner ForeignKey 8"]);
    expect(new Set(fields.map((f) => f.store.toLowerCase())).size).toBe(1);
    expect(coverage.notUnderstood.map((n) => n.kind)).toEqual(["partly_read_schema_source"]);
  });
});

describe("stored fields: one entry for each field, whatever the sources", () => {
  const annotate = (table: string): string[] => ["# == Schema Information", "#", `# Table name: ${table}`, "#", "#  id    :integer          not null, primary key", "#  email :string           not null", "#"];

  it("a table that an annotate comment and schema.rb both declare lists each field once, and copies of the comment in a serializer and a factory are no table", () => {
    const model = source("app/models/patient.rb", "ruby", [...annotate("patients"), "class Patient < ApplicationRecord", "end"]);
    const serializer = source("app/serializers/patient_serializer.rb", "ruby", [...annotate("patients"), "class PatientSerializer < ActiveModel::Serializer", "end"]);
    const factory = source("spec/factories/patients.rb", "ruby", [...annotate("patients"), "FactoryBot.define do", "end"]);
    const rails = schema("db/schema.rb", ["ActiveRecord::Schema.define do", '  create_table "patients", force: :cascade do |t|', '    t.string "email", null: false', "  end", "end"]);
    const { fields, coverage } = run([model, serializer, factory, ingested(rails)], [rails]);
    expect(fields.map((f) => f.name).sort()).toEqual(["email", "id"]);
    expect(coverage.stores).toBe(1);
    expect(fields.flatMap((f) => f.locations.map((l) => l.file))).not.toContain("app/serializers/patient_serializer.rb");
  });

  it("a form object whose comment lists columns is no table, and is said as a skipped block", () => {
    const form = source("app/forms/signup_form.rb", "ruby", [...annotate("signups"), "class SignupForm", "  include ActiveModel::Model", "end"]);
    const { fields, coverage } = run([form]);
    expect(fields).toEqual([]);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.store}`)).toEqual(["partly_read_schema_source signups"]);
  });

  it("reads the markdown format of annotate", () => {
    const model = source("app/models/user.rb", "ruby", [
      "# == Schema Information", "#", "# Table name: `users`", "#", "# ### Columns", "#", "# Name                  | Type               | Attributes", "# --------------------- | ------------------ | -----------",
      "# **`id`**              | `bigint`           | `not null, primary key`", "# **`email`**           | `string`           | `not null`", "#", "class User < ApplicationRecord", "end",
    ]);
    const { fields, coverage } = run([model]);
    expect(fields.map((f) => `${f.store}.${f.name}`)).toEqual(["users.email", "users.id"]);
    expect(coverage.notUnderstood).toEqual([]);
  });

  it("a PHPDoc id beside a migration id is one field, with one text for the table, also when the model names its table", () => {
    const lease = source("app/Models/Lease.php", "php", ["<?php", "/**", " * @property int $id", " */", "class Lease extends Model", "{", "    protected $table = 'rental_leases';", "}"]);
    const tenant = source("app/Models/Tenant.php", "php", ["<?php", "/**", " * @property int $id", " */", "class Tenant extends Model", "{", "    protected $fillable = ['email'];", "}"]);
    const migrations = [
      schema("database/migrations/2024_01_01_leases.php", ["<?php", "Schema::create('rental_leases', function (Blueprint $table) {", "    $table->id();", "});"]),
      schema("database/migrations/2024_01_02_tenants.php", ["<?php", "Schema::create('tenants', function (Blueprint $table) {", "    $table->id();", "    $table->string('email');", "});"]),
    ];
    const { fields, coverage } = run([lease, tenant, ...migrations.map(ingested)], migrations);
    expect(fields.map((f) => `${f.store}.${f.name}`).sort()).toEqual(["Tenant.email", "Tenant.id", "rental_leases.id"]);
    expect(coverage.stores).toBe(2);
  });

  it("a skipped annotate block is said, unless another source gave its table fields or it lists no column", () => {
    const orphan = source("spec/factories/orphans.rb", "ruby", [...annotate("orphans"), "FactoryBot.define do", "end"]);
    const copy = source("spec/factories/patients.rb", "ruby", [...annotate("patients"), "FactoryBot.define do", "end"]);
    const model = source("app/models/patient.rb", "ruby", [...annotate("patients"), "class Patient < ApplicationRecord", "end"]);
    const bare = source("app/forms/signup.rb", "ruby", ["# Table name: signups", "class Signup", "end"]);
    const { coverage } = run([orphan, copy, model, bare]);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.store}`)).toEqual(["partly_read_schema_source orphans"]);
  });

  it("reads a Sequel model and a subclass of a known model outside a models folder", () => {
    const user = source("app/models/user.rb", "ruby", ["class User < ApplicationRecord", "end"]);
    const sub = source("app/admin/super_user.rb", "ruby", [...annotate("super_users"), "class SuperUser < User", "end"]);
    const lead = source("components/crm/lead.rb", "ruby", [...annotate("leads"), "class Lead < Sequel::Model(:leads)", "end"]);
    const { fields } = run([user, sub, lead]);
    expect(fields.map((f) => f.store).sort()).toEqual(["leads", "leads", "super_users", "super_users"]);
  });

  it("a DTO or configuration class with @property lines is no note", () => {
    const dto = source("app/Config/Mail.php", "php", ["<?php", "/**", " * @property string $host", " * @property int $port", " */", "class Mail { }"]);
    expect(run([dto]).coverage.notUnderstood).toEqual([]);
  });
});

describe("stored fields: the history of Django migrations", () => {
  const migration = (path: string, dependencies: string, operations: string[]): FileInfo =>
    source(path, "python", ["from django.db import migrations, models", "class Migration(migrations.Migration):", `    dependencies = [${dependencies}]`, "    operations = [", ...operations.map((o) => `        ${o},`), "    ]"]);

  it("replays each app in the order of its dependencies: a removed or renamed field and a deleted model are not listed as created", () => {
    const files = [
      migration("shop/migrations/0001_initial.py", "", ["migrations.CreateModel(name='Entity', fields=[('id', models.AutoField(primary_key=True)), ('old_key', models.CharField(max_length=5)), ('name', models.CharField(max_length=9))])", "migrations.CreateModel(name='Temp', fields=[('note', models.TextField())])"]),
      migration("shop/migrations/0002_cleanup.py", "('shop', '0001_initial')", ["migrations.RemoveField(model_name='entity', name='old_key')", "migrations.DeleteModel(name='Temp')"]),
      migration("shop/migrations/0003_rename.py", "('shop', '0002_cleanup')", ["migrations.RenameField(model_name='entity', old_name='name', new_name='title')", "migrations.AddField(model_name='entity', name='phone', field=models.CharField(max_length=20))"]),
      migration("blog/migrations/0001_initial.py", "", ["migrations.CreateModel(name='Entity', fields=[('id', models.AutoField(primary_key=True)), ('old_key', models.CharField(max_length=5))])"]),
    ];
    const { fields, coverage } = run(files);
    expect(fields.map((f) => `${f.file.split("/")[0]}:${f.name}`).sort()).toEqual(["blog:id", "blog:old_key", "shop:id", "shop:phone", "shop:title"]);
    expect(coverage.notUnderstood).toEqual([]);
  });

  it("a name that was removed in one app is still a field of another app", () => {
    const files = [
      migration("a/migrations/0001_initial.py", "", ["migrations.CreateModel(name='Thing', fields=[('x', models.TextField())])"]),
      migration("a/migrations/0002_drop.py", "('a', '0001_initial')", ["migrations.RemoveField(model_name='thing', name='x')"]),
      migration("b/migrations/0001_initial.py", "", ["migrations.CreateModel(name='Thing', fields=[('x', models.TextField())])"]),
    ];
    expect(run(files).fields.map((f) => f.file)).toEqual(["b/migrations/0001_initial.py"]);
  });

  it("says so when the order of the migrations of an app cannot be told", () => {
    const files = [
      migration("loose/migrations/initial_b.py", "", ["migrations.CreateModel(name='Gadget', fields=[('code', models.CharField(max_length=5))])"]),
      migration("loose/migrations/initial_a.py", "", ["migrations.RemoveField(model_name='gadget', name='code')"]),
    ];
    const { coverage } = run(files);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.style}`)).toEqual(["partly_read_schema_source django-migration"]);
  });
});

describe("stored fields: Entity Framework classes", () => {
  it("keeps a JsonIgnore property (a password hash is stored), drops NotMapped and computed properties, and does not merge a class of another namespace", () => {
    const sales = source("Domain/Sales/Customer.cs", "csharp", [
      "namespace Domain.Sales;", "public class Customer", "{", "    public int Id { get; set; }", "    [JsonIgnore]", "    public string PasswordHash { get; set; }", "    public string Label => Email;", "    public string Full { get { return Email + Id; } }", "    public string Email { get; set; }", "}",
    ]);
    const support = source("Domain/Support/Customer.cs", "csharp", ["namespace Domain.Support;", "public class Customer", "{", "    public int Id { get; set; }", "    public string TicketNote { get; set; }", "}"]);
    const context = source("Data/Db.cs", "csharp", ["using Domain.Sales;", "public class Db : DbContext", "{", "    public DbSet<Customer> Customers { get; set; }", "}"]);
    const { fields } = run([sales, support, context]);
    expect(fields.map((f) => `${f.file} ${f.name}`).sort()).toEqual(["Domain/Sales/Customer.cs Email", "Domain/Sales/Customer.cs Id", "Domain/Sales/Customer.cs PasswordHash"]);
  });

  it("reads a global using, a namespace above the context, and a using alias", () => {
    const domain = source("Domain/Customer.cs", "csharp", ["namespace Shop.Domain;", "public class Customer", "{", "    public string Email { get; set; }", "}"]);
    const api = source("Api/Customer.cs", "csharp", ["namespace Shop.Api;", "public class Customer", "{", "    public string Password { get; set; }", "}"]);
    const globals = source("Infra/GlobalUsings.cs", "csharp", ["global using Shop.Domain;"]);
    const context = source("Infra/Db.cs", "csharp", ["namespace Shop.Infra;", "public class Db : DbContext", "{", "    public DbSet<Customer> Customers { get; set; }", "}"]);
    expect(run([domain, api, globals, context]).fields.map((f) => f.name)).toEqual(["Email"]);

    const aliased = source("Infra/Db.cs", "csharp", ["using Entity = Shop.Domain.Customer;", "public class Db : DbContext", "{", "    public DbSet<Entity> Customers { get; set; }", "}"]);
    const result = run([domain, api, aliased]);
    expect(result.fields.map((f) => f.name)).toEqual(["Email"]);
    expect(result.coverage.notUnderstood).toEqual([]);

    const parent = source("Shop/Domain/Customer.cs", "csharp", ["namespace Shop;", "public class Customer", "{", "    public string Name { get; set; }", "}"]);
    const nested = source("Shop/Data/Db.cs", "csharp", ["namespace Shop.Data;", "public class Db : DbContext", "{", "    public DbSet<Customer> Customers { get; set; }", "}"]);
    expect(run([parent, api, nested]).fields.map((f) => f.name)).toEqual(["Name"]);
  });

  it("says so when a class name stands for two classes and the context does not tell which", () => {
    const a = source("A/Customer.cs", "csharp", ["namespace A;", "public class Customer", "{", "    public string X { get; set; }", "}"]);
    const b = source("B/Customer.cs", "csharp", ["namespace B;", "public class Customer", "{", "    public string Y { get; set; }", "}"]);
    const context = source("Data/Db.cs", "csharp", ["public class Db : DbContext", "{", "    public DbSet<Customer> Customers { get; set; }", "}"]);
    const { fields, coverage } = run([a, b, context]);
    expect(fields).toEqual([]);
    expect(coverage.notUnderstood.map((n) => n.kind)).toContain("partly_read_schema_source");
  });
});

describe("stored fields: the states", () => {
  it("never sets possible or not_personal, and never counts them as found", () => {
    const file = source("shop/models.py", "python", [
      "class Thing(models.Model):", //                                                      1
      "    email = models.EmailField()", //                                                  2
      "    count = models.IntegerField()", //                                                3
    ]);
    const { fields, coverage } = run([file]);
    expect(fields.map((f) => f.state)).toEqual(["unknown", "personal"]);
    expect(coverage).toMatchObject({ fields: 2, personal: 1, unknown: 1, possible: 0, notPersonal: 0 });
  });

  it("an unknown field carries no types, no reasons and no rule ids", () => {
    const file = source("shop/models.py", "python", ["class Thing(models.Model):", "    count = models.IntegerField()"]);
    const [field] = run([file]).fields;
    expect(field.state).toBe("unknown");
    expect(field.types).toEqual([]);
    expect(field.reasons).toEqual([]);
    expect(field.producedByRules).toBeUndefined();
  });

  it("a name the detection does not match on a line it matched for another reason stays unknown", () => {
    const file = source("shop/models.py", "python", [
      "class Thing(models.Model):", //                                                      1
      "    status = models.CharField(max_length=10, help_text='email status')", //           2
    ]);
    const [field] = run([file]).fields;
    expect(field.name).toBe("status");
    expect(field.state).toBe("unknown");
  });
});

describe("stored fields: Go tags of any type, Django companions", () => {
  it("Go: a db tag makes a column of any Go type; a json-only struct and a relation tag are no columns", () => {
    const file = source("models/audit.go", "go", [
      "type Entry struct {", //                                                              1
      '    ID      string  `json:"id" db:"id"`', //                                         2
      '    Payload JSONMap `json:"payload" db:"payload"`', //                              3
      '    Owner   NullStr `json:"owner" db:"owner"`', //                                   4
      '    Items   []Item  `json:"-" has_many:"items"`', //                                5
      '    Skip    JSONMap `json:"skip" db:"-"`', //                                         6
      "}", //                                                                               7
      "type Shape struct {", //                                                             8
      '    Name string `json:"name"`', //                                                   9
      "}", //                                                                               10
    ]);
    const { fields } = run([file]);
    expect(fields.map((f) => `${f.store}.${f.name}`)).toEqual(["Entry.id", "Entry.owner", "Entry.payload"]);
  });

  it("Django: the user_id line below a foreign key counts for the key; a many-to-many with through is no field", () => {
    const file = source("shop/models.py", "python", [
      "class Order(models.Model):", //                                                       1
      "    user: models.ForeignKey[User] = models.ForeignKey(", //                           2
      "        User, models.SET_NULL, null=True", //                                          3
      "    )", //                                                                             4
      "    user_id: int", //                                                                  5
      "    tags = models.ManyToManyField(Tag, through='OrderTag')", //                        6
      "    note = models.TextField()", //                                                     7
    ]);
    const { fields } = run([file]);
    expect(fields.map((f) => `${f.name}:${f.state}`)).toEqual(["note:unknown", "user:personal"]);
  });
});

describe("stored fields: the concept catalog is unchanged", () => {
  it("the all-types read returns the concept catalog's candidates, plus candidates marked allTypesOnly", () => {
    const files = [
      source("shop/models.py", "python", [
        "class Customer(models.Model):",
        "    contact_email = models.EmailField()",
        "    visits = models.IntegerField()",
        "    shop = models.ForeignKey(Shop, on_delete=models.CASCADE)",
      ]),
      source("src/person.entity.ts", "typescript", [
        "@Entity('people')",
        "export class Person {",
        "  @Column()",
        "  email: string;",
        "  @Column({ type: 'int' })",
        "  loginCount: number;",
        "}",
      ]),
      source("src/main/java/demo/Pet.java", "java", [
        "@Entity",
        "public class Pet {",
        "    private String name;",
        "    private LocalDate birthDate;",
        "}",
      ]),
      source("internal/profile.go", "go", ["type Profile struct {", '\tEmail string `db:"email"`', '\tAge int `db:"age"`', "}"]),
    ];
    const schemaFiles = [
      schema("prisma/schema.prisma", ["model A {", "  email String", "  n Int", "}"]),
      schema("db/schema.sql", ["CREATE TABLE t (", "  email text,", "  n integer", ");"]),
      schema("db/schema.rb", ['create_table "u" do |t|', '  t.string "email"', '  t.integer "n"', "end"]),
    ];
    const strip = <T extends { style?: string; references?: string; allTypesOnly?: true; property?: string }>(candidates: T[]): Omit<T, "style" | "references" | "allTypesOnly" | "property">[] =>
      candidates.map(({ style: _style, references: _references, allTypesOnly: _only, property: _property, ...rest }) => rest);
    const concept = collectColumnFacts(files, schemaFiles).candidates;
    const all = collectStoredColumnCandidates(files, schemaFiles).candidates;
    expect(strip(all.filter((candidate) => !candidate.allTypesOnly))).toEqual(strip(concept));
    expect(all.length).toBeGreaterThan(concept.length);
    expect(all.filter((candidate) => candidate.allTypesOnly).map((c) => c.column).sort()).toEqual(
      ["age", "birthDate", "loginCount", "n", "n", "n", "shop", "visits"].sort(),
    );
  });
});

describe("declaration details", () => {
  it("cuts a multi-line decorator, a multi-line call and a call chain out of the file", () => {
    const text = [
      "class A {", //                         1
      "  /** doc */", //                      2
      "  @Column({", //                        3
      "    type: 'varchar',", //               4
      "    length: 12,", //                    5
      "  })", //                               6
      "  name: string;", //                    7
      "  other: string;", //                   8
      "}", //                                  9
    ];
    const block = declarationBlock(text, 7);
    expect(block.start).toBe(3);
    expect(block.end).toBe(7);
    const chain = ["table.integer('user_id')", "  .references('id')", "  .inTable('users');", "table.string('x');"];
    expect(declarationBlock(chain, 1).end).toBe(3);
  });

  it("does not take the previous member for an annotation", () => {
    const text = ["foo() {", "  bar();", "}", "name: string;"];
    expect(declarationBlock(text, 4)).toMatchObject({ start: 4, end: 4 });
  });

  it("uses the default of the schema style when the declaration is silent", () => {
    expect(declaredNullable("name = models.CharField()", "django-model")).toBe(false);
    expect(declaredNullable("nickname text", "sql-ddl")).toBe(true);
    expect(declaredNullable("Email string", "go-struct")).toBeUndefined();
  });
});
