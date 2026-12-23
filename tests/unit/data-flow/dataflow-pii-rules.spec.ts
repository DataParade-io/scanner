/**
 * DATAP-1004 step 4, slice dataflow-pii: callers read these heuristics from rule packs. The
 * output must equal what the inline regexes gave.
 */
import { normalizeAuthFindingToken } from "../../../src/data-flow/auth-middleware-target";
import { signalsOf } from "../../../src/data-flow/rule-signals";
import { piiSignalAliases } from "../../../src/pii-signals/pii-signal-aliases";
import { blankNonValueText } from "../../../src/pii-signals/text-blanking";

/** normalizeAuthFindingToken as it was before the noise words moved to a rule pack. */
function legacyNormalize(name: string | undefined, strategy?: string): string {
  const raw = (name || strategy || "").trim().toLowerCase();
  if (!raw) return "";
  return (
    raw
      .replace(/\b(guard|middleware|strategy|auth|authentication)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)[0] ?? ""
  );
}

describe("normalizeAuthFindingToken", () => {
  const samples = [
    "auth0 guard",
    "jwt middleware",
    "JwtAuthGuard",
    "jwt_auth",
    "auth_jwt",
    "auth-jwt",
    "passport strategy",
    "Authentication",
    "auth",
    "  ",
    "session-cookie auth",
    "my.auth.guard.keycloak",
    "guard guard devise",
    "authentication0",
    "ünïcode auth guard",
  ];
  it.each(samples)("gives what the inline regex gave: %s", (name) => {
    expect(normalizeAuthFindingToken(name)).toBe(legacyNormalize(name));
  });
  it("falls back to the strategy", () => {
    expect(normalizeAuthFindingToken(undefined, "oauth2 strategy")).toBe(legacyNormalize(undefined, "oauth2 strategy"));
  });
});

describe("blankNonValueText", () => {
  it("blanks a translation key, a path and a mail class name", () => {
    expect(blankNonValueText("I18n.t('conversations.reply.email.header')")).toBe('I18n.t("")');
    expect(blankNonValueText("require('../../services/email-service')")).toBe('require("")');
    expect(blankNonValueText("Channel::Email.find(id) + Email::Cleaner.run")).toBe("Channel::Klass.find(id) + Klass::Cleaner.run");
  });
  it("blanks a Ruby email predicate only in Ruby", () => {
    expect(blankNonValueText("return if inbox.email?", "ruby")).toBe("return if inbox.kind?");
    expect(blankNonValueText("return if inbox.email?")).toBe("return if inbox.email?");
    expect(blankNonValueText("const a: { email?: string }", undefined)).toBe("const a: { email?: string }");
  });
  it("keeps a configured address key and a SQL string", () => {
    expect(blankNonValueText("config('mail.from.address')")).toBe("config('mail.from.address')");
    expect(blankNonValueText('db.query("SELECT email FROM users")')).toBe('db.query("SELECT email FROM users")');
  });
});

describe("data-flow-lines", () => {
  const lines = signalsOf("data-flow-lines");
  it("lists the URL constants of a text in order", () => {
    expect(lines.values('post(CRISP_API_BASE + "/x"); get(GITHUB_API_URL); MAX = 3', "url_constant_name")).toEqual([
      "CRISP_API_BASE",
      "GITHUB_API_URL",
    ]);
    expect(lines.values("nothing here", "url_constant_name")).toEqual([]);
  });
  it("tells comment lines and Go entry points", () => {
    expect(lines.has("  // note", "comment_line")).toBe(true);
    expect(lines.has("x = 1  # note", "comment_line")).toBe(false);
    expect(lines.has("// header\n\npackage main\n\nfunc main() {}", "go_main_package")).toBe(true);
    expect(lines.has("package mainframe", "go_main_package")).toBe(false);
  });
});

describe("source-paths for interaction channels and PII entities", () => {
  const paths = signalsOf("source-paths");
  it("reads the example, view, cmd and packaging paths", () => {
    expect(paths.has("examples/app/server.ts", "example_or_test_path")).toBe(true);
    expect(paths.has("src/server.ts", "example_or_test_path")).toBe(false);
    expect(paths.has("app/views/home/index.html.erb", "rails_view_template")).toBe(true);
    expect(paths.has("cmd/api/main.go", "go_command_directory")).toBe(true);
    expect(paths.has("pkg/pyproject.toml", "python_packaging_file")).toBe(true);
  });
  it("reads entity and command files", () => {
    expect(paths.has("models/member.js", "entity_model_file")).toBe(true);
    expect(paths.has("cli/commands/create-user.ts", "command_file")).toBe(true);
    expect(paths.has("src/util.ts", "entity_model_file")).toBe(false);
  });
});

