import { buildStoredFields } from "../../../src/analyze/stored-fields";
import { judgeStore, renderStore } from "../../../src/analyze/field-decisions";
import { buildPersonalDataInventoryFromIngest, ensureDeclarationEngine } from "../../../src/eval-layers/personal-data-inventory";
import { getFileLanguage } from "../../../src/ingest/file-system";
import { schemaFileKind } from "../../../src/ingest/schema-files";
import { storeCases } from "./stored-field-decisions.cases";

beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

type Row = { text: string; label: string; line: number };

function scan(path: string, content: string) {
  const file = { path, name: path.split("/").pop() as string, language: getFileLanguage(path) ?? "text", content, size: content.length } as Parameters<
    typeof buildPersonalDataInventoryFromIngest
  >[0][number];
  const kind = schemaFileKind(path);
  const schemaFiles = kind ? [{ path, kind, content }] : [];
  const inventory = buildPersonalDataInventoryFromIngest([file], [], schemaFiles);
  const { storedFields } = buildStoredFields({ files: [file], schemaFiles, hits: inventory.hits, components: [] });
  const personalLines = new Set(storedFields.filter((f) => f.state === "personal").flatMap((f) => f.locations.filter((l) => l.file === path).map((l) => l.line)));
  return { inventory, personalLines };
}

describe("stored fields decided from their store", () => {
  const rows = (path: string, all: Array<[string, string]>, label: string): Row[] =>
    all.map(([text, l], index) => ({ text, label: l, line: index + 1 })).filter((r) => r.label === label && path !== "");

  it.each(storeCases.map((c) => [c.path, c] as const))("positives and look-alikes of %s", (_path, c) => {
    const content = c.rows.map(([text]) => text).join("\n");
    const { inventory, personalLines } = scan(c.path, content);
    const hitOn = (line: number): boolean => inventory.hits.some((h) => h.evidence.startLine <= line && h.evidence.endLine >= line && (h.location !== "comment" || h.declaredBy !== undefined));
    for (const row of rows(c.path, c.rows, "P")) expect([row.text, hitOn(row.line), personalLines.has(row.line)]).toEqual([row.text, true, true]);
    for (const row of rows(c.path, c.rows, "N")) expect([row.text, hitOn(row.line), personalLines.has(row.line)]).toEqual([row.text, false, false]);
  });
});

describe("the rules of a store", () => {
  const verdict = (store: string, fields: Array<[string, string?]>, name: string, concept: string) =>
    judgeStore(store, fields.map(([n, text]) => ({ name: n, type: "string", text }))).find((v) => v.name === name && v.concept === concept);

  it("writes a store as a header and one line per field, in snake case", () => {
    expect(renderStore("LoginAttempts", [{ name: "ipAddress", type: "string", text: "@Column()" }, { name: "id" }])).toEqual([
      "# store: login_attempts",
      "ipAddress\tstring\t@Column()".replace("ipAddress", "ip_address"),
      "id\t-\t",
    ]);
  });

  it("decides a network address by the fields beside it", () => {
    expect(verdict("login_events", [["email"], ["ip"]], "ip", "pd:IPAddress")?.state).toBe("personal");
    expect(verdict("servers", [["hostname"], ["ip"], ["port"]], "ip", "pd:IPAddress")?.state).toBe("not_personal");
  });

  it("leaves a name undecided, with the reason, when nothing in the table says", () => {
    const v = verdict("things", [["ip"]], "ip", "pd:IPAddress");
    expect(v?.state).toBe("undecided");
    expect(v?.reason).toMatch(/nothing in the table says/);
  });

  it("reads the default of a state as the status of a thing", () => {
    expect(verdict("tickets", [["state", "default 'pending'"]], "state", "pd:Region")?.state).toBe("not_personal");
    expect(verdict("addresses", [["street"], ["city"], ["state"]], "state", "pd:Region")?.state).toBe("personal");
  });

  it("keeps a table of two kinds undecided when no neighbour is an address field", () => {
    expect(verdict("orders", [["street"], ["total"], ["created_at"], ["paid_at"], ["state"]], "state", "pd:Region")?.state).toBe("undecided");
  });

  it("takes the login of a system out, and keeps a person's", () => {
    expect(verdict("database_hosts", [["host"], ["port"], ["username"], ["password"]], "username", "pd:Username")?.state).toBe("not_personal");
    expect(verdict("database_hosts", [["host"], ["email"], ["username"]], "username", "pd:Username")?.state).not.toBe("not_personal");
  });
});
