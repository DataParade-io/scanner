import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

/**
 * Cases in styles that no earlier rule fixture or spec used, written before the third version of the
 * declared-field shapes (2026-12-22). Each row is one file: `declared` holds a field of the concept,
 * `other` holds the same word in another meaning, in the same style where one exists.
 */
const PHONE = "pd:TelephoneNumber";
const USER = "pd:Username";
const SECRET = "pd:SecretText";

type Row = { name: string; file: string; concept: string; declared: string; other: string };

const ids = (filePath: string, content: string): Set<string> =>
  new Set(matchPiiSignalsInFile({ filePath, content }).map((hit) => hit.id));

const rows: Row[] = [
  { name: "thrift", file: "idl/user.thrift", concept: PHONE, declared: "  3: optional string mobile,", other: "  4: optional bool mobile," },
  { name: "elm record", file: "src/User.elm", concept: PHONE, declared: "    , mobile : String", other: "    , mobile : Bool" },
  { name: "slick", file: "app/User.scala", concept: PHONE, declared: '  def mobile = column[String]("mobile")', other: "  def mobile = Layout.isMobile(ctx)" },
  { name: "haskell persistent", file: "src/Model.hs", concept: PHONE, declared: "User\n    name Text\n    Mobile Text\n", other: "User\n    name Text\n    Mobile Bool\n" },
  { name: "room", file: "app/User.kt", concept: PHONE, declared: '    @ColumnInfo(name = "mobile") val mobile: String', other: "    val mobileLayout = Layout.Mobile" },
  { name: "rails add_column login", file: "db/migrate/1_add_login.rb", concept: USER, declared: "    add_column :users, :login, :string", other: '    redirect_to "login"' },
  { name: "objective-c property", file: "App/User.h", concept: PHONE, declared: "@property (nonatomic, copy) NSString *mobile;", other: "@property (nonatomic, assign) BOOL mobile;" },
  { name: "drift column", file: "lib/db.dart", concept: PHONE, declared: "  TextColumn get mobile => text().nullable()();", other: "  BoolColumn get mobile => boolean()();" },
  { name: "typebox", file: "src/schema.ts", concept: PHONE, declared: "  mobile: Type.String(),", other: "  mobile: Type.Boolean()," },
  { name: "cql", file: "db/users.cql", concept: PHONE, declared: "    mobile text,", other: "    mobile boolean," },
  { name: "ent field", file: "ent/schema/user.go", concept: PHONE, declared: '\t\tfield.String("mobile").Optional(),', other: '\t\tfield.Bool("mobile").Default(false),' },
  { name: "ent login", file: "ent/schema/user.go", concept: USER, declared: '\t\tfield.String("login").Unique(),', other: '\t\tfield.Bool("login").Default(false),' },
  { name: "sequelize-typescript", file: "src/user.model.ts", concept: PHONE, declared: "  @Column(DataType.STRING) mobile!: string;", other: "  @Column(DataType.BOOLEAN) mobile!: boolean;" },
  { name: "eloquent fillable list", file: "app/Models/User.php", concept: PHONE, declared: "    protected $fillable = ['name', 'mobile'];", other: "    protected $breakpoints = ['mobile', 'tablet'];" },
  { name: "yaml type on next line", file: "api/openapi.yaml", concept: PHONE, declared: "        mobile:\n          type: string\n", other: "        mobile:\n          columns: 1\n" },
  { name: "datomic", file: "resources/schema.edn", concept: PHONE, declared: "{:db/ident :user/mobile :db/valueType :db.type/string}", other: "{:db/ident :user/mobile :db/valueType :db.type/boolean}" },
  { name: "secret column of a second factor", file: "db/users.sql", concept: SECRET, declared: "CREATE TABLE user_second_factors (\n  user_id int,\n  secret text\n);\n", other: "CREATE TABLE oauth_clients (\n  client_id text,\n  secret text\n);\n" },
  { name: "authenticator secret name", file: "app/models.py", concept: SECRET, declared: "    authenticator_secret = Column(String(32))", other: "    client_secret = Column(String(32))" },
  { name: "quoted sql", file: "db/users.sql", concept: PHONE, declared: '  "mobile" character varying(20),', other: '  "mobile" boolean,' },
];

const negativesOnly: Array<[string, string, string, string]> = [
  ["css media", "src/app.css", PHONE, "@media (max-width: 600px) { .mobile { display: none; } }"],
  ["user agent test", "src/ua.ts", PHONE, "const isMobile = /Mobi/.test(navigator.userAgent);"],
  ["laravel route", "routes/web.php", USER, "Route::get('login', [AuthController::class, 'show'])->name('login');"],
  ["html class", "src/index.html", USER, '<button class="login-btn">Sign in</button>'],
  ["openpyxl cell", "scripts/x.py", PHONE, 'ws.cell(row=1, column=2).value = "x"'],
  ["symbol value", "app/a.rb", PHONE, "device_type: :mobile"],
  ["react state", "src/a.tsx", USER, "const [login, setLogin] = useState(false);"],
  ["react route", "src/a.tsx", USER, '<Route path="/login" element={<Login />} />'],
  ["django reverse", "app/a.py", USER, 'login_url = reverse("login")'],
  ["arrow handler", "src/a.ts", USER, 'export default { login: () => router.push("/session") };'],
  ["react hook", "src/a.ts", USER, "const login = useCallback(() => setOpen(true), []);"],
  ["webhook secret in a model", "app/a.rb", SECRET, "class WebhookEndpoint < ApplicationRecord\n  t.string :secret\nend\n"],
];

describe("blind cases: a declared field", () => {
  it.each(rows.map((r) => [r.name, r] as const))("%s", (_n, row) => {
    expect([row.declared, ids(row.file, row.declared).has(row.concept)]).toEqual([row.declared, true]);
  });
});

describe("blind cases: the same word in another meaning", () => {
  it.each(rows.map((r) => [r.name, r] as const))("%s", (_n, row) => {
    expect([row.other, ids(row.file, row.other).has(row.concept)]).toEqual([row.other, false]);
  });
  it.each(negativesOnly)("%s", (_n, file, concept, content) => {
    expect([content, ids(file, content).has(concept)]).toEqual([content, false]);
  });
});
