import { countWork } from "./stored-field-work";
import type { FileInfo } from "../core/types/file";
import type { ColumnCandidate } from "./column-catalog";
import { firstSpanValue, spanHits, storedHas, storedValue } from "./stored-field-rules";

/**
 * Schemas that are written as a comment, a list or an operation (KDATAP-ac0e6f): a Rails annotate
 * block, PHPDoc `@property` lines and Eloquent attribute lists, the properties of Entity Framework
 * entities, and the operations of a Django migration. What each of them looks like is in
 * patterns/stored-fields.rules.yaml; this module walks the text around the matches (the lines of a
 * block, the brackets of a list, the braces of a class). All candidates are only for the stored-field
 * list: the concept catalog never reads them.
 */

/** A file read in part: some of its schema was found and some could not be read. */
export interface PartialSource {
  file: string;
  line: number;
  style: string;
  detail: string;
  store?: string;
  /** Said only when no other source gave a field to this store (a copy of a comment in a factory needs no note). */
  onlyWithoutFields?: boolean;
}

const ALL_TYPES = { allTypesOnly: true } as const;

/** 1-based line of each offset, by binary search over the line starts. */
const lineIndexes = new WeakMap<object, (offset: number) => number>();

/** The line index of a file, built once for each file. */
function fileLines(file: FileInfo): { lineOf: (offset: number) => number; lines: string[] } {
  let lineOf = lineIndexes.get(file);
  if (!lineOf) {
    lineOf = lineIndex(file.content);
    lineIndexes.set(file, lineOf);
  }
  let lines = fileLineText.get(file);
  if (!lines) {
    lines = file.content.split("\n");
    fileLineText.set(file, lines);
  }
  return { lineOf, lines };
}
const fileLineText = new WeakMap<object, string[]>();

function lineIndex(text: string): (offset: number) => number {
  countWork("lineIndexChars", text.length);
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}

function isIdentifier(text: string): boolean {
  if (text === "" || !(text[0] === "_" || (text[0].toLowerCase() !== text[0].toUpperCase()))) return false;
  for (const char of text) if (!(char === "_" || char === "." || (char >= "0" && char <= "9") || char.toLowerCase() !== char.toUpperCase())) return false;
  return true;
}

/** The end of a quoted string that starts at `start` (the offset of its closing quote), or -1. */
function stringEnd(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === quote) return i;
    else if (text[i] === "\n" && quote !== "`") return -1;
  }
  return -1;
}

/** The offset of the bracket that closes the one before `from` (depth 1), or -1. Quotes are skipped. */
function closingBracket(text: string, from: number, comment: "//" | "#" = "//"): number {
  let depth = 1;
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (text.startsWith(comment, i)) {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (comment === "//" && char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) {
        countWork("ruleChars", text.length - from);
        return -1;
      }
      i = end + 1;
    } else if (char === "'" || char === '"') {
      const end = stringEnd(text, i);
      if (end < 0) {
        countWork("ruleChars", text.length - from);
        return -1;
      }
      i = end;
    } else if (char === "[" || char === "(" || char === "{") depth += 1;
    else if (char === "]" || char === ")" || char === "}") {
      depth -= 1;
      if (depth === 0) {
        countWork("ruleChars", i - from);
        return i;
      }
    }
  }
  countWork("ruleChars", text.length - from);
  return -1;
}

/**
 * Where each `{` of a C# file closes, found in one pass (quotes and comments skipped). A brace that never closes is
 * left out. Looking for the closing brace of every class on its own would read the rest of the file for each class.
 */
const braceMaps = new WeakMap<object, Map<number, number>>();
function braceMap(file: FileInfo): Map<number, number> {
  const known = braceMaps.get(file);
  if (known) return known;
  const text = file.content;
  countWork("ruleChars", text.length);
  const out = new Map<number, number>();
  const stack: Array<{ char: string; at: number }> = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 1;
    } else if (char === "'" || char === '"') {
      const end = stringEnd(text, i);
      if (end < 0) continue;
      i = end;
    } else if (char === "[" || char === "(" || char === "{") stack.push({ char, at: i });
    else if (char === "]" || char === ")" || char === "}") {
      const top = stack.pop();
      if (top?.char === "{") out.set(top.at, i);
    }
  }
  braceMaps.set(file, out);
  return out;
}

