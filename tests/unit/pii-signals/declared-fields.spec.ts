import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

/**
 * A bare short word (mobile, cell, tel, login, Ein, Tin, Nin, Swift, secret) is personal data when it
 * is the name of a declared field: a quoted or symbol name in a declaration call, a bare list entry,
 * a documented property, a typed key. It is not when it is prose, a style, a component prop or a value.
 * Each row has a line that declares the field and a line with the same word in another meaning.
 * The first block lists the shapes a review found; the second block is written for frameworks that are
 * not in that list, before the rules were generalised (false-alarm round, follow-up 2026-12-22).
 */

const PHONE = "pd:TelephoneNumber";
const USER = "pd:Username";
const TAX = "dpx:TaxIdentificationNumber";
const SSN = "dpx:SocialSecurityNumber";
const FIN = "pd:FinancialAccountNumber";
const SECRET = "pd:SecretText";

type Row = { name: string; concept: string; declared: string; other: string; file?: string };

const ids = (content: string, filePath = "src/app/model.txt"): Set<string> =>
  new Set(matchPiiSignalsInFile({ filePath, content }).map((hit) => hit.id));

const listed: Row[] = [
  { name: "rails t.string", concept: PHONE, declared: 't.string "mobile"', other: '<div class="mobile">' },
  { name: "laravel blueprint", concept: PHONE, declared: "$table->string('mobile', 20);", other: "$this->assertSame('mobile', $device);" },
  { name: "fillable entry", concept: PHONE, declared: "        'mobile',", other: 'const sizes = ["mobile", "tablet"];' },
  { name: "phpdoc property", concept: PHONE, declared: " * @property string $mobile", other: " * @property bool $mobile" },
  { name: "postgres type", concept: PHONE, declared: "  mobile character varying(255),", other: "  mobile boolean DEFAULT false," },
  { name: "json type key", concept: PHONE, declared: "mobile: {type: 'string'},", other: "mobile: { columns: 1 }," },
  { name: "sequelize", concept: PHONE, declared: "mobile: { type: DataTypes.STRING },", other: "mobile: { type: DataTypes.BOOLEAN }," },
  { name: "typeorm decorator", concept: PHONE, declared: "@Column() mobile: string;", other: "@Prop() mobile: boolean;" },
  { name: "jpa column name", concept: PHONE, declared: '@Column(name = "mobile")', other: 'el.classList.add("mobile");' },
  { name: "kotlin val", concept: PHONE, declared: "val mobile: String?", other: "val mobile = isMobile(ua)" },
  { name: "pydantic optional", concept: PHONE, declared: "mobile: Optional[str]", other: "mobile: Optional[bool]" },
  { name: "zod", concept: PHONE, declared: "mobile: z.string(),", other: "mobile: z.boolean()," },
  { name: "absinthe field", concept: PHONE, declared: "field :mobile, :string", other: "scope :mobile, -> { where(kind: 1) }" },
  { name: "person member cell", concept: PHONE, declared: "sendSms(guardian.cell, body)", other: "const w = sheet.cell.width;" },
  { name: "rails login", concept: USER, declared: 't.string "login"', other: 'redirect_to "login"' },
  { name: "rails t.column login", concept: USER, declared: 't.column "login", :string', other: 'render "login"' },
  { name: "laravel login", concept: USER, declared: "$table->string('login');", other: "return redirect()->route('login');" },
  { name: "phpdoc login", concept: USER, declared: " * @property string $login", other: " * @see the login page" },
  { name: "prisma login", concept: USER, declared: "  login String", other: "  login Boolean" },
  { name: "sql login", concept: USER, declared: "  login character varying(50) NOT NULL,", other: "  login_attempts integer," },
  { name: "csharp Ein", concept: TAX, declared: "public string Ein { get; set; }", other: "// Ein Haus am See" },
  { name: "csharp Tin", concept: TAX, declared: "public string Tin { get; set; }", other: "export type Handler<TIn, TOut> = (i: TIn) => TOut;" },
  { name: "csharp Nin", concept: SSN, declared: "public string Nin { get; set; }", other: "db.users.find({ role: { $nin: ['guest'] } })" },
  { name: "csharp Swift", concept: FIN, declared: "public string Swift { get; set; }", other: "label: 'Swift'," },
  { name: "go Tin", concept: TAX, declared: "\tTin string `json:\"tin\"`", other: "func Map[TIn any](x TIn) {}" },
];

