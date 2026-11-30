import { matchPiiSignalsInFile } from "../../../src/pii-signals/match-pii-signals";

const hits = (line: string): string[] => matchPiiSignalsInFile({ filePath: "lib/a.ts", content: line }).map((hit) => hit.id);

describe("flag and action names around a concept", () => {
  it("does not count flags and actions as values", () => {
    for (const line of ["hideOrganizerEmail: true", "noEmail = true", "normalizeEmail(x)", "canSendCalVideoTranscriptionEmails: true"]) {
      expect(hits(line)).not.toContain("pd:EmailAddress");
    }
  });

  it("still counts values, getters, checks and mail calls", () => {
    for (const line of ["secondaryEmail = y", "getDefaultEmail()", "validations: { isEmail: true }", "await this.mailer.sendMail({ from })"]) {
      expect(hits(line)).toContain("pd:EmailAddress");
    }
  });
});

describe("translation keys", () => {
  it("ignores keys passed to translation calls and keeps other dotted keys", () => {
    expect(hits("I18n.t('conversations.reply.email.header')")).not.toContain("pd:EmailAddress");
    expect(hits("config('mail.from.address')")).toContain("pd:EmailAddress");
  });
});

describe("paths and prose messages", () => {
  it("ignores module paths and prose messages, keeps SQL, labels and interpolated messages", () => {
    expect(hits("require('../../services/email-service')")).not.toContain("pd:EmailAddress");
    expect(hits("x = 'Email not found.'")).not.toContain("pd:EmailAddress");
    expect(hits("db.raw('select email from users')")).toContain("pd:EmailAddress");
    expect(hits("label: 'Email address'")).toContain("pd:EmailAddress");
    expect(hits("logger.info(`Logout failed for ${channel.email}.`)")).toContain("pd:EmailAddress");
  });
});