// ---- Rails annotate comments ----------------------------------------------------------------

function annotateCandidates(file: FileInfo, partial: PartialSource[], modelNames: () => Set<string>): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  // A copy of the comment in a form object, a serializer or a factory describes the model, not a table of its own.
  // A model is a class of a models folder, one that inherits from a record or model base, or from a known model.
  const isModel =
    storedHas(file.path, "model_folder_path") ||
    spanHits(file.content, "ruby_model_class", "ruby").length > 0 ||
    spanHits(file.content, "ruby_class_base", "ruby").some((base) => base.value !== undefined && modelNames().has(base.value));
  const lines = file.content.split("\n");
  const lineOf = lineIndex(file.content);
  const tables = spanHits(file.content, "rails_annotate_table", "ruby");
  const tableLines = new Set(tables.map((table) => lineOf(table.index)));
  if (!isModel) {
    // The block lists columns, and no model reads them: said, unless another source gave the table its fields.
    for (const table of tables) {
      if (table.value === undefined) continue;
      let columns = 0;
      for (let number = lineOf(table.index) + 1; number <= lines.length; number += 1) {
        const text = lines[number - 1].trim();
        if (!text.startsWith("#") || tableLines.has(number) || spanHits(text, "rails_annotate_end", "ruby").length > 0) break;
        if (firstSpanValue(text, "rails_annotate_column", "ruby") !== undefined) columns += 1;
      }
      if (columns > 0) {
        partial.push({
          file: file.path,
          line: lineOf(table.index),
          style: "rails-annotate-comment",
          store: table.value,
          onlyWithoutFields: true,
          detail: `The comment above lists the columns of "${table.value}", and the scanner did not read it because the file is no model it knows.`,
        });
      }
    }
    return out;
  }
  for (const table of tables) {
    if (table.value === undefined) continue;
    let unread = 0;
    const found = out.length;
    for (let number = lineOf(table.index) + 1; number <= lines.length; number += 1) {
      const text = lines[number - 1].trim();
      // A block ends at the first line that is no comment, at its index list, or at the next block.
      if (!text.startsWith("#") || tableLines.has(number) || spanHits(text, "rails_annotate_end", "ruby").length > 0) break;
      const column = firstSpanValue(text, "rails_annotate_column", "ruby");
      if (column !== undefined) {
        const type = firstSpanValue(text, "rails_annotate_type", "ruby");
        out.push({ table: table.value, column, ...(type ? { type } : {}), file: file.path, line: number, evidence: "comment-schema", style: "rails-annotate", ...ALL_TYPES });
      } else if (text.slice(1).trim() !== "" && spanHits(text, "rails_annotate_heading", "ruby").length === 0) unread += 1;
    }
    // Foreign key lines name columns too; a column that no column line lists is still a field.
    const listed = new Set(out.slice(found).map((candidate) => candidate.column));
    for (let number = lineOf(table.index) + 1; number <= lines.length; number += 1) {
      const text = lines[number - 1].trim();
      if (!text.startsWith("#") || tableLines.has(number)) break;
      const column = firstSpanValue(text, "rails_annotate_foreign_key", "ruby");
      if (column === undefined || listed.has(column)) continue;
      const target = firstSpanValue(text, "rails_annotate_foreign_key_target", "ruby");
      listed.add(column);
      out.push({ table: table.value, column, ...(target ? { references: target } : {}), file: file.path, line: number, evidence: "comment-schema", style: "rails-annotate", ...ALL_TYPES });
    }
    if (unread > 0 || out.length === found) {
      partial.push({
        file: file.path,
        line: lineOf(table.index),
        style: "rails-annotate-comment",
        store: table.value,
        detail: out.length === found ? `The annotate block of "${table.value}" lists no column the scanner could read.` : `The annotate block of "${table.value}" has ${unread} line${unread === 1 ? "" : "s"} the scanner could not read.`,
      });
    }
  }
  return out;
}

// ---- PHP models: @property lines and attribute lists ----------------------------------------

