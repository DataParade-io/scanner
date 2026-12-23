import { buildPersonalDataInventoryFromIngest, ensureDeclarationEngine } from "../../../src/eval-layers/personal-data-inventory";
import { getFileLanguage } from "../../../src/ingest/file-system";
import { schemaFileKind } from "../../../src/ingest/schema-files";
import { GROUP_CONCEPTS, lookAlikes, positives } from "./plain-names.cases";

// The names that say their type alone are line rules (pii-signals); the short words and the logins of a system are
// decided from the parsed store (stored-field-decisions). The cases run through the inventory, which does both.
beforeAll(async () => {
  await ensureDeclarationEngine();
}, 60_000);

const hitIds = (filePath: string, content: string): Set<string> => {
  const language = getFileLanguage(filePath) ?? "text";
  const file = { path: filePath, name: filePath.split("/").pop() as string, language, content, size: content.length } as Parameters<typeof buildPersonalDataInventoryFromIngest>[0][number];
  const kind = schemaFileKind(filePath);
  const schemaFiles = kind ? [{ path: filePath, kind, content }] : [];
  return new Set(buildPersonalDataInventoryFromIngest([file], [], schemaFiles).hits.map((hit) => hit.id));
};

describe("plainly named stored fields: a declared field", () => {
  it.each(positives.map((c) => [`${c.group}: ${c.name}`, c] as const))("%s", (_name, c) => {
    expect([c.code, hitIds(c.file, c.code).has(c.concept)]).toEqual([c.code, true]);
  });
});

describe("plainly named stored fields: the same word in another meaning", () => {
  it.each(lookAlikes.map((c) => [`${c.group}: ${c.name}`, c] as const))("%s", (_name, c) => {
    const ids = hitIds(c.file, c.code);
    expect([c.code, GROUP_CONCEPTS[c.group].filter((concept) => ids.has(concept))]).toEqual([c.code, []]);
  });
});

describe("the login of a system is not the login of a person", () => {
  const fillable = (table: string): string =>
    ["    protected $fillable = [", "        'name', 'host', 'username', 'password', 'max_databases',", "    ];", "", `class ${table} extends Model`, "{", "}"].join("\n");
  const sqlTable = (table: string): string =>
    [`create table ${table} (`, "  id bigint primary key,", "  host varchar(255),", "  port int,", "  username varchar(64),", "  password varchar(255)", ");"].join("\n");

  it.each([
    ["php model of a database host", "app/Models/DatabaseHost.php", fillable("DatabaseHost")],
    ["php model of a mail server", "app/Models/SmtpServer.php", fillable("SmtpServer")],
    ["sql table of proxies", "db/schema.sql", sqlTable("proxy_hosts")],
  ])("%s", (_name, file, code) => {
    const ids = hitIds(file, code);
    expect([ids.has("pd:Username"), ids.has("pd:Password")]).toEqual([false, false]);
  });

  it.each([
    ["php model of a person", "app/Models/Member.php", fillable("Member")],
    ["sql table of people", "db/schema.sql", sqlTable("members")],
    ["a server class far below", "app/Models/Member.php", `${fillable("Member")}\n${"\n".repeat(30)}class wp_atom_server {`],
    ["the word class in a comment", "app/models/member.rb", "  # the class registry (see below)\n  validates :username, :password, presence: true"],
  ])("%s", (_name, file, code) => {
    const ids = hitIds(file, code);
    expect([ids.has("pd:Username"), ids.has("pd:Password")]).toEqual([true, true]);
  });
});
