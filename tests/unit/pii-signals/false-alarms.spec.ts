import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

/**
 * Words that name a type of personal data in one meaning and are reported in another
 * (false-alarm round, 2026-12-22). Each case is one line of source; the rules are in
 * patterns/pii-signals.rules.yaml, patterns/pii-text-blanking.rules.yaml and
 * patterns/source-paths.rules.yaml.
 */

const concepts = (line: string, filePath = "src/app/service.ts"): string[] =>
  [...new Set(matchPiiSignalsInFile({ filePath, content: line }).map((hit) => hit.id))].sort();
const has = (line: string, concept: string, filePath?: string): boolean => concepts(line, filePath).includes(concept);

describe("pass", () => {
  it("is a password when it is a field, a key or a variable", () => {
    for (const line of [
      "auth: { user, pass },",
      '"pass": "unsecure"',
      "$redis->auth($parsed['pass']);",
      "$form['pass'] = [",
      "pass: process.env.EMAIL_SERVER_PASSWORD,",
      "const transport = { user: cfg.user, pass: cfg.pass };",
    ]) {
      expect([line, has(line, "pd:Password")]).toEqual([line, true]);
    }
  });

  it("is not a password in prose, a compound, a call or a flag", () => {
    for (const line of [
      "// we can pass the options to the constructor",
      "* @param {Object} options Options to pass to findOne",
      "/// <param name=\"storeId\">Store identifier; pass 0 to load all records</param>",
      "// Pass remaining TTL for response headers",
      "// Fields resolved in the second pass.",
      "debug('public api permissions pass-through');",
      "t.pass('renders');",
      "return { pass: true, message: () => 'ok' };",
    ]) {
      expect([line, has(line, "pd:Password")]).toEqual([line, false]);
    }
  });
});

describe("secret", () => {
  it("is not a person's password", () => {
    for (const line of [
      "const secret = settingsCache.get('admin_session_secret');",
      "return computeWebhookSignature(timestamp, body, secret);",
      "jwt.verify(token, secret, options);",
      "secret: settingsCache.get('members_otc_secret'),",
    ]) {
      expect([line, has(line, "pd:Password")]).toEqual([line, false]);
    }
  });

  it("leaves the password next to it alone", () => {
    expect(has("const secret = form.password.data;", "pd:Password")).toBe(true);
  });
});

describe("mobile, cell and tel", () => {
  it("are not a number as a device class, a table cell or an input type", () => {
    for (const line of [
      'if (layout === "mobile" || isEmbed) {',
      "const isMobile = useMediaQuery('(max-width: 640px)');",
      '<td class="footer-cell" align="right">',
      "rows.map((cell) => cell.trim())",
      '<input type="tel" name="contact" />',
      "href.start_with?('#', 'mailto:', 'tel:')",
      "RESPONSIVE AND MOBILE FRIENDLY STYLES",
      "featureImageMobile ? 55 : 75,",
    ]) {
      expect([line, has(line, "pd:TelephoneNumber")]).toEqual([line, false]);
    }
  });

  it("are a number as a key, a member, a person word or a declared field", () => {
    for (const line of [
      "search_by_field(lead_data['Mobile'])",
      "'Mobile' => formatted_phone_number,",
      "sendSms(contact.mobile, body)",
      "const customerMobile = req.body.customerMobile;",
      "mobile VARCHAR(20) NOT NULL,",
      "t.string :cell",
      "private String mobile;",
      "mobile_number = form.mobile_number.data",
    ]) {
      expect([line, has(line, "pd:TelephoneNumber")]).toEqual([line, true]);
    }
  });
});

describe("login", () => {
  it("is not a username as a page, a route or prose", () => {
    for (const line of [
      "router.push('/login');",
      "const url = `/auth/login?email=${email}`;",
      "message: `Too many login attempts. Please wait.`,",
      "$user = $this->login($credentials);",
      "area: 'login'",
    ]) {
      expect([line, has(line, "pd:Username")]).toEqual([line, false]);
    }
  });

  it("is a username as a field, a key or a member", () => {
    for (const line of ["validates_presence_of :login, :firstname", 'UserName string `json:"login"`', "gh_login = payload.get('login')", "return user.login.downcase", "login: str"]) {
      expect([line, has(line, "pd:Username")]).toEqual([line, true]);
    }
  });
});