/** The strings of a PHP array that name a column: the keys of a keyed array, the items of a list. */
function arrayNames(text: string, from: number): Array<{ name: string; offset: number }> {
  const out: Array<{ name: string; offset: number }> = [];
  let depth = 1;
  let inValue = false;
  for (let i = from; i < text.length && depth > 0; i += 1) {
    const char = text[i];
    if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (char === "'" || char === '"') {
      const end = stringEnd(text, i);
      if (end < 0) break;
      if (depth === 1) {
        let next = end + 1;
        while (text[next] === " " || text[next] === "\t" || text[next] === "\n" || text[next] === "\r") next += 1;
        const key = text.startsWith("=>", next);
        const name = text.slice(i + 1, end);
        if ((key || !inValue) && isIdentifier(name)) out.push({ name, offset: i + 1 });
      }
      i = end;
    } else if (char === "[" || char === "(") depth += 1;
    else if (char === "]" || char === ")") depth -= 1;
    else if (char === "=" && text[i + 1] === ">" && depth === 1) {
      inValue = true;
      i += 1;
    } else if (char === "," && depth === 1) inValue = false;
  }
  return out;
}

function phpCandidates(file: FileInfo): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  const classes = spanHits(file.content, "php_class_decl", "php").filter((c) => c.value !== undefined);
  if (classes.length === 0) return out;
  const lineOf = lineIndex(file.content);
  const classAt = (offset: number): string | undefined => {
    const before = [...classes].reverse().find((c) => c.index <= offset);
    return (before ?? classes.find((c) => c.index > offset))?.value;
  };
  const lines = file.content.split("\n");
  // A plain class can list @property lines without storing them; they are read in a file that shows a model.
  const isModel = spanHits(file.content, "php_model_evidence", "php").length > 0;
  // A model that names its table (`$table = 'rental_leases'`) is that table, as its migration says.
  const tables = spanHits(file.content, "php_table_name", "php").filter((t) => t.value !== undefined);
  const tableOf = (model: string): { table: string } | Record<string, never> => {
    const own = tables.find((t) => classAt(t.index) === model);
    return own?.value ? { table: own.value } : {};
  };
  for (const tag of isModel ? spanHits(file.content, "php_property_tag", "php") : []) {
    const model = classAt(tag.index);
    if (!model || tag.value === undefined) continue;
    const line = lineOf(tag.index);
    const type = firstSpanValue(lines[line - 1] ?? "", "php_property_type", "php");
    out.push({ model, ...tableOf(model), column: tag.value, ...(type ? { type } : {}), file: file.path, line, evidence: "comment-schema", style: "phpdoc-property", ...ALL_TYPES });
  }
  for (const list of spanHits(file.content, "php_model_list", "php")) {
    const model = classAt(list.index);
    if (!model) continue;
    for (const { name, offset } of arrayNames(file.content, list.end)) {
      out.push({ model, ...tableOf(model), column: name, file: file.path, line: lineOf(offset), evidence: "orm-field", style: "laravel-model-list", ...ALL_TYPES });
    }
  }
  return out;
}

// ---- Entity Framework -----------------------------------------------------------------------

interface CSharpClass {
  file: FileInfo;
  name: string;
  /** The namespace the file declares; classes of one name in two namespaces are two classes. */
  namespace: string;
  base?: string;
  body: { from: number; to: number };
}

function csharpClasses(file: FileInfo): CSharpClass[] {
  const out: CSharpClass[] = [];
  const namespace = firstSpanValue(file.content, "csharp_namespace", "csharp") ?? "";
  for (const decl of spanHits(file.content, "csharp_class_decl", "csharp")) {
    if (decl.value === undefined) continue;
    const open = file.content.indexOf("{", decl.end);
    if (open < 0) continue;
    const close = braceMap(file).get(open) ?? -1;
    if (close < 0) continue;
    const base = firstSpanValue(file.content.slice(decl.index, open), "csharp_class_base", "csharp");
    out.push({ file, name: decl.value, namespace, ...(base ? { base } : {}), body: { from: open + 1, to: close } });
  }
  return out;
}