const unlisted: Row[] = [
  { name: "ecto migration", concept: PHONE, declared: "      add :mobile, :string", other: "render(conn, :mobile)" },
  { name: "protobuf", concept: PHONE, declared: "  string mobile = 3;", other: "  bool mobile = 4;" },
  { name: "graphql sdl", concept: PHONE, declared: "  mobile: String!", other: "  mobile: Boolean!" },
  { name: "rust struct", concept: PHONE, declared: "    pub mobile: String,", other: "    pub mobile: bool," },
  { name: "swift var", concept: PHONE, declared: "    var mobile: String", other: "    var mobile: Bool = false" },
  { name: "dart final", concept: PHONE, declared: "  final String mobile;", other: "  final bool mobile;" },
  { name: "kotlin exposed", concept: PHONE, declared: '    val mobile = varchar("mobile", 20)', other: '    val flag = bool("mobile_view")' },
  { name: "gorm tag", concept: PHONE, declared: '\tMobile string `gorm:"column:mobile"`', other: '\tMobile bool `gorm:"-"`' },
  { name: "pydantic default", concept: PHONE, declared: "    mobile: str | None = None", other: "    mobile: bool = False" },
  { name: "csharp ef", concept: PHONE, declared: "public string Mobile { get; set; }", other: "public bool Mobile { get; set; }" },
  { name: "sql alter", concept: PHONE, declared: "ALTER TABLE users ADD COLUMN mobile VARCHAR(20);", other: "ALTER TABLE users ADD COLUMN is_mobile BOOLEAN;" },
  { name: "avro field", concept: PHONE, declared: '{"name": "mobile", "type": "string"},', other: '{"name": "mobile", "type": "boolean"},' },
  { name: "hibernate xml", concept: PHONE, declared: '<property name="mobile" type="string"/>', other: '<property name="mobile" type="boolean"/>' },
  { name: "mongoose", concept: PHONE, declared: "  mobile: { type: String, required: true },", other: "  mobile: { type: Boolean, default: false }," },
  { name: "knex migration", concept: USER, declared: "    table.string('login').notNullable();", other: "    app.get('login', showLogin);" },
  { name: "ecto login", concept: USER, declared: "    field :login, :string", other: "    live \"/login\", LoginLive" },
  { name: "gorm login", concept: USER, declared: '\tLogin string `gorm:"uniqueIndex"`', other: '\tLogin bool `gorm:"-"`' },
];

/** Other meanings the measurement on open-source repositories found (the same word, not a field). */
const otherMeanings: Array<[string, string]> = [
  [PHONE, "if (fm.UA.IE || fm.UA.Mobile) {"],
  [PHONE, '["com.ebay.mobile", "source", "Shopping", "Paid Shopping"],'],
  [PHONE, "inputType.value = INPUT_TYPES.TEL;"],
  [PHONE, "function splitLabels(cell: string): Label[] {"],
  [PHONE, "const clean = (cell: string) => cell.trim();"],
  [PHONE, "</TableImpl.Cell>"],
  [PHONE, "if (args.Cell.RowData.Value != null) {"],
  [USER, "'login',"],
  [USER, 'const loginPath = "/login";'],
  [PHONE, '<nav class="flex sm:hidden px-4" aria-label="Mobile Top">'],
  [PHONE, "// But if it's mobile view, only one layout is supported, the 'mobile' one"],
  [USER, "$this->middleware('guest', ['only' => ['getLogin', 'login']]);"],
  [USER, "export const login = async ({ email }) => {"],
  [USER, "login: function (form, event) {"],
  [SECRET, "class LastfmAuthenticator\n{\n    private readonly string $secret;\n}"],
];

describe("the same word in another meaning", () => {
  it.each(otherMeanings)("%s is not reported for %s", (concept, line) => {
    expect([line, ids(line).has(concept)]).toEqual([line, false]);
  });
  it("a constructor parameter that declares a field is still a field", () => {
    for (const line of ["class User(val mobile: String, val name: String)", "constructor(private mobile: string) {}"]) {
      expect([line, ids(line).has(PHONE)]).toEqual([line, true]);
    }
  });
  it("a secret column far from a two-factor word is not secret text", () => {
    const content = ['create_table "webhooks" do |t|', '  t.string "secret"', "end", ...Array(30).fill("# filler"), 't.string "otp_secret"'].join("\n");
    expect(matchPiiSignalsInFile({ filePath: "db/schema.rb", content }).filter((h) => h.id === SECRET).map((h) => h.evidence.startLine)).toEqual([34]);
  });
});

describe.each([
  ["shapes a review found", listed],
  ["shapes of other frameworks", unlisted],
])("declared field: %s", (_label, rows) => {
  it.each(rows.map((r) => [r.name, r] as const))("%s: declared", (_n, row) => {
    expect([row.declared, [...ids(row.declared, row.file)].includes(row.concept)]).toEqual([row.declared, true]);
  });
  it.each(rows.map((r) => [r.name, r] as const))("%s: other meaning", (_n, row) => {
    expect([row.other, [...ids(row.other, row.file)].includes(row.concept)]).toEqual([row.other, false]);
  });
});

