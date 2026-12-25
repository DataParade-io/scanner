import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStoredFields } from "../../../src/analyze/stored-fields";
import { judgeStore, renderStore } from "../../../src/analyze/field-decisions";
import { buildPersonalDataInventoryFromIngest, ensureDeclarationEngine } from "../../../src/eval-layers/personal-data-inventory";
import { ingestFileSystemWithOutcomes } from "../../../src/ingest/file-system";
import { readSchemaFiles } from "../../../src/ingest/schema-files";
import { storeCases } from "./stored-field-decisions.cases";

beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

type Row = { text: string; label: string; line: number };

/** The scan path of the CLI: write the file under a root, ingest it, read its schema files, build the inventory and the list. */
async function scan(filePath: string, content: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "stored-field-case-"));
  try {
    const target = path.join(root, filePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    const ingest = await ingestFileSystemWithOutcomes(root);
    const schemaFiles = await readSchemaFiles(root);
    const inventory = buildPersonalDataInventoryFromIngest(ingest.files, ingest.outcomes, schemaFiles);
    const { storedFields } = buildStoredFields({ files: inventory.files, schemaFiles, hits: inventory.hits, decisions: inventory.fieldDecisions, components: [], ...(inventory.storedCatalog ? { catalog: inventory.storedCatalog } : {}) });
    const personalLines = new Set(storedFields.filter((f) => f.state === "personal").flatMap((f) => f.locations.filter((l) => l.file === filePath).map((l) => l.line)));
    return { inventory, personalLines, storedFields };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("stored fields decided from their store", () => {
  const rows = (path: string, all: Array<[string, string]>, label: string): Row[] =>
    all.map(([text, l], index) => ({ text, label: l, line: index + 1 })).filter((r) => r.label === label && path !== "");

  it.each(storeCases.map((c) => [c.path, c] as const))("positives and look-alikes of %s", async (_path, c) => {
    const content = c.rows.map(([text]) => text).join("\n");
    const { inventory, personalLines } = await scan(c.path, content);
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

  it("ends the line of a field that points at another table with that table, without its module", () => {
    expect(renderStore("BanLog", [{ name: "performedBy", text: "x", references: "auth.User" }])[1]).toBe("performed_by\t-\tx\t-> user");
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

describe("the state of a field the code does not settle", () => {
  const fieldsOf = async (path: string, content: string) => {
    const { inventory, storedFields } = await scan(path, content);
    return { inventory, of: (name: string) => storedFields.find((f) => f.name === name) };
  };

  it("lists free text, open JSON and an unclear name as possible, with the reason, and adds no occurrence for them", async () => {
    const { inventory, of } = await fieldsOf(
      "db/schema.sql",
      [
        "CREATE TABLE tickets (",
        "  id BIGINT,",
        "  internal_notes TEXT,",
        "  payload JSONB,",
        "  created_by VARCHAR(50),",
        "  contact_email VARCHAR(255),",
        "  state VARCHAR(20),",
        "  display_options JSONB,",
        "  priority INTEGER",
        ");",
      ].join("\n"),
    );
    expect(of("internal_notes")).toMatchObject({ state: "possible", types: [], possibleTypes: [], reasons: [{ ruleId: "stored-field-decisions/free-text" }], producedByRules: ["stored-field-decisions/free-text"] });
    expect(of("payload")).toMatchObject({ state: "possible" });
    expect(of("created_by")).toMatchObject({ state: "possible", types: [], possibleTypes: ["pd:UID"] });
    expect(of("contact_email")).toMatchObject({ state: "personal", possibleTypes: [] });
    for (const name of ["state", "display_options", "priority"]) expect(of(name)).toMatchObject({ state: "unknown", reasons: [] });
    expect(inventory.hits.map((h) => h.evidence.startLine)).toEqual([6]);
  });

  it("lists a field a rule ruled out as not personal, with the reason", async () => {
    const { of } = await fieldsOf("db/schema.sql", ["CREATE TABLE products (", "  id BIGINT,", "  name VARCHAR(50),", "  description TEXT,", "  price DECIMAL", ");"].join("\n"));
    expect(of("name")).toMatchObject({ state: "not_personal", types: [], possibleTypes: [], reasons: [{ ruleId: "stored-field-decisions/name-of-a-thing" }] });
    expect(of("description")).toMatchObject({ state: "unknown" });
  });
});