function entityFrameworkCandidates(files: readonly FileInfo[], partial: PartialSource[]): ColumnCandidate[] {
  const csharp = files.filter((file) => file.language === "csharp" && file.content.length > 0);
  const named: Array<{ name: string; from: FileInfo; line: number }> = [];
  for (const file of csharp) {
    if (!file.content.includes("Entity") && !file.content.includes("DbSet") && !file.content.includes("DbContext")) continue;
    const { lineOf } = fileLines(file);
    for (const hit of spanHits(file.content, "ef_entity", "csharp")) if (hit.value !== undefined) named.push({ name: hit.value, from: file, line: lineOf(hit.index) });
  }
  if (named.length === 0) return [];
  const classes = csharp.flatMap(csharpClasses);
  const byName = new Map<string, CSharpClass[]>();
  for (const cls of classes) {
    const list = byName.get(cls.name);
    if (list) list.push(cls);
    else byName.set(cls.name, [cls]);
  }
  // The namespaces a file reads names from: its own and the ones above it, its using directives, and the global usings of the scan.
  const globals = new Set<string>();
  for (const file of csharp) for (const hit of spanHits(file.content, "csharp_global_using", "csharp")) if (hit.value) globals.add(hit.value);
  const readsFrom = new Map<FileInfo, Set<string>>();
  const aliasesOf = new Map<FileInfo, Map<string, string>>();
  const namespacesOf = (file: FileInfo): Set<string> => {
    let known = readsFrom.get(file);
    if (!known) {
      const own = firstSpanValue(file.content, "csharp_namespace", "csharp") ?? "";
      known = new Set([own, ...globals, ...spanHits(file.content, "csharp_using", "csharp").flatMap((hit) => (hit.value ? [hit.value] : []))]);
      for (let at = own.lastIndexOf("."); at > 0; at = own.lastIndexOf(".", at - 1)) known.add(own.slice(0, at));
      readsFrom.set(file, known);
    }
    return known;
  };
  // `using CustomerEntity = Shop.Domain.Customer;` gives a class another name.
  const aliasTarget = (name: string, file: FileInfo): string => {
    let known = aliasesOf.get(file);
    if (!known) {
      const targets = new Map(spanHits(file.content, "csharp_using_alias_target", "csharp").map((hit) => [hit.index, hit.value]));
      known = new Map(spanHits(file.content, "csharp_using_alias", "csharp").flatMap((hit) => (hit.value && targets.get(hit.index) ? [[hit.value, targets.get(hit.index) as string] as [string, string]] : [])));
      aliasesOf.set(file, known);
    }
    return known.get(name) ?? name;
  };
  /** The class a name stands for in a file: the one of the qualified namespace, else the one of a namespace the file reads. Undefined when no class or more than one fits. */
  const resolve = (written: string, from: FileInfo): { found?: CSharpClass; ambiguous: boolean } => {
    const reference = aliasTarget(written, from);
    const at = reference.lastIndexOf(".");
    const name = reference.slice(at + 1);
    const candidates = byName.get(name) ?? [];
    if (candidates.length === 0) return { ambiguous: false };
    let fits = candidates;
    if (at >= 0) {
      const qualifier = reference.slice(0, at);
      fits = candidates.filter((cls) => cls.namespace === qualifier || cls.namespace.endsWith(`.${qualifier}`));
    } else if (candidates.length > 1) {
      const reads = namespacesOf(from);
      fits = candidates.filter((cls) => reads.has(cls.namespace));
    }
    return fits.length === 1 ? { found: fits[0], ambiguous: false } : { ambiguous: fits.length > 1 || candidates.length > 1 };
  };
  // The entity classes and the base classes they inherit columns from.
  const entities = new Set<CSharpClass>();
  const pending: CSharpClass[] = [];
  const sayAmbiguous = new Set<string>();
  for (const site of named) {
    const { found, ambiguous } = resolve(site.name, site.from);
    const written = aliasTarget(site.name, site.from);
    if (found) pending.push(found);
    else if (ambiguous) {
      const key = `${site.from.path}\u0000${site.name}`;
      if (!sayAmbiguous.has(key)) {
        sayAmbiguous.add(key);
        partial.push({ file: site.from.path, line: site.line, style: "ef-core-entity", store: written.slice(written.lastIndexOf(".") + 1), detail: `The entity class "${written}" exists in more than one namespace and the scanner could not tell which one is meant, so its columns are not listed.` });
      }
    } else {
      const key = `${site.from.path}\u0000${site.name}`;
      if (!sayAmbiguous.has(key)) {
        sayAmbiguous.add(key);
        partial.push({ file: site.from.path, line: site.line, style: "ef-core-entity", store: written.slice(written.lastIndexOf(".") + 1), detail: `The entity class "${written}" is named here and its source is not in the scan, so its columns are not listed.` });
      }
    }
  }
  while (pending.length > 0) {
    const cls = pending.pop() as CSharpClass;
    if (entities.has(cls)) continue;
    entities.add(cls);
    if (cls.base) {
      const { found } = resolve(cls.base, cls.file);
      if (found) pending.push(found);
    }
  }
  // A property that an entity configuration says is owned holds a value object; its class is read as an entity too.
  const owned = new Set<string>();
  for (const file of csharp) for (const hit of spanHits(file.content, "ef_owned", "csharp")) if (hit.value !== undefined) owned.add(hit.value);
  if (owned.size > 0) {
    for (const cls of [...entities]) {
      const body = cls.file.content.slice(cls.body.from, cls.body.to);
      for (const property of spanHits(body, "csharp_property", "csharp")) {
        if (property.value === undefined || !owned.has(property.value)) continue;
        const type = firstSpanValue(body.slice(property.index, property.end), "csharp_property_type", "csharp");
        const { found } = type === undefined ? {} : resolve(type, cls.file);
        if (found) entities.add(found);
      }
    }
  }
  const out: ColumnCandidate[] = [];
  for (const cls of entities) {
    const body = cls.file.content.slice(cls.body.from, cls.body.to);
    const { lineOf, lines } = fileLines(cls.file);
    for (const property of spanHits(body, "csharp_property", "csharp")) {
      if (property.value === undefined) continue;
      const line = lineOf(cls.body.from + property.index);
      const text = lines[line - 1] ?? "";
      const type = firstSpanValue(body.slice(property.index, property.end), "csharp_property_type", "csharp");
      // The attribute lines above the property (`[Required]`, `[NotMapped]`, `[Column("x")]`) and any on its own line.
      let attributes = text;
      for (let above = line - 2; above >= 0 && line - 2 - above < 8 && (lines[above] ?? "").trim().startsWith("["); above -= 1) attributes += `\n${lines[above]}`;
      if (spanHits(attributes, "csharp_not_mapped", "csharp").length > 0) continue;
      const column = firstSpanValue(attributes, "csharp_column_name", "csharp") ?? property.value;
      // A property typed with a class of the scan (a related entity, a collection of them, an owned value object) stores no column of this table.
      const plain = (type ?? "").endsWith("?") ? (type ?? "").slice(0, -1) : (type ?? "");
      const element = storedValue(plain, "csharp_collection_type") ?? plain;
      if (byName.has(element.slice(element.lastIndexOf(".") + 1)) && element.slice(element.lastIndexOf(".") + 1) !== cls.name) continue;
      out.push({ table: cls.name, model: cls.name, column, ...(type ? { type } : {}), file: cls.file.path, line, evidence: "orm-field", style: "ef-entity", ...ALL_TYPES });
    }
  }
  return out;
}

