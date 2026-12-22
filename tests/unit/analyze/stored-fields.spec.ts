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
  return { fields: storedFields, coverage };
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
      "people.email varchar 254 notnull classified",
      "people.id uuid - notnull unclassified",
      "people.loginCount int - null unclassified",
      "people.team_id relation - notnull ->Team unclassified",
    ]);
    const email = fields[0];
    expect(email.validators).toEqual(["IsEmail"]);
    expect(email.docComment).toBe(true);
    expect(email.classification).toEqual([{ type: "pd:EmailAddress", supportedBy: ["name"], ruleId: expect.any(String) }]);
    expect(fields[1].docComment).toBe(false);
    expect(coverage).toMatchObject({ stores: 1, fields: 4, classified: 1, storesWithNoClassifiedField: 0 });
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
      "accounts.createdAt DateTime - notnull unclassified",
      "accounts.email String 254 notnull classified",
      "accounts.id Int - notnull unclassified",
      "accounts.nickname String - null unclassified",
      "accounts.ownerId Int - notnull ->Owner classified",
      "accounts.role Role - notnull unclassified",
      "Owner.id Int - notnull unclassified",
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
      "Customer.contact_email CharField 120 null classified",
      "Customer.shop ForeignKey - notnull ->Shop unclassified",
      "Customer.tags ManyToManyField - notnull ->Tag unclassified",
      "Customer.visits IntegerField - notnull unclassified",
    ]);
    expect(fields[0].validators).toEqual(["validate_email", "MinLengthValidator"]);
    expect(fields[1].docComment).toBe(true);
  });

  it("Rails: schema dump and migrations are read; an annotate comment is not understood", () => {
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
      "users.account_id references - null ->account unclassified",
      "users.created_at datetime - notnull unclassified",
      "users.email string 254 notnull classified",
      "users.login_count integer - null unclassified",
      "users.nickname string - null unclassified",
      "users.team_id bigint - null unclassified",
    ]);
    expect(coverage.notUnderstood).toEqual([
      expect.objectContaining({ kind: "unread_schema_source", style: "rails-annotate-comment", file: "app/models/invoice.rb", store: "invoices" }),
    ]);
  });

  it("Laravel: migration columns of every type, a nullable, a constrained key; PHPDoc @property is not understood", () => {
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
      "orders.customer_email string 191 null classified",
      "orders.total decimal - notnull unclassified",
      "orders.user_id foreignId - notnull ->users classified",
    ]);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.style} ${n.file}`)).toEqual([
      "unread_schema_source phpdoc-property-comment app/Models/Invoice.php",
    ]);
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
      "members.created_by string 24 null ->users unclassified",
      "members.email string 191 notnull classified",
      "members.id string 24 notnull unclassified",
      "members.visits integer - notnull unclassified",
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
      "Profile.account_id uuid.UUID - ? ->Account classified",
      "Profile.deleted_at time.Time - null unclassified",
      "Profile.email string - ? classified",
      "Profile.id uuid.UUID - ? unclassified",
      "Profile.login_count int - ? unclassified",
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
      "pets.birthDate LocalDate - null classified",
      "pets.id Long - notnull unclassified",
      "pets.name String 80 notnull unclassified",
      "pets.owner_id Owner - null ->Owner unclassified",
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
      "AuditBase.created_at Instant - null unclassified",
      "AuditBase.created_by String 50 null unclassified",
      "group_item.group_id relation - null unclassified",
      "group_item.item_id relation - null unclassified",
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
      "accounts.age integer - null unclassified",
      // The detection does not read .sql files, so no field of one is classified, whatever its name.
      "accounts.email varchar 254 notnull unclassified",
      "accounts.id integer - notnull unclassified",
      "accounts.nickname text - null unclassified",
      "accounts.owner_id integer - null ->owners unclassified",
      "accounts.team_id integer - null ->teams unclassified",
    ]);
    expect(fields.find((f) => f.name === "age")?.validators).toEqual(["check"]);
    expect(fields.find((f) => f.name === "email")?.docComment).toBe(true);
    expect(coverage.notUnderstood).toEqual([expect.objectContaining({ kind: "table_without_fields", store: "audit_log", file: "db/schema.sql", line: 11 })]);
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

  it("lists a Django migration, an Entity Framework context and a migration table object", () => {
    const django = source("shop/migrations/0001_initial.py", "python", [
      "class Migration(migrations.Migration):", //                                          1
      "    operations = [migrations.CreateModel(name='Thing', fields=[])]", //                2
    ]);
    const ef = source("Data/ShopContext.cs", "csharp", [
      "public class ShopContext : DbContext", //                                            1
      "{", //                                                                                2
      "    public DbSet<Order> Orders { get; set; }", //                                     3
      "}", //                                                                                4
    ]);
    const sequelize = source("migrations/20240101-create-widgets.js", "javascript", [
      "module.exports = { up: (queryInterface, Sequelize) => queryInterface.createTable('widgets', { id: { type: Sequelize.INTEGER } }) };", // 1
    ]);
    const { coverage } = run([django, ef, sequelize]);
    expect(coverage.fields).toBe(0);
    expect(coverage.notUnderstood.map((n) => `${n.style} ${n.file}`).sort()).toEqual([
      "django-migration shop/migrations/0001_initial.py",
      "ef-core-entity Data/ShopContext.cs",
      "migration-table-object migrations/20240101-create-widgets.js",
    ]);
  });

  it("does not list a Django migration whose model was read from its models file", () => {
    const models = source("shop/models.py", "python", ["class Thing(models.Model):", "    label = models.CharField(max_length=10)"]);
    const migration = source("shop/migrations/0001_initial.py", "python", [
      "class Migration(migrations.Migration):", //                                         1
      "    operations = [migrations.CreateModel(name='Thing', fields=[]), migrations.CreateModel(name='Other', fields=[])]", // 2
    ]);
    const { coverage } = run([models, migration]);
    expect(coverage.notUnderstood.map((n) => `${n.kind} ${n.store}`)).toEqual(["unread_schema_source Other"]);
    const covered = run([models, source("shop/migrations/0002_label.py", "python", ["migrations.AddField(model_name='thing', name='x', field=f)"])]);
    expect(covered.coverage.notUnderstood).toEqual([]);
  });

  it("lists a data store with no readable schema when the scan has no field at all", () => {
    const { coverage } = run([], [], [{ id: "c1", name: "Main database", type: "asset", subType: "database" }]);
    expect(coverage).toMatchObject({ stores: 0, fields: 0, dataStoreComponents: 1 });
    expect(coverage.notUnderstood).toEqual([expect.objectContaining({ kind: "store_without_schema", store: "Main database" })]);
  });
});

describe("stored fields: the states", () => {
  it("never sets candidate or not_personal, and never counts them as found", () => {
    const file = source("shop/models.py", "python", [
      "class Thing(models.Model):", //                                                      1
      "    email = models.EmailField()", //                                                  2
      "    count = models.IntegerField()", //                                                3
    ]);
    const { fields, coverage } = run([file]);
    expect(fields.map((f) => f.state)).toEqual(["unclassified", "classified"]);
    expect(coverage).toMatchObject({ fields: 2, classified: 1, unclassified: 1, candidate: 0, notPersonal: 0 });
  });

  it("an unclassified field carries no classification and no rule ids", () => {
    const file = source("shop/models.py", "python", ["class Thing(models.Model):", "    count = models.IntegerField()"]);
    const [field] = run([file]).fields;
    expect(field.state).toBe("unclassified");
    expect(field.classification).toBeUndefined();
    expect(field.producedByRules).toBeUndefined();
  });

  it("a name the detection does not match on a line it matched for another reason stays unclassified", () => {
    const file = source("shop/models.py", "python", [
      "class Thing(models.Model):", //                                                      1
      "    status = models.CharField(max_length=10, help_text='email status')", //           2
    ]);
    const [field] = run([file]).fields;
    expect(field.name).toBe("status");
    expect(field.state).toBe("unclassified");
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
    expect(fields.map((f) => `${f.name}:${f.state}`)).toEqual(["note:unclassified", "user:classified"]);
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
