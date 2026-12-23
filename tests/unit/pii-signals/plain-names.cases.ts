/**
 * Cases for the plainly named stored fields (2026-12-23), written before the rules. A positive is a
 * declared field whose name says its type; a look-alike is the same word in another meaning, in the same
 * style where one exists. A short word (state, code, token, ip, name, country) is a positive only with
 * the company it keeps: the other fields of the same table, or the name of the table.
 */
export const IP = "pd:IPAddress";
export const PASSWORD = "pd:Password";
export const ACCESS = "dpx:AccessToken";
export const SESSION = "dpx:SessionToken";
export const POSTAL = "pd:PostalCode";
export const REGION = "pd:Region";
export const STREET = "pd:Street";
export const LOCATION = "pd:Location";
export const BIRTH = "pd:BirthDate";
export const NAME = "pd:Name";
export const TRACKING = "pd:Tracking";

export type Group = "network address" | "password hash" | "token" | "postal address part" | "location" | "birth date" | "role name" | "click id";

export const GROUP_CONCEPTS: Record<Group, string[]> = {
  "network address": [IP],
  "password hash": [PASSWORD],
  token: [ACCESS, SESSION],
  "postal address part": [POSTAL, REGION, STREET],
  location: [LOCATION, REGION],
  "birth date": [BIRTH],
  "role name": [NAME],
  "click id": [TRACKING],
};

export type Positive = { group: Group; name: string; file: string; concept: string; code: string };
export type LookAlike = { group: Group; name: string; file: string; code: string };

const p = (group: Group, name: string, file: string, concept: string, code: string): Positive => ({ group, name, file, concept, code });
const n = (group: Group, name: string, file: string, code: string): LookAlike => ({ group, name, file, code });