// ---- Django migrations ----------------------------------------------------------------------

type DjangoOperation =
  | { kind: "create"; index: number; model: string; candidates: ColumnCandidate[] }
  | { kind: "add"; index: number; model: string; candidate: ColumnCandidate }
  | { kind: "remove"; index: number; model: string; column: string }
  | { kind: "rename_field"; index: number; model: string; column: string; to: string }
  | { kind: "rename_model"; index: number; model: string; to: string }
  | { kind: "delete"; index: number; model: string };

interface DjangoMigration {
  file: FileInfo;
  /** The label of the app: the folder above `migrations`. */
  app: string;
  /** The name of the migration, from its file name. */
  name: string;
  dependencies: Array<{ app: string; name: string }>;
  operations: DjangoOperation[];
}

function djangoMigration(file: FileInfo, partial: PartialSource[]): DjangoMigration | undefined {
  const path = file.path.split("\\").join("/");
  const at = path.lastIndexOf("migrations/");
  if (at < 0) return undefined;
  const folders = path.slice(0, at).split("/").filter((part) => part !== "");
  const fileName = path.slice(at + "migrations/".length);
  const migrationName = fileName.endsWith(".py") ? fileName.slice(0, -3) : fileName;
  if (migrationName.includes("/")) return undefined;
  const operations: DjangoOperation[] = [];
  const lineOf = lineIndex(file.content);
  const creates = spanHits(file.content, "django_migration_create_model", "python");
  const opens = spanHits(file.content, "django_migration_fields_open", "python");
  creates.forEach((create, position) => {
    if (create.value === undefined) return;
    const limit = creates[position + 1]?.index ?? file.content.length;
    const open = opens.find((o) => o.index > create.index && o.index < limit);
    if (!open) return;
    const close = closingBracket(file.content, open.end, "#");
    if (close < 0) return;
    const made: ColumnCandidate[] = [];
    let unread = 0;
    let depth = 0;
    let stray = false;
    for (let i = open.end; i < close; i += 1) {
      const char = file.content[i];
      if (char === "#") {
        while (i < close && file.content[i] !== "\n") i += 1;
      } else if (char === "'" || char === '"') {
        const end = stringEnd(file.content, i);
        if (end < 0) break;
        i = end;
      } else if (char === "(" || char === "[" || char === "{") {
        if (char === "(" && depth === 0) {
          const end = closingBracket(file.content, i + 1, "#");
          if (end < 0) break;
          const item = file.content.slice(i, end + 1);
          const name = firstSpanValue(item, "django_migration_field_name", "python");
          const type = firstSpanValue(item, "django_migration_field_type", "python");
          if (name === undefined) unread += 1;
          else if (type !== "ManyToManyField") made.push({ table: create.value, model: create.value, column: name, ...(type ? { type } : {}), file: file.path, line: lineOf(i), evidence: "migration", style: "django-migration", ...ALL_TYPES });
          i = end;
        } else depth += 1;
      } else if (char === "]" || char === ")" || char === "}") depth -= 1;
      else if (depth === 0 && char === ",") {
        if (stray) unread += 1;
        stray = false;
      } else if (depth === 0 && char !== " " && char !== "\n" && char !== "\t" && char !== "\r") stray = true;
    }
    // An item that is no field tuple (`*EXTRA_FIELDS`, a call that makes one) may hold fields the scan cannot see.
    if (stray) unread += 1;
    if (unread > 0) {
      partial.push({ file: file.path, line: lineOf(create.index), style: "django-migration", store: create.value, detail: `The migration that creates "${create.value}" has ${unread} field${unread === 1 ? "" : "s"} the scanner could not read.` });
    }
    operations.push({ kind: "create", index: create.index, model: create.value, candidates: made });
  });
  const keyed = (signal: string): Map<number, string | undefined> => new Map(spanHits(file.content, signal, "python").map((hit) => [hit.index, hit.value]));
  const addNames = keyed("django_migration_add_field_name");
  const addTypes = keyed("django_migration_add_field_type");
  for (const hit of spanHits(file.content, "django_migration_add_field_model", "python")) {
    const column = addNames.get(hit.index);
    if (hit.value === undefined || column === undefined) continue;
    const type = addTypes.get(hit.index);
    if (type === "ManyToManyField") continue;
    operations.push({ kind: "add", index: hit.index, model: hit.value, candidate: { table: hit.value, model: hit.value, column, ...(type ? { type } : {}), file: file.path, line: lineOf(hit.index), evidence: "migration", style: "django-migration", ...ALL_TYPES } });
  }
  const removeNames = keyed("django_migration_remove_field_name");
  for (const hit of spanHits(file.content, "django_migration_remove_field_model", "python")) {
    const column = removeNames.get(hit.index);
    if (hit.value && column) operations.push({ kind: "remove", index: hit.index, model: hit.value, column });
  }
  const oldNames = keyed("django_migration_rename_field_old");
  const newNames = keyed("django_migration_rename_field_new");
  for (const hit of spanHits(file.content, "django_migration_rename_field_model", "python")) {
    const from = oldNames.get(hit.index);
    const to = newNames.get(hit.index);
    if (hit.value && from && to) operations.push({ kind: "rename_field", index: hit.index, model: hit.value, column: from, to });
  }
  const renamedTo = keyed("django_migration_rename_model_new");
  for (const hit of spanHits(file.content, "django_migration_rename_model_old", "python")) {
    const to = renamedTo.get(hit.index);
    if (hit.value && to) operations.push({ kind: "rename_model", index: hit.index, model: hit.value, to });
  }
  for (const hit of spanHits(file.content, "django_migration_delete_model", "python")) if (hit.value) operations.push({ kind: "delete", index: hit.index, model: hit.value });
  operations.sort((a, b) => a.index - b.index);
  // The migrations this one needs to run after: `dependencies = [("shop", "0001_initial")]`.
  const dependencies: Array<{ app: string; name: string }> = [];
  for (const open of spanHits(file.content, "django_migration_dependencies_open", "python")) {
    const close = closingBracket(file.content, open.end, "#");
    if (close < 0) continue;
    const region = file.content.slice(open.end, close);
    const names = keyed2(region, "django_migration_dependency_name");
    for (const hit of spanHits(region, "django_migration_dependency_app", "python")) {
      const name = names.get(hit.index);
      if (hit.value && name) dependencies.push({ app: hit.value, name });
    }
  }
  return { file, app: folders[folders.length - 1] ?? "", name: migrationName, dependencies, operations };
}