describe("mail", () => {
  it("is not an address in a host, a brand or prose", () => {
    for (const line of [
      "'email profile https://mail.google.com/'",
      "['mail.yahoo.com', 'Yahoo Mail'],",
      "metrics.metric('mailgun-send-mail', {",
      "# Builds a mail to user about a new wiki content.",
      "startIcon={<Mail />}",
    ]) {
      const kinds = concepts(line);
      expect([line, kinds.includes("pd:EmailAddress")]).toEqual([line, line.includes("email profile")]);
    }
  });

  it("is an address as a field or a member", () => {
    for (const line of ["return $this->get('mail')->value;", "mail = params[:mail]", "self.mail.to.blank?", "'E-mail address'"]) {
      expect([line, has(line, "pd:EmailAddress")]).toEqual([line, true]);
    }
  });
});

describe("tin, ein, nin, swift", () => {
  it("are not identifiers as type parameters, words, operators or languages", () => {
    expect(has("export type Handler<TIn, TOut> = (input: TIn) => TOut;", "dpx:TaxIdentificationNumber")).toBe(false);
    expect(has("'cmdupload' : 'Tải tập tin lên',", "dpx:TaxIdentificationNumber")).toBe(false);
    expect(has("d: ['ein Tag', 'einem Tag'],", "dpx:TaxIdentificationNumber")).toBe(false);
    expect(has('db.users.find({ role: { $nin: ["guest"] } })', "dpx:SocialSecurityNumber")).toBe(false);
    expect(has('.product(name: "Crypto", package: "swift-crypto"),', "pd:FinancialAccountNumber")).toBe(false);
    expect(has("label: 'Swift',", "pd:FinancialAccountNumber")).toBe(false);
  });

  it("are identifiers as fields", () => {
    expect(has("tin = form.tin.data", "dpx:TaxIdentificationNumber")).toBe(true);
    expect(has("EIN = payload['EIN']", "dpx:TaxIdentificationNumber")).toBe(true);
    expect(has("nin = payload.get('nin')", "dpx:SocialSecurityNumber")).toBe(true);
    expect(has("swift = account.swift", "pd:FinancialAccountNumber")).toBe(true);
    expect(has("SWIFT = bank['SWIFT']", "pd:FinancialAccountNumber")).toBe(true);
  });

  it("do not match inside a base64 digest", () => {
    const line =
      "    resolution: {integrity: sha512-Azwzvl90HaF0aCz1JrDdXQykFakSSNPaPoiZ9fm5qJIMHioDZEi7OAdRwSm6rSoPtY3Qutnm3L7ogmg3dc+nin/wQ==}";
    expect(concepts(line, "src/app/service.ts")).toEqual([]);
  });
});

describe("display and full names of things", () => {
  it("are not a person's name on a component, a content type, a repository or a type", () => {
    for (const line of [
      "SidebarInset.displayName = 'SidebarInset';",
      "Checkbox.displayName = CheckboxPrimitive.Root.displayName;",
      "displayName: 'Access the Media Library',",
      "contentType: contentType.info.displayName,",
      "path = repo.full_name",
      'var message = "Could not read " + typeof(T).FullName + ".";',
    ]) {
      expect([line, has(line, "dpx:FullName")]).toEqual([line, false]);
    }
  });

  it("are a person's name on a user, an author or a variable", () => {
    for (const line of ["const userDisplayName = item.user?.displayName ?? '-';", "byline = post.author.displayName", "comment_author = user.display_name", "return customer.FullName;", "model.FullName = await service.GetCustomerFullNameAsync(customer);"]) {
      expect([line, has(line, "dpx:FullName")]).toEqual([line, true]);
    }
  });
});

describe("lock files", () => {
  it("hold no personal data", () => {
    const content = "    resolution: {integrity: sha512-x}\n    email: me@example.org\n    password: hunter2";
    for (const filePath of ["pnpm-lock.yaml", "apps/web/package-lock.json", "Gemfile.lock", "services/api/composer.lock", "go.sum"]) {
      expect([filePath, matchPiiSignalsInFile({ filePath, content }).length]).toEqual([filePath, 0]);
    }
    expect(matchPiiSignalsInFile({ filePath: "package.json", content }).length).toBeGreaterThan(0);
  });
});