describe("a bare secret is read inside a block that names a second factor", () => {
  const secretLines = (filePath: string, content: string): number[] =>
    matchPiiSignalsInFile({ filePath, content }).filter((h) => h.id === SECRET).map((h) => h.evidence.startLine);
  it.each([
    ["django model", "app/models.py", "class OtpDevice(models.Model):\n    secret = models.CharField(max_length=64)\n", [2]],
    ["rails table", "db/schema.rb", 'create_table "user_second_factors" do |t|\n  t.integer "user_id"\n  t.string "secret"\nend\n', [3]],
    ["c# class", "src/SecondFactor.cs", "public class SecondFactor {\n  public string Secret { get; set; }\n}\n", [2]],
    ["backtick sql", "db/a.sql", "CREATE TABLE mfa_factors (\n  user_id int,\n  `secret` varchar(64)\n);\n", [3]],
    ["rails table named authenticator apps", "db/schema.rb", 'create_table "authenticator_apps" do |t|\n  t.string "secret"\nend\n', [2]],
    ["go struct", "models/factor.go", 'type TotpFactor struct {\n\tSecret string `json:"secret"`\n}\n', [2]],
    ["rust struct", "src/factor.rs", "pub struct TotpFactor {\n    pub secret: String,\n}\n", [2]],
  ])("%s", (_n, file, content, lines) => {
    expect(secretLines(file, content)).toEqual(lines);
  });
  it.each([
    ["a webhook table after a two-factor column", 't.boolean "two_factor_enabled"\nend\n\ncreate_table "webhooks" do |t|\n  t.string "url"\n  t.string "secret"\nend\n'],
    ["an oauth table before an mfa table", 'create_table "oauth_applications" do |t|\n  t.string "secret"\nend\n\ncreate_table "mfa_methods" do |t|\n'],
    ["a class after a two-factor class", "class OtpDevice:\n    pass\nclass Webhook(models.Model):\n    secret = models.CharField(max_length=64)\n"],
    ["a config struct near an mfa config", "type MFAConfiguration struct {\n\tEnabled bool\n}\n\ntype JWTConfiguration struct {\n\tSecret string `json:\"secret\"`\n}\n"],
  ])("not %s", (_n, content) => {
    expect(secretLines("db/schema.rb", content)).toEqual([]);
  });
});

describe("a factor secret of a person", () => {
  it("is secret text when named for a factor", () => {
    for (const line of ["user.totp_secret = ROTP::Base32.random", "mfa_secret: string;", "const twoFactorSecret = user.twoFactorSecret;"]) {
      expect([line, ids(line).has(SECRET)]).toEqual([line, true]);
    }
  });
  it("is secret text for a bare secret column in a factor table of users", () => {
    const content = "create_table :user_two_factors do |t|\n  t.integer :user_id\n  t.string :secret\nend\n";
    expect(ids(content).has(SECRET)).toBe(true);
  });
  it("is not secret text for an application, signing or webhook secret", () => {
    for (const content of [
      "const secret = process.env.JWT_SECRET;",
      "create_table :webhooks do |t|\n  t.integer :user_id\n  t.string :secret\nend\n",
      "return computeWebhookSignature(timestamp, body, secret);",
      "client_secret = settings.OAUTH_CLIENT_SECRET",
    ]) {
      expect([content, ids(content).has(SECRET)]).toEqual([content, false]);
    }
  });
});

describe("a Django migration names a field as a string", () => {
  const found = (content: string, concept: string): boolean =>
    matchPiiSignalsInFile({ filePath: "app/migrations/0002_x.py", content }).some((hit) => hit.id === concept);
  it.each([
    ["create model tuple", "        ('mobile', models.CharField(max_length=20)),", PHONE],
    ["add field", "        migrations.AddField(model_name='member', name='cell', field=models.CharField(max_length=15)),", PHONE],
    ["login tuple", "        ('login', models.CharField(max_length=64, unique=True)),", USER],
    ["phone field", "        ('tel', phonenumber_field.modelfields.PhoneNumberField(max_length=128)),", PHONE],
  ])("%s", (_n, line, concept) => {
    expect(found(line, concept)).toBe(true);
  });
  it.each([
    ["boolean tuple", "        ('mobile', models.BooleanField(default=False)),", PHONE],
    ["boolean add field", "        migrations.AddField(model_name='layout', name='mobile', field=models.BooleanField()),", PHONE],
    ["integer login count", "        ('login', models.IntegerField(default=0)),", USER],
  ])("not %s", (_n, line, concept) => {
    expect(found(line, concept)).toBe(false);
  });
});