function keyed2(text: string, signal: string): Map<number, string | undefined> {
  return new Map(spanHits(text, signal, "python").map((hit) => [hit.index, hit.value]));
}

/** The number a migration name starts with (`0002_add_phone`), or undefined. */
function migrationNumber(name: string): number | undefined {
  let digits = 0;
  while (digits < name.length && name[digits] >= "0" && name[digits] <= "9") digits += 1;
  return digits > 0 && name[digits] === "_" ? Number(name.slice(0, digits)) : undefined;
}

/**
 * The columns that the migrations of a scan leave: each app's migrations are replayed in order (its dependencies,
 * then the numbers in the names), so a field that a later migration removes or renames, and a model that it
 * deletes, are not listed as they were created. An app whose order cannot be told is replayed by number and said
 * to be uncertain.
 */
function djangoCandidates(files: readonly FileInfo[], partial: PartialSource[]): ColumnCandidate[] {
  const migrations: DjangoMigration[] = [];
  for (const file of files) {
    if (file.language !== "python" || !file.path.includes("migrations/") || !file.content.includes("migrations.")) continue;
    const migration = djangoMigration(file, partial);
    if (migration) migrations.push(migration);
  }
  if (migrations.length === 0) return [];
  const nodes = new Map<string, DjangoMigration>(migrations.map((m) => [`${m.app}/${m.name}`, m]));
  const after = new Map<string, Set<string>>();
  const before = new Map<string, number>();
  for (const key of nodes.keys()) {
    after.set(key, new Set());
    before.set(key, 0);
  }
  const edge = (from: string, to: string): void => {
    if (from === to || !nodes.has(from) || !nodes.has(to) || after.get(from)?.has(to)) return;
    after.get(from)?.add(to);
    before.set(to, (before.get(to) ?? 0) + 1);
  };
  const apps = new Map<string, DjangoMigration[]>();
  for (const migration of migrations) apps.set(migration.app, [...(apps.get(migration.app) ?? []), migration]);
  const uncertain = new Map<string, DjangoMigration>();
  for (const [app, own] of apps) {
    const numbered = own.filter((m) => migrationNumber(m.name) !== undefined).sort((a, b) => (migrationNumber(a.name) as number) - (migrationNumber(b.name) as number) || a.name.localeCompare(b.name));
    for (let i = 1; i < numbered.length; i += 1) edge(`${app}/${numbered[i - 1].name}`, `${app}/${numbered[i].name}`);
    for (const m of own) {
      for (const dependency of m.dependencies) {
        // A dependency on a migration that is not in the scan: the history before it is missing.
        if (dependency.app === app && !nodes.has(`${dependency.app}/${dependency.name}`) && dependency.name !== "__first__") uncertain.set(app, m);
        edge(`${dependency.app}/${dependency.name}`, `${app}/${m.name}`);
      }
    }
    if (own.length !== numbered.length && own.length > 1) uncertain.set(app, own.find((m) => migrationNumber(m.name) === undefined) as DjangoMigration);
  }
  const ready = [...nodes.keys()].filter((key) => before.get(key) === 0).sort();
  const order: DjangoMigration[] = [];
  while (ready.length > 0) {
    const key = ready.shift() as string;
    order.push(nodes.get(key) as DjangoMigration);
    for (const next of [...(after.get(key) ?? [])].sort()) {
      before.set(next, (before.get(next) ?? 1) - 1);
      if (before.get(next) === 0) {
        // Kept in order by a search for the place, not by sorting the list again for each migration.
        let low = 0;
        let high = ready.length;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (ready[mid] < next) low = mid + 1;
          else high = mid;
        }
        ready.splice(low, 0, next);
      }
    }
  }
  if (order.length < nodes.size) {
    // A cycle: the order cannot be told. The rest follow by app and number.
    const placed = new Set(order);
    for (const m of [...migrations].sort((a, b) => a.app.localeCompare(b.app) || (migrationNumber(a.name) ?? 0) - (migrationNumber(b.name) ?? 0))) {
      if (!placed.has(m)) {
        order.push(m);
        uncertain.set(m.app, m);
      }
    }
  }
  for (const [app, example] of uncertain) {
    partial.push({ file: example.file.path, line: 1, style: "django-migration", detail: `The migrations of the app "${app}" could not be put in order, so a field that one of them removes or renames may still be listed.` });
  }
  interface ModelState { name: string; fields: Map<string, ColumnCandidate> }
  const state = new Map<string, Map<string, ModelState>>();
  const modelsOf = (app: string): Map<string, ModelState> => {
    let known = state.get(app);
    if (!known) {
      known = new Map();
      state.set(app, known);
    }
    return known;
  };
  const key = (name: string): string => name.toLowerCase();
  for (const migration of order) {
    const models = modelsOf(migration.app);
    for (const op of migration.operations) {
      const model = key(op.model);
      if (op.kind === "create") models.set(model, { name: op.model, fields: new Map(op.candidates.map((c) => [key(c.column), c])) });
      else if (op.kind === "add") {
        const own = models.get(model) ?? { name: op.model, fields: new Map<string, ColumnCandidate>() };
        own.fields.set(key(op.candidate.column), op.candidate);
        models.set(model, own);
      } else if (op.kind === "remove") models.get(model)?.fields.delete(key(op.column));
      else if (op.kind === "rename_field") {
        const own = models.get(model);
        const field = own?.fields.get(key(op.column));
        if (own && field) {
          own.fields.delete(key(op.column));
          own.fields.set(key(op.to), { ...field, column: op.to });
        }
      } else if (op.kind === "rename_model") {
        const own = models.get(model);
        if (own) {
          models.delete(model);
          models.set(key(op.to), { ...own, name: op.to });
        }
      } else models.delete(model);
    }
  }
  const out: ColumnCandidate[] = [];
  for (const models of state.values()) {
    for (const own of models.values()) for (const field of own.fields.values()) out.push({ ...field, table: own.name, model: own.name });
  }
  return out;
}