export const positives: Positive[] = [
  // network address
  p("network address", "rails schema", "db/schema.rb", IP, 'create_table "users" do |t|\n  t.string "email"\n  t.string "last_sign_in_ip"\nend\n'),
  p("network address", "rails annotate", "app/models/user.rb", IP, "# == Schema Information\n#\n#  email                :string\n#  current_sign_in_ip   :string\n"),
  p("network address", "django", "app/models.py", IP, "class LoginEvent(models.Model):\n    user = models.ForeignKey(User)\n    ip_address = models.GenericIPAddressField(null=True)\n"),
  p("network address", "sqlalchemy bare ip", "app/models.py", IP, "class UserSession(Base):\n    user_id = Column(Integer)\n    ip = Column(String(45))\n    user_agent = Column(String)\n"),
  p("network address", "go struct tag", "internal/models/audit.go", IP, 'type AuditLogEntry struct {\n\tID uuid.UUID `db:"id"`\n\tIPAddress string `json:"ip_address" db:"ip_address"`\n}\n'),
  p("network address", "prisma bare ip", "prisma/schema.prisma", IP, "model Visit {\n  id        String @id\n  sessionId String\n  ip        String?\n  country   String?\n}\n"),
  p("network address", "laravel", "database/migrations/1_x.php", IP, "            $table->string('ip_address', 45)->nullable();"),
  p("network address", "typeorm camel", "src/login-attempt.entity.ts", IP, "  @Column({ nullable: true })\n  clientIp: string;\n"),
  p("network address", "jpa", "src/main/java/LoginAttempt.java", IP, '  @Column(name = "remote_ip")\n  private String remoteIp;\n'),
  p("network address", "entity framework", "Models/Visit.cs", IP, "public class Visit\n{\n    public string? IpAddress { get; set; }\n}\n"),
  p("network address", "sql inet", "db/001.sql", IP, "CREATE TABLE login_attempts (\n  user_id int,\n  ip inet,\n  created_at timestamp\n);\n"),
  p("network address", "mongoose", "src/visit.js", IP, "const schema = new Schema({\n  ipAddress: { type: String },\n});\n"),
  // password hash
  p("password hash", "rails annotate", "app/models/user.rb", PASSWORD, '#  encrypted_password     :string           default(""), not null'),
  p("password hash", "rails schema", "db/schema.rb", PASSWORD, '  t.string "encrypted_password", default: "", null: false'),
  p("password hash", "django", "app/models.py", PASSWORD, "    password_hash = models.CharField(max_length=128)"),
  p("password hash", "go struct tag", "internal/models/user.go", PASSWORD, 'type User struct {\n\tEncryptedPassword *string `json:"-" db:"encrypted_password"`\n}\n'),
  p("password hash", "prisma", "prisma/schema.prisma", PASSWORD, "model Account {\n  id           Int    @id\n  passwordHash String\n}\n"),
  p("password hash", "laravel", "database/migrations/1_x.php", PASSWORD, "            $table->string('password_digest');"),
  p("password hash", "sqlalchemy", "app/models.py", PASSWORD, "    hashed_password = Column(String(255), nullable=False)"),
  p("password hash", "jpa", "src/main/java/Account.java", PASSWORD, "  private String passwordHash;"),
  p("password hash", "entity framework bytes", "Models/Account.cs", PASSWORD, "public class Account\n{\n    public byte[] PasswordHash { get; set; }\n}\n"),
  p("password hash", "mongoose", "src/account.js", PASSWORD, "const schema = new Schema({\n  passwordHash: { type: String, select: false },\n});\n"),
  p("password hash", "sql", "db/001.sql", PASSWORD, "CREATE TABLE accounts (\n  id int,\n  pwd_hash VARBINARY(64)\n);\n"),
  p("password hash", "typeorm", "src/account.entity.ts", PASSWORD, "  @Column()\n  passwordHash: string;\n"),
  // token
  p("token", "go provider refresh", "internal/models/flow_state.go", ACCESS, 'type FlowState struct {\n\tProviderRefreshToken string `json:"provider_refresh_token" db:"provider_refresh_token"`\n}\n'),
  p("token", "rails annotate refresh", "app/models/user.rb", ACCESS, "#  refresh_token         :string"),
  p("token", "django access token", "app/models.py", ACCESS, "class Grant(models.Model):\n    access_token = models.CharField(max_length=255)\n"),
  p("token", "prisma refresh token", "prisma/schema.prisma", ACCESS, "model Session {\n  id           String   @id\n  userId       String\n  refreshToken String\n  expiresAt    DateTime\n}\n"),
  p("token", "sqlalchemy", "app/models.py", ACCESS, "    refresh_token = Column(String(255), index=True)"),
  p("token", "jpa", "src/main/java/Grant.java", ACCESS, "  private String accessToken;"),
  p("token", "laravel api token", "database/migrations/1_x.php", ACCESS, "            $table->string('api_token', 80)->unique()->nullable();"),
  p("token", "csharp", "Models/Grant.cs", ACCESS, "public class Grant\n{\n    public string AccessToken { get; set; }\n}\n"),
  p("token", "mongoose", "src/grant.js", ACCESS, "const schema = new Schema({\n  refreshToken: String,\n});\n"),
  p("token", "rails remember", "db/schema.rb", SESSION, '  t.string "remember_token"'),
  p("token", "go bare token with company", "internal/models/refresh_token.go", ACCESS, 'type RefreshToken struct {\n\tToken  string    `db:"token"`\n\tUserID uuid.UUID `db:"user_id"`\n\tRevoked bool     `db:"revoked"`\n}\n'),
  p("token", "django bare token with company", "app/models.py", ACCESS, "class ApiKey(models.Model):\n    user = models.ForeignKey(User)\n    token = models.CharField(max_length=64)\n    expires_at = models.DateTimeField()\n"),
  p("token", "php fillable bare token with company", "app/Models/ApiKey.php", ACCESS, "    protected $fillable = [\n        'user_id',\n        'token',\n        'expires_at',\n    ];\n"),
  // postal address part
  p("postal address part", "rails annotate zip", "app/models/address.rb", POSTAL, "#  city       :string\n#  state      :string\n#  zip        :string\n"),
  p("postal address part", "rails annotate state", "app/models/address.rb", REGION, "#  city       :string\n#  state      :string\n#  zip        :string\n"),
  p("postal address part", "prisma state", "prisma/schema.prisma", REGION, "model Address {\n  street String\n  city   String\n  state  String\n  zip    String\n}\n"),
  p("postal address part", "prisma zip", "prisma/schema.prisma", POSTAL, "model Address {\n  street String\n  city   String\n  state  String\n  zip    String\n}\n"),
  p("postal address part", "django state", "app/models.py", REGION, "class Address(models.Model):\n    city = models.CharField(max_length=80)\n    state = models.CharField(max_length=2)\n"),
  p("postal address part", "csharp state", "Models/Address.cs", REGION, "public class Address\n{\n    public string City { get; set; }\n    public string State { get; set; }\n}\n"),
  p("postal address part", "sql zip", "db/001.sql", POSTAL, "CREATE TABLE addresses (\n  street varchar(100),\n  city varchar(50),\n  state char(2),\n  zip varchar(10)\n);\n"),
  p("postal address part", "laravel zip", "database/migrations/1_x.php", POSTAL, "            $table->string('city');\n            $table->string('zip', 10);\n"),
  p("postal address part", "typeorm zip", "src/address.entity.ts", POSTAL, "  @Column()\n  city: string;\n\n  @Column()\n  zip: string;\n"),
  p("postal address part", "go struct zip", "models/address.go", POSTAL, "type Address struct {\n\tCity string\n\tZip  string\n}\n"),
  p("postal address part", "jpa state", "src/main/java/Address.java", REGION, "  private String city;\n  private String state;\n"),
  p("postal address part", "bare street", "models/address.go", STREET, "type Address struct {\n\tStreet string\n\tCity   string\n}\n"),
  // location
  p("location", "rails annotate country", "app/models/login_activity.rb", LOCATION, "# Table name: login_activities\n#\n#  country        :string\n#  ip             :string\n#  region         :string\n"),
  p("location", "rails annotate region", "app/models/login_activity.rb", REGION, "# Table name: login_activities\n#\n#  country        :string\n#  ip             :string\n#  region         :string\n"),
  p("location", "prisma session", "prisma/schema.prisma", LOCATION, "model Session {\n  id      String  @id\n  browser String?\n  country String? @db.Char(2)\n  region  String? @db.VarChar(20)\n}\n"),
  p("location", "django country", "app/models.py", LOCATION, "class LoginEvent(models.Model):\n    ip_address = models.GenericIPAddressField()\n    country = models.CharField(max_length=2)\n"),
  p("location", "go latitude", "models/visit.go", LOCATION, 'type Visit struct {\n\tUserID    string  `db:"user_id"`\n\tLatitude  float64 `db:"latitude"`\n\tLongitude float64 `db:"longitude"`\n}\n'),
  p("location", "sqlalchemy coordinates", "app/models.py", LOCATION, "class Visit(Base):\n    ip = Column(String)\n    latitude = Column(Float)\n    longitude = Column(Float)\n"),
  p("location", "csharp country", "Models/ApplicationUser.cs", LOCATION, "public class ApplicationUser\n{\n    public string Email { get; set; }\n    public string Country { get; set; }\n}\n"),
  p("location", "laravel coordinates", "database/migrations/1_x.php", LOCATION, "Schema::create('visits', function (Blueprint $table) {\n            $table->unsignedBigInteger('user_id');\n            $table->decimal('latitude', 10, 7);\n});\n"),
  p("location", "jpa", "src/main/java/Visit.java", LOCATION, "@Entity\npublic class Visit {\n  private String ip;\n  private Double longitude;\n}\n"),
  // birth date
  p("birth date", "rails annotate month year", "app/models/case.rb", BIRTH, "#  birth_month_year_youth    :datetime"),
  p("birth date", "django", "app/models.py", BIRTH, "    date_of_birth = models.DateField(null=True)"),
  p("birth date", "prisma", "prisma/schema.prisma", BIRTH, "model Member {\n  birthDate DateTime?\n}\n"),
  p("birth date", "rails schema birthday", "db/schema.rb", BIRTH, '  t.date "birthday"'),
  p("birth date", "csharp", "Models/Member.cs", BIRTH, "public class Member\n{\n    public DateTime DateOfBirth { get; set; }\n}\n"),
  p("birth date", "go dob", "models/member.go", BIRTH, "type Member struct {\n\tDOB time.Time `db:\"dob\"`\n}\n"),
  p("birth date", "sql", "db/001.sql", BIRTH, "CREATE TABLE members (\n  id int,\n  birth_date DATE NOT NULL\n);\n"),
  p("birth date", "jpa", "src/main/java/Member.java", BIRTH, "  private LocalDate birthDate;"),
  p("birth date", "laravel", "database/migrations/1_x.php", BIRTH, "            $table->date('date_of_birth');"),
  p("birth date", "sqlalchemy compound", "app/models.py", BIRTH, "    youth_dob = Column(Date)"),
  // role name
  p("role name", "rails annotate youth", "app/models/fund_request.rb", NAME, "#  youth_name                    :text"),
  p("role name", "django student", "app/models.py", NAME, "    student_name = models.CharField(max_length=100)"),
  p("role name", "prisma patient", "prisma/schema.prisma", NAME, "model Visit {\n  patientName String\n}\n"),
  p("role name", "csharp guardian", "Models/Enrollment.cs", NAME, "public class Enrollment\n{\n    public string GuardianName { get; set; }\n}\n"),
  p("role name", "laravel volunteer", "database/migrations/1_x.php", NAME, "            $table->string('volunteer_name');"),
  p("role name", "go supervisor", "models/shift.go", NAME, "type Shift struct {\n\tSupervisorName string\n}\n"),
  p("role name", "jpa contact", "src/main/java/Lead.java", NAME, "  private String contactName;"),
  p("role name", "typeorm customer", "src/order.entity.ts", NAME, "  @Column()\n  customerName: string;\n"),
  p("role name", "sql buyer", "db/001.sql", NAME, "CREATE TABLE orders (\n  id int,\n  buyer_name VARCHAR(100)\n);\n"),
  p("role name", "bare name in a person table (csharp)", "Models/Buyer.cs", NAME, "public class Buyer\n{\n    public string IdentityGuid { get; private set; }\n    public string Name { get; private set; }\n}\n"),
  p("role name", "bare name in a person table (django)", "app/models.py", NAME, "class Patient(models.Model):\n    name = models.CharField(max_length=100)\n    email = models.EmailField()\n"),
  p("role name", "bare name in a person table (annotate)", "app/models/judge.rb", NAME, "# == Schema Information\n#\n# Table name: judges\n#\n#  id          :bigint           not null, primary key\n#  name        :string\n"),
  // click id
  p("click id", "prisma", "prisma/schema.prisma", TRACKING, "model WebsiteEvent {\n  gclid String? @db.VarChar(255)\n}\n"),
  p("click id", "rails", "db/schema.rb", TRACKING, '  t.string "fbclid"'),
  p("click id", "django", "app/models.py", TRACKING, "    msclkid = models.CharField(max_length=255, blank=True)"),
  p("click id", "sql", "db/001.sql", TRACKING, "CREATE TABLE visits (\n  id int,\n  ttclid VARCHAR(255)\n);\n"),
  p("click id", "go", "models/visit.go", TRACKING, 'type Visit struct {\n\tGclid string `db:"gclid"`\n}\n'),
  p("click id", "typescript", "src/visit.entity.ts", TRACKING, "export interface Visit {\n  twclid?: string;\n}\n"),
  p("click id", "csharp", "Models/Visit.cs", TRACKING, "public class Visit\n{\n    public string Dclid { get; set; }\n}\n"),
  p("click id", "prisma map", "prisma/schema.prisma", TRACKING, 'model WebsiteEvent {\n  lifatid String? @map("li_fat_id") @db.VarChar(255)\n}\n'),
  p("click id", "laravel", "database/migrations/1_x.php", TRACKING, "            $table->string('yclid')->nullable();"),
  p("click id", "mongoose", "src/visit.js", TRACKING, "const schema = new Schema({\n  gbraid: String,\n});\n"),
  // (2026-12-23) the same words in a stored model
  p("token", "typeorm entity", "src/entity/Account.ts", ACCESS, "@Entity()\nexport class UserAccount {\n  @Column()\n  email: string;\n  @Column()\n  accessToken: string;\n}"),
  p("location", "session model", "prisma/schema.prisma", LOCATION, "model Session {\n  id Int @id\n  browser String?\n  country String? @db.Char(2)\n}\n"),
  p("location", "annotate comment", "app/models/login_activity.rb", LOCATION, "# == Schema Information\n#\n# Table name: login_activities\n#\n#  ip      :string\n#  country :string\n#  city    :string"),
  p("network address", "c# identity user", "Model/ApplicationUser.cs", IP, "public class ApplicationUser : IdentityUser\n{\n    public string City { get; set; }\n    public string LastIp { get; set; }\n}"),
  p("click id", "prisma session", "prisma/schema.prisma", TRACKING, "model Session {\n  id Int @id\n  gclid String? @db.VarChar(255)\n}\n"),
];

