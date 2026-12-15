import {
  matchPiiSignalsInFile,
  matchPiiSignalsInFiles,
  piiSignalIdentity,
} from "../../../src/pii-signals/match-pii-signals";
import { loadPiiSignalRules } from "../../../src/pii-signals/pii-signal-rules";

describe("matchPiiSignalsInFile", () => {
  const rules = loadPiiSignalRules();

  it("matches username and password on separate lines", () => {
    const content = [
      "spring:",
      "  datasource:",
      "    username: billing_app",
      "    password: super-secret-value",
    ].join("\n");

    const hits = matchPiiSignalsInFile(
      { filePath: "application.yml", content },
      rules,
    );

    expect(hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "pd:Username",
          category: "credentials",
          labels: ["pd:Username"],
          evidence: {
            filePath: "application.yml",
            startLine: 3,
            endLine: 3,
            reason: "matched pii:pd:Username signal",
          },
        }),
        expect.objectContaining({
          id: "pd:Password",
          category: "credentials",
          labels: ["pd:Password"],
          evidence: {
            filePath: "application.yml",
            startLine: 4,
            endLine: 4,
            reason: "matched pii:pd:Password signal",
          },
        }),
      ]),
    );
  });

  it("matches email on a parameter declaration", () => {
    const content = "Customer findByEmail(String email);";
    const hits = matchPiiSignalsInFile(
      { filePath: "CustomerRepository.java", content },
      rules,
    );

    expect(hits).toEqual([
      {
        id: "pd:EmailAddress",
        category: "credentials",
        labels: ["pd:EmailAddress"],
        evidence: {
          filePath: "CustomerRepository.java",
          startLine: 1,
          endLine: 1,
          reason: "matched pii:pd:EmailAddress signal",
        },
      },
    ]);
  });

  it("does not match passport auth middleware without passport number tokens", () => {
    const content = "passport.authenticate(\"jwt\", { session: false }),";
    const hits = matchPiiSignalsInFile(
      { filePath: "server.ts", content },
      rules,
    );

    expect(hits).toEqual([]);
  });

  it("does not match standalone address on terraform resource attributes", () => {
    const content = "DATABASE_URL = aws_db_instance.main.address";
    const hits = matchPiiSignalsInFile(
      { filePath: "main.tf", content },
      rules,
    );

    expect(hits).toEqual([]);
  });

  it("aggregates hits across files", () => {
    const hits = matchPiiSignalsInFiles(
      [
        { filePath: "a.yml", content: "username: app" },
        { filePath: "b.yml", content: "password: secret" },
      ],
      rules,
    );

    expect(hits.map((hit) => hit.id)).toEqual(["pd:Username", "pd:Password"]);
  });

  it("formats pii signal identity for eval subjects", () => {
    expect(piiSignalIdentity("pd:EmailAddress")).toBe("raw_hit:pd:EmailAddress");
  });

  it("matches user_email via identifier alias", () => {
    const content = "* @property string $user_email";
    const hits = matchPiiSignalsInFile(
      { filePath: "class-wp-user.php", content },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "pd:EmailAddress",
        evidence: expect.objectContaining({
          startLine: 1,
          reason: "matched pii:pd:EmailAddress alias:user_email",
        }),
      }),
    ]);
  });

  it("matches user_pass via identifier alias", () => {
    const content = "* @property string $user_pass";
    const hits = matchPiiSignalsInFile(
      { filePath: "class-wp-user.php", content },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "pd:Password",
        evidence: expect.objectContaining({
          reason: "matched pii:pd:Password alias:user_pass",
        }),
      }),
    ]);
  });

  it("matches external_email via identifier alias", () => {
    const content = "#  external_email                  :string";
    const hits = matchPiiSignalsInFile(
      { filePath: "single_sign_on_record.rb", content },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "pd:EmailAddress",
        evidence: expect.objectContaining({
          reason: "matched pii:pd:EmailAddress alias:external_email",
        }),
      }),
    ]);
  });

  it("matches birthday via identifier alias", () => {
    const content = '            "birthday",';
    const hits = matchPiiSignalsInFile(
      { filePath: "employee.py", content },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "pd:BirthDate",
        evidence: expect.objectContaining({
          reason: "matched pii:pd:BirthDate alias:birthday",
        }),
      }),
    ]);
  });

  it("matches bare address field declarations via gated alias", () => {
    const pythonField =
      '    address = models.CharField(max_length=150, default="Not Set")';
    const javaField = "\tprivate String address;";

    expect(
      matchPiiSignalsInFile({ filePath: "models.py", content: pythonField }, rules),
    ).toEqual([
      expect.objectContaining({
        id: "pd:PhysicalAddress",
        evidence: expect.objectContaining({
          reason: "matched pii:pd:PhysicalAddress alias:address",
        }),
      }),
    ]);

    expect(
      matchPiiSignalsInFile({ filePath: "Owner.java", content: javaField }, rules),
    ).toEqual([
      expect.objectContaining({
        id: "pd:PhysicalAddress",
      }),
    ]);
  });

  it("spans Java @Column evidence back to the annotation block start", () => {
    const content = [
      "",
      "\t@Column(length = 30)",
      "\t@NotBlank",
      "\tprivate String firstName;",
    ].join("\n");

    const hits = matchPiiSignalsInFile(
      { filePath: "Person.java", content },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "dpx:FirstName",
        evidence: expect.objectContaining({
          startLine: 2,
          endLine: 4,
          reason: expect.stringContaining("java-annotation-span"),
        }),
      }),
    ]);
  });

  it("matches getEmail accessors via identifier alias", () => {
    const hits = matchPiiSignalsInFile(
      { filePath: "User.php", content: "public function getEmail() {" },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "pd:EmailAddress",
        evidence: expect.objectContaining({
          reason: "matched pii:pd:EmailAddress alias:getEmail",
        }),
      }),
    ]);
  });

  it.each([
    ["Person.java", "return this.firstName + getLastName();", ["dpx:FirstName", "dpx:LastName"]],
    ["Owner.java", "public String getFirstName() {", ["dpx:FirstName"]],
    ["order.rb", "order.billing_first_name = params[:billing_first_name]", ["dpx:FirstName"]],
    ["models.py", "name = customer.get_full_name()", ["dpx:FullName"]],
    ["Owner.java", "owner.setTelephone(dto.getTelephone());", ["pd:TelephoneNumber"]],
    ["checkout.ts", "const n = form.customer_phone_number;", ["pd:TelephoneNumber"]],
    ["Account.java", "String name = account.getUsername();", ["pd:Username"]],
    ["patient.rb", "patient.date_of_birth = record.patient_date_of_birth", ["pd:BirthDate"]],
  ])("matches getters and compound names ending in the concept (%s: %s)", (filePath, content, expected) => {
    const hits = matchPiiSignalsInFile({ filePath, content }, rules);
    expect(hits.map((hit) => hit.id).sort()).toEqual([...expected].sort());
  });

  it.each([
    ["ResetPasswordForm.cs", "public string UsernameOrEmail { get; set; }", ["pd:EmailAddress", "pd:Username"]],
    ["login.js", "const { email_or_phone_number } = req.body;", ["pd:EmailAddress", "pd:TelephoneNumber"]],
  ])("matches both sides of a name that holds either value (%s: %s)", (filePath, content, expected) => {
    const hits = matchPiiSignalsInFile({ filePath, content }, rules);
    expect(hits.map((hit) => hit.id).sort()).toEqual([...expected].sort());
  });

  it.each([
    ["form.ts", "const label = first_name_label;"],
    ["sort.ts", "const sortOrder = trueOrFalse;"],
    ["Settings.java", "int max = phone_number_format.length();"],
    ["users_controller.rb", "limit = SiteSetting.max_username_length"],
  ])("does not match a name that only starts with the concept (%s: %s)", (filePath, content) => {
    const hits = matchPiiSignalsInFile({ filePath, content }, rules);
    expect(hits.map((hit) => hit.id)).toEqual([]);
  });

  it("matches Rails validates_presence_of :address via gated address alias", () => {
    const hits = matchPiiSignalsInFile(
      { filePath: "app/models/customer_address.rb", content: "validates_presence_of :address" },
      rules,
    );

    expect(hits).toEqual([
      expect.objectContaining({
        id: "pd:PhysicalAddress",
        evidence: expect.objectContaining({
          reason: "matched pii:pd:PhysicalAddress alias:address",
        }),
      }),
    ]);
  });

  it("matches the address field of an email address model as the email", () => {
    const hits = matchPiiSignalsInFile(
      { filePath: "app/models/email_address.rb", content: "validates_presence_of :address" },
      rules,
    );

    expect(hits.map((hit) => hit.id)).toEqual(["pd:EmailAddress"]);
  });

  it("matches getter forms via camelCase token splitting", () => {
    const content = [
      "public function getFirstname();",
      "public function getFax();",
    ].join("\n");

    const hits = matchPiiSignalsInFile(
      { filePath: "Address.php", content },
      rules,
    );

    expect(hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "dpx:FirstName",
          evidence: expect.objectContaining({
            startLine: 1,
            reason: "matched pii:dpx:FirstName alias:getFirstname",
          }),
        }),
        expect.objectContaining({
          id: "pd:TelephoneNumber",
          evidence: expect.objectContaining({
            startLine: 2,
            reason: "matched pii:pd:TelephoneNumber alias:getFax",
          }),
        }),
      ]),
    );
  });
});