/** The candidates that these comment, list and operation sources give, and the files they only partly read. */
export function sourceCandidates(files: readonly FileInfo[]): { candidates: ColumnCandidate[]; partial: PartialSource[] } {
  const candidates: ColumnCandidate[] = [];
  const partial: PartialSource[] = [];
  // The classes of the model files, by name: a class that inherits from one is a model too (found once, when needed).
  let known: Set<string> | undefined;
  const modelNames = (): Set<string> => {
    if (known) return known;
    known = new Set();
    for (const file of files) {
      if (file.language !== "ruby" || !file.content.includes("class")) continue;
      if (!storedHas(file.path, "model_folder_path") && spanHits(file.content, "ruby_model_class", "ruby").length === 0) continue;
      for (const hit of spanHits(file.content, "ruby_class_name", "ruby")) if (hit.value !== undefined) known.add(hit.value);
    }
    return known;
  };
  for (const file of files) {
    if (file.language === "ruby" && file.content.includes("Table name")) candidates.push(...annotateCandidates(file, partial, modelNames));
    else if (file.language === "php" && (file.content.includes("@property") || file.content.includes("$") || file.content.includes("#["))) candidates.push(...phpCandidates(file));
  }
  candidates.push(...djangoCandidates(files, partial));
  candidates.push(...entityFrameworkCandidates(files, partial));
  return { candidates, partial };
}