/**
 * PII_SIGNAL_ALIASES as it was before the aliases moved into patterns/pii-signals.rules.yaml, plus the aliases added since.
 * The bare names mobile and tel are no longer aliases (false-alarm round, 2026-12-22): they name a device class and an
 * input type far more often than a number, so the telephone rule reads them only in a shape that holds a value.
 */
const LEGACY_ALIASES: Array<[string, string]> = [
  ["mail", "pd:EmailAddress"],
  ["user_email", "pd:EmailAddress"],
  ["invite_email", "pd:EmailAddress"],
  ["e_mail", "pd:EmailAddress"],
  ["phone", "pd:TelephoneNumber"],
  ["firstname", "dpx:FirstName"],
  ["lastname", "dpx:LastName"],
  ["pass", "pd:Password"],
  ["passwd", "pd:Password"],
  ["ssn", "dpx:SocialSecurityNumber"],
  ["social_security", "dpx:SocialSecurityNumber"],
  ["external_email", "pd:EmailAddress"],
  ["new_email", "pd:EmailAddress"],
  ["comment_author_email", "pd:EmailAddress"],
  ["staff_email", "pd:EmailAddress"],
  ["author_email", "pd:EmailAddress"],
  ["from_address", "pd:EmailAddress"],
  ["normalizedemail", "pd:EmailAddress"],
  ["usernameoremail", "pd:EmailAddress"],
  ["user_pass", "pd:Password"],
  ["share_password", "pd:Password"],
  ["new_password", "pd:Password"],
  ["plain", "pd:Password"],
  ["user_login", "pd:Username"],
  ["external_username", "pd:Username"],
  ["user_nicename", "pd:Username"],
  ["fax", "pd:TelephoneNumber"],
  ["new_phone", "pd:TelephoneNumber"],
  ["birthday", "pd:BirthDate"],
  ["bday", "pd:BirthDate"],
  ["social_security_number", "dpx:SocialSecurityNumber"],
  ["fieldnameemail", "pd:EmailAddress"],
  ["getemail", "pd:EmailAddress"],
  ["get_email", "pd:EmailAddress"],
  ["getpassword", "pd:Password"],
  ["get_password", "pd:Password"],
  ["address", "pd:PhysicalAddress"],
  ["first_name", "dpx:FirstName"],
  ["last_name", "dpx:LastName"],
  ["full_name", "dpx:FullName"],
  ["birth_date", "pd:BirthDate"],
  ["date_of_birth", "pd:BirthDate"],
  ["phone_number", "pd:TelephoneNumber"],
  ["gettelephone", "pd:TelephoneNumber"],
  ["get_telephone", "pd:TelephoneNumber"],
  ["getusername", "pd:Username"],
  ["get_username", "pd:Username"],
];

const ALIASES_ADDED_TO_THE_PACK: Array<[string, string]> = [
  ["new_username", "pd:Username"],
  ["has_secure_password", "pd:Password"],
  ["street", "pd:Street"],
  ["street1", "pd:Street"],
  ["street2", "pd:Street"],
  ["address1", "pd:Street"],
  ["address2", "pd:Street"],
  ["zipcode", "pd:PostalCode"],
  ["zip_code", "pd:PostalCode"],
  ["postcode", "pd:PostalCode"],
  ["postal_code", "pd:PostalCode"],
  ["city", "pd:City"],
  ["county", "pd:Region"],
  ["province", "pd:Region"],
  ["state_province", "pd:Region"],
  ["country_area", "pd:Region"],
  ["city_area", "pd:Region"],
];

describe("PII signal aliases from the pack", () => {
  it("hold the identifiers and concepts of the old table and the ones added to the pack since", () => {
    expect(piiSignalAliases()).toEqual(Object.fromEntries([...LEGACY_ALIASES, ...ALIASES_ADDED_TO_THE_PACK]));
  });

  it("never give two concepts to one name by suffix, so the order of the table does not matter", () => {
    const gated = new Set(["plain", "address"]);
    const aliases = Object.entries(piiSignalAliases()).filter(([alias]) => !gated.has(alias));
    const candidates = new Set<string>();
    for (const [alias] of aliases) {
      candidates.add(alias);
      candidates.add(`x_${alias}`);
      candidates.add(`x_y_${alias}`);
    }
    for (const key of candidates) {
      const concepts = new Set(aliases.filter(([alias]) => key === alias || key.endsWith(`_${alias}`)).map(([, concept]) => concept));
      expect([key, concepts.size <= 1]).toEqual([key, true]);
    }
  });
});
