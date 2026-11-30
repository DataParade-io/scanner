import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

const ids = (line: string): string[] => matchPiiSignalsInFile({ filePath: "app/mailboxes/a.rb", content: line }).map((hit) => hit.id);

describe("bare mail as an email signal", () => {
  it("is an address as a variable or an address member", () => {
    expect(ids("def process(mail, channel)")).toEqual(["pd:EmailAddress"]);
    expect(ids("@mail.to")).toEqual(["pd:EmailAddress"]);
    expect(ids("reply = mail.reply_to")).toEqual(["pd:EmailAddress"]);
  });

  it("is not an address as a constant, a call, or another member", () => {
    expect(ids("rescue Mail::Field::ParseError")).toEqual([]);
    expect(ids("html = mail.subject")).toEqual([]);
    expect(ids("mail(to: recipients)")).toEqual([]);
  });
});

describe("mail inside a longer name", () => {
  it("is a mail message unless an address word goes with it", () => {
    expect(ids("html_mail_body = render(x)")).toEqual([]);
    expect(ids("mail_subject = x")).toEqual([]);
    expect(ids("mail_from = sender")).toEqual(["pd:EmailAddress"]);
    expect(ids("const from: SendMailOptions['from'] = options.from")).toEqual(["pd:EmailAddress"]);
  });
});

describe("Email and Mail class references", () => {
  it("are models or modules, not addresses", () => {
    expect(ids("when 'Channel::Email'")).toEqual([]);
    expect(ids("models.Email.findOne(x)")).toEqual([]);
    expect(ids("Email::Cleaner.new(raw)")).toEqual([]);
    expect(ids("user.email")).toEqual(["pd:EmailAddress"]);
  });
});

describe("Ruby email predicates", () => {
  it("are yes/no checks in Ruby, and optional fields in TypeScript", () => {
    expect(ids("reply_to = if inbox.email?")).toEqual([]);
    expect(matchPiiSignalsInFile({ filePath: "lib/user.ts", content: "  email?: string" }).map((hit) => hit.id)).toEqual(["pd:EmailAddress"]);
  });
});
