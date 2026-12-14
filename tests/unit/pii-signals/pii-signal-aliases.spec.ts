import {
  isBareAddressFieldDeclaration,
  isPlainPasswordFieldDeclaration,
  resolveAliasRuleIdsForToken,
} from "../../../src/pii-signals/pii-signal-aliases";

describe("pii-signal-aliases", () => {
  it("resolves compound email tokens", () => {
    expect(
      resolveAliasRuleIdsForToken(
        "user_email",
        "* @property string $user_email",
        18,
        "class-wp-user.php",
      ),
    ).toEqual(["pd:EmailAddress"]);
  });

  it("resolves suffix tokens for validation method names", () => {
    expect(
      resolveAliasRuleIdsForToken(
        "validate_social_security_number",
        "def validate_social_security_number(self, value):",
        4,
        "employee.py",
      ),
    ).toEqual(["dpx:SocialSecurityNumber"]);
  });

  it("gates bare address on property access", () => {
    expect(
      isBareAddressFieldDeclaration(
        "DATABASE_URL = aws_db_instance.main.address",
        "DATABASE_URL = aws_db_instance.main.".length,
      ),
    ).toBe(false);
  });

  it("allows address in Rails validation declarations", () => {
    expect(
      resolveAliasRuleIdsForToken(
        "address",
        "validates_presence_of :address",
        "validates_presence_of :".length,
        "app/models/customer_address.rb",
      ),
    ).toEqual(["pd:PhysicalAddress"]);
  });

  it("reads the address field of an email address model as the email", () => {
    expect(
      resolveAliasRuleIdsForToken(
        "address",
        "validates_presence_of :address",
        "validates_presence_of :".length,
        "app/models/email_address.rb",
      ),
    ).toEqual(["pd:EmailAddress"]);
  });

  it.each([
    ["has_secure_password", "has_secure_password validations: false", ["pd:Password"]],
    ["database_authenticatable", "devise :database_authenticatable, :recoverable, :confirmable", ["pd:Password"]],
    ["new_username", 'NewName string `json:"new_username" binding:"Required"`', ["pd:Username"]],
  ])("resolves the declaration alias %s", (token, line, expected) => {
    expect(resolveAliasRuleIdsForToken(token, line, line.indexOf(token), "a.rb")).toEqual(expected);
  });

  it.each([
    ["ip_address", "validates :ip_address, presence: true", []],
    ["wallet_address", "validates :wallet_address, presence: true", []],
    ["email_address", "validates :email_address, presence: true", ["pd:EmailAddress"]],
    ["delivery_address", "validates :delivery_address, presence: true", ["pd:PhysicalAddress"]],
    ["address", "address: string;", ["pd:PhysicalAddress"]],
  ])("an address word before address says what kind it is: %s", (token, line, expected) => {
    expect(resolveAliasRuleIdsForToken(token, line, line.indexOf(token), "a.ts")).toEqual(expected);
  });

  it("gates plain password outside password modules", () => {
    expect(isPlainPasswordFieldDeclaration("Plain string", "models/user.go")).toBe(
      false,
    );
    expect(
      isPlainPasswordFieldDeclaration("Plain     string", "core/field_password.go"),
    ).toBe(true);
  });

  it.each([
    ["recipient_email", ["pd:EmailAddress"]],
    ["customerEmail", ["pd:EmailAddress"]],
    ["to_emails", ["pd:EmailAddress"]],
    ["billing_email_address", ["pd:EmailAddress"]],
    ["email_count", []],
    ["emailType", []],
  ])("matches names ending in the email concept: %s", (token, expected) => {
    expect(resolveAliasRuleIdsForToken(token, token, 0, "a.py")).toEqual(expected);
  });

  it.each([
    ["user_email", ["pd:EmailAddress"]],
    ["x_y_z_email", ["pd:EmailAddress"]],
    ["unrelated_thing", []],
    ["emailish", []],
  ])("finds an alias a name ends in through its `_` suffixes: %s", (token, expected) => {
    expect(resolveAliasRuleIdsForToken(token, token, 0, "a.py")).toEqual(expected);
  });

  it("resolves tens of thousands of tokens without scanning the alias table per token", () => {
    const start = performance.now();
    for (let i = 0; i < 50_000; i += 1) resolveAliasRuleIdsForToken(`field_${i}_value`, "x", 0, "a.cs");
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