export const lookAlikes: LookAlike[] = [
  // network address
  n("network address", "ip of a server in a config table", "db/schema.rb", 'create_table "servers" do |t|\n  t.string "hostname"\n  t.string "ip"\n  t.integer "port"\nend\n'),
  n("network address", "ip variable", "app/net.py", "ip = socket.gethostbyname(host)"),
  n("network address", "skip option", "src/a.ts", "const skip = options.skip;"),
  n("network address", "prisma node ip", "prisma/schema.prisma", "model Node {\n  id   Int    @id\n  ip   String\n  port Int\n}\n"),
  n("network address", "yaml config", "config/app.yml", "server:\n  ip: 10.0.0.5\n  port: 80\n"),
  n("network address", "go config", "cfg/config.go", 'type Config struct {\n\tIP   string `yaml:"ip"`\n\tPort int    `yaml:"port"`\n}\n'),
  n("network address", "ip allow list setting", "app/models.py", "    ip_whitelist_enabled = models.BooleanField(default=False)"),
  n("network address", "ip restriction flag", "db/schema.rb", '  t.boolean "ip_restricted"'),
  n("network address", "tip column", "app/models/order.rb", "#  tip   :string\n#  total :decimal"),
  n("network address", "ip filter flag", "Models/Rule.cs", "public class Rule\n{\n    public bool IpFilterEnabled { get; set; }\n}\n"),
  n("network address", "script word", "src/a.js", "const description = 'ship it';"),
  // password hash
  n("password hash", "password changed at", "db/schema.rb", '  t.datetime "password_changed_at"'),
  n("password hash", "password reset sent at", "app/models/user.rb", "#  password_reset_sent_at :datetime"),
  n("password hash", "password min length", "app/models.py", "    password_min_length = models.IntegerField(default=8)"),
  n("password hash", "commit hash", "app/models.py", "    commit_hash = models.CharField(max_length=40)"),
  n("password hash", "file hash", "prisma/schema.prisma", "model Upload {\n  fileHash String\n}\n"),
  n("password hash", "content hash", "Models/Doc.cs", "public class Doc\n{\n    public byte[] ContentHash { get; set; }\n}\n"),
  n("password hash", "password required flag", "db/schema.rb", '  t.boolean "password_required"'),
  n("password hash", "encrypted payload", "app/models/message.rb", "#  encrypted_payload :text"),
  n("password hash", "integrity hash", "package-lock.json", '"integrity": "sha512-abc",'),
  n("password hash", "hashed filename", "src/a.ts", "const hashed = createHash('sha1').update(name).digest('hex');"),
  // token
  n("token", "parser token", "internal/lexer/token.go", "type Token struct {\n\tKind  int\n\tValue string\n\tLine  int\n}\n"),
  n("token", "typescript parser state", "src/parser.ts", "interface ParserState {\n  token: string;\n  position: number;\n}\n"),
  n("token", "llm token count", "db/schema.rb", '  t.integer "token_count"'),
  n("token", "max tokens", "src/llm.ts", "  maxTokens: number;"),
  n("token", "token variable", "app/lex.py", "token = lexer.next_token()"),
  n("token", "tokens list", "src/a.ts", "const tokens: string[] = text.split(' ');"),
  n("token", "access token ttl", "app/models.py", "    access_token_ttl = models.IntegerField(default=3600)"),
  n("token", "refresh token enabled flag", "db/schema.rb", '  t.boolean "refresh_token_enabled"'),
  n("token", "token of a product coupon", "app/models.py", "class Coupon(models.Model):\n    token = models.CharField(max_length=8)\n    discount = models.IntegerField()\n"),
  n("token", "reset token (a hash or the raw value: the name cannot say)", "app/models/user.rb", "#  reset_password_token   :string"),
  n("token", "invitation token (same)", "app/models/user.rb", "#  invitation_token       :string"),
  n("token", "confirmation token go (same)", "internal/models/user.go", 'ConfirmationToken  string     `json:"-" db:"confirmation_token"`'),
  n("token", "token type", "src/a.ts", "  token_type: string;"),
  n("token", "token of a template", "src/template.go", "type Placeholder struct {\n\tToken string\n\tReplacement string\n}\n"),
  // postal address part
  n("postal address part", "state of an order", "app/models.py", "class Order(models.Model):\n    total = models.DecimalField()\n    state = models.CharField(max_length=20, choices=STATES)\n"),
  n("postal address part", "state of a job", "db/schema.rb", 'create_table "jobs" do |t|\n  t.string "queue"\n  t.string "state"\nend\n'),
  n("postal address part", "zip file", "src/a.ts", "const zip = new JSZip();"),
  n("postal address part", "zip flag", "app/models.py", "    zip = models.BooleanField(default=False)"),
  n("postal address part", "python zip", "app/a.py", "for a, b in zip(xs, ys):"),
  n("postal address part", "react state", "src/a.tsx", "const [state, setState] = useState({ open: false });"),
  n("postal address part", "kotlin state", "app/Screen.kt", "    val state = remember { mutableStateOf(false) }"),
  n("postal address part", "prisma workflow state", "prisma/schema.prisma", "model Ticket {\n  id    Int    @id\n  title String\n  state String\n}\n"),
  n("postal address part", "compression zip", "config/app.yml", "compression: zip\n"),
  n("postal address part", "csharp enum state", "Models/Order.cs", "public class Order\n{\n    public OrderState State { get; set; }\n    public decimal Total { get; set; }\n}\n"),
  // location
  n("location", "tax table country", "db/schema.rb", 'create_table "tax_rates" do |t|\n  t.string "country"\n  t.decimal "rate"\nend\n'),
  n("location", "cloud region", "infra/bucket.py", "region = 'us-east-1'"),
  n("location", "bucket region", "app/models.py", "class Bucket(models.Model):\n    name = models.CharField(max_length=63)\n    region = models.CharField(max_length=20)\n"),
  n("location", "aws region config", "config/aws.yml", "aws:\n  region: eu-west-1\n  bucket: files\n"),
  n("location", "currency country", "Models/Currency.cs", "public class Currency\n{\n    public string Symbol { get; set; }\n    public string Country { get; set; }\n}\n"),
  n("location", "store coordinates", "prisma/schema.prisma", "model Store {\n  id           Int    @id\n  openingHours String\n  latitude     Float\n  longitude    Float\n}\n"),
  n("location", "country list", "src/countries.ts", "const countries = ['DE', 'FR'];"),
  n("location", "supported countries setting", "app/models.py", "    supported_countries = models.TextField()"),
  n("location", "region of a cluster", "db/schema.rb", 'create_table "clusters" do |t|\n  t.string "name"\n  t.string "region"\nend\n'),
  n("location", "latitude of a sensor", "models/sensor.go", "type Sensor struct {\n\tModel    string\n\tLatitude float64\n}\n"),
  n("location", "country in a pricing table", "prisma/schema.prisma", "model Price {\n  sku     String\n  country String\n  amount  Decimal\n}\n"),
  // birth date
  n("birth date", "birth weight", "app/models.py", "    birth_weight = models.FloatField()"),
  n("birth date", "birth order", "db/schema.rb", '  t.integer "birth_order"'),
  n("birth date", "date of birth format setting", "app/models.py", "    date_of_birth_format = models.CharField(max_length=10)"),
  n("birth date", "dob required flag", "db/schema.rb", '  t.boolean "dob_required"'),
  n("birth date", "birthdate visible flag", "prisma/schema.prisma", "model Profile {\n  birthDateVisible Boolean\n}\n"),
  n("birth date", "birthplace", "Models/Member.cs", "public class Member\n{\n    public string Birthplace { get; set; }\n}\n"),
  // role name
  n("role name", "org name", "db/schema.rb", '  t.string "org_name"'),
  n("role name", "company name", "app/models.py", "    company_name = models.CharField(max_length=100)"),
  n("role name", "file name", "prisma/schema.prisma", "model Upload {\n  fileName String\n}\n"),
  n("role name", "table name", "src/a.ts", "  tableName: string;"),
  n("role name", "project name", "app/models/project.rb", "#  project_name :string"),
  n("role name", "host name", "Models/Node.cs", "public class Node\n{\n    public string HostName { get; set; }\n}\n"),
  n("role name", "tag name", "app/models.py", "class Tag(models.Model):\n    name = models.CharField(max_length=40)\n    slug = models.SlugField()\n"),
  n("role name", "product name", "Models/Product.cs", "public class Product\n{\n    public decimal Price { get; set; }\n    public string Name { get; set; }\n}\n"),
  n("role name", "role name", "db/schema.rb", 'create_table "roles" do |t|\n  t.string "name"\nend\n'),
  n("role name", "team name", "prisma/schema.prisma", "model Team {\n  id   Int    @id\n  name String\n}\n"),
  n("role name", "client name of an oauth app", "app/models.py", "    client_name = models.CharField(max_length=100)"),
  n("role name", "provider name", "Models/Provider.cs", "public class Provider\n{\n    public string ProviderName { get; set; }\n}\n"),
  // click id
  n("click id", "click count", "db/schema.rb", '  t.integer "click_count"'),
  n("click id", "clicks", "prisma/schema.prisma", "model Link {\n  clicks Int\n}\n"),
  n("click id", "onclick", "src/a.tsx", "<button onClick={go}>Go</button>"),
  n("click id", "strip param call", "src/a.ts", "url.searchParams.delete('fbclid');"),
  n("click id", "pattern", "src/a.ts", "const gclidPattern = /gclid=/;"),
  n("click id", "utm source", "prisma/schema.prisma", "model Visit {\n  utmSource String\n}\n"),
  n("click id", "comment", "src/a.ts", "// strip fbclid from the URL before caching"),
  n("click id", "clickable flag", "db/schema.rb", '  t.boolean "clickable"'),
  // (2026-12-23) names of environment variables, data that is not stored, and a thing's own data
  n("token", "env var name in a build file", "turbo.json", '    "ZOOM_REFRESH_TOKEN",\n    "API_TOKEN",\n    "ACCESS_TOKEN_SECRET",'),
  n("token", "env var read in node", "src/env.ts", "const t = process.env.GITHUB_ACCESS_TOKEN;"),
  n("token", "env var in a workflow", ".github/workflows/ci.yml", "env:\n  NPM_ACCESS_TOKEN: ${{ secrets.NPM_TOKEN }}"),
  n("token", "env file line", ".env.example", "REFRESH_TOKEN=\nSESSION_TOKEN=abc"),
  n("token", "python environ", "app/conf.py", 'API_ACCESS_TOKEN = os.environ["API_ACCESS_TOKEN"]'),
  n("token", "in-memory client type", "src/graph.ts", "type GraphClient = { accessToken: string };"),
  n("token", "function parameter", "src/oauth.ts", "export async function refresh(user: User, refreshToken: string, clientId: string) {"),
  n("token", "request body schema", "src/verify.ts", "const schema = z.object({\n  token: z.string(),\n  email: z.string(),\n});"),
  n("token", "gift token of a gift", "src/gift.ts", "export interface Gift {\n  token: string;\n  buyerName: string;\n  expiresAt: Date;\n}"),
  n("token", "webhook token in a model", "Model/WebhookSubscription.cs", "public class WebhookSubscription\n{\n    public string DestUrl { get; set; }\n    public string Token { get; set; }\n    public string UserId { get; set; }\n}"),
  n("token", "token of a gift table", "db/schema.rb", 'create_table "gift_cards" do |t|\n  t.string "token"\n  t.datetime "expires_at"\nend'),
  n("network address", "ip in a request type", "src/captcha.ts", "export async function check({ token, remoteIp }: { token?: string; remoteIp: string }) {"),
  n("network address", "ip option of a session call", "src/session.js", " * @prop {(options: {session: Session, user: User, ip?: string}) => Promise<void>} create"),
  n("password hash", "env password name", "src/db.ts", "const secret = process.env.DB_ENCRYPTED_PASSWORD;"),
  n("location", "country code of a holiday service", "src/HolidayService.ts", "async function holidays(countryCode: string, year: number): Promise<Holiday[]> {"),
  n("location", "country code of a holiday cache", "prisma/schema.prisma", "model HolidayCache {\n  id Int @id\n  countryCode String\n  year Int\n}\n"),
  n("location", "country of a tweet card", "src/oembed.js", "const fields = [\n  'country',\n  'author_name',\n];"),
  n("location", "country in a plain type", "src/types.ts", "type Visit = {\n  city: string;\n  country: string;\n}"),
  n("role name", "guest name in a type", "src/types.ts", "export type Guest = {\n  name: string;\n  email: string;\n};"),
  n("role name", "attendee name of a form", "src/booking.ts", "type BookingInput = {\n  attendees: { name: string; email: string }[];\n};"),
  n("role name", "role name in a payload", "src/api.ts", "interface Payload {\n  attendeeName?: string | null;\n}"),
  n("click id", "click id in a payload type", "src/server.ts", "type Track = {\n  gclid: string;\n  liFatId: string;\n};"),
];
