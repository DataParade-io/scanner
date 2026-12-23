import { countWork } from "./stored-field-work";
import type { FileInfo } from "../core/types/file";
import type { ColumnCandidate } from "./column-catalog";
import { firstSpanValue, spanHits, storedValue } from "./stored-field-rules";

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
      if (end < 0) return -1;
      i = end + 1;
    } else if (char === "'" || char === '"') {
      const end = stringEnd(text, i);
      if (end < 0) return -1;
      i = end;
    } else if (char === "[" || char === "(" || char === "{") depth += 1;
    else if (char === "]" || char === ")" || char === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// ---- Rails annotate comments ----------------------------------------------------------------

function annotateCandidates(file: FileInfo, partial: PartialSource[]): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  const lines = file.content.split("\n");
  const lineOf = lineIndex(file.content);
  for (const table of spanHits(file.content, "rails_annotate_table", "ruby")) {
    if (table.value === undefined) continue;
    let unread = 0;
    const found = out.length;
    for (let number = lineOf(table.index) + 1; number <= lines.length; number += 1) {
      const text = lines[number - 1].trim();
      if (!text.startsWith("#") || firstSpanValue(text, "rails_annotate_end", "ruby") !== undefined || spanHits(text, "rails_annotate_end", "ruby").length > 0) break;
      const column = firstSpanValue(text, "rails_annotate_column", "ruby");
      if (column !== undefined) {
        const type = firstSpanValue(text, "rails_annotate_type", "ruby");
        out.push({ table: table.value, column, ...(type ? { type } : {}), file: file.path, line: number, evidence: "comment-schema", style: "rails-annotate", ...ALL_TYPES });
      } else if (text.slice(1).trim() !== "") unread += 1;
    }
    // Foreign key lines name columns too; a column that no column line lists is still a field.
    const listed = new Set(out.slice(found).map((candidate) => candidate.column));
    for (let number = lineOf(table.index) + 1; number <= lines.length; number += 1) {
      const text = lines[number - 1].trim();
      if (!text.startsWith("#")) break;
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
  for (const tag of isModel ? spanHits(file.content, "php_property_tag", "php") : []) {
    const model = classAt(tag.index);
    if (!model || tag.value === undefined) continue;
    const line = lineOf(tag.index);
    const type = firstSpanValue(lines[line - 1] ?? "", "php_property_type", "php");
    out.push({ model, column: tag.value, ...(type ? { type } : {}), file: file.path, line, evidence: "comment-schema", style: "phpdoc-property", ...ALL_TYPES });
  }
  for (const list of spanHits(file.content, "php_model_list", "php")) {
    const model = classAt(list.index);
    if (!model) continue;
    for (const { name, offset } of arrayNames(file.content, list.end)) {
      out.push({ model, column: name, file: file.path, line: lineOf(offset), evidence: "orm-field", style: "laravel-model-list", ...ALL_TYPES });
    }
  }
  return out;
}

// ---- Entity Framework -----------------------------------------------------------------------

interface CSharpClass {
  file: FileInfo;
  name: string;
  base?: string;
  body: { from: number; to: number };
}

function csharpClasses(file: FileInfo): CSharpClass[] {
  const out: CSharpClass[] = [];
  for (const decl of spanHits(file.content, "csharp_class_decl", "csharp")) {
    if (decl.value === undefined) continue;
    const open = file.content.indexOf("{", decl.end);
    if (open < 0) continue;
    const close = closingBracket(file.content, open + 1);
    if (close < 0) continue;
    const base = firstSpanValue(file.content.slice(decl.index, open), "csharp_class_base", "csharp");
    out.push({ file, name: decl.value, ...(base ? { base } : {}), body: { from: open + 1, to: close } });
  }
  return out;
}

function entityFrameworkCandidates(files: readonly FileInfo[], partial: PartialSource[]): ColumnCandidate[] {
  const csharp = files.filter((file) => file.language === "csharp" && file.content.length > 0);
  const named = new Map<string, { file: string; line: number }>();
  for (const file of csharp) {
    if (!file.content.includes("Entity") && !file.content.includes("DbSet") && !file.content.includes("DbContext")) continue;
    const lineOf = lineIndex(file.content);
    for (const hit of spanHits(file.content, "ef_entity", "csharp")) if (hit.value !== undefined && !named.has(hit.value)) named.set(hit.value, { file: file.path, line: lineOf(hit.index) });
  }
  if (named.size === 0) return [];
  const classes = csharp.flatMap(csharpClasses);
  const byName = new Map<string, CSharpClass[]>();
  for (const cls of classes) byName.set(cls.name, [...(byName.get(cls.name) ?? []), cls]);
  // The entity classes and the base classes they inherit columns from.
  const entities = new Set<string>();
  const pending = [...named.keys()];
  while (pending.length > 0) {
    const name = pending.pop() as string;
    if (entities.has(name)) continue;
    entities.add(name);
    for (const cls of byName.get(name) ?? []) if (cls.base) pending.push(cls.base);
  }
  // A property that an entity configuration says is owned holds a value object; its class is read as an entity too.
  const owned = new Set<string>();
  for (const file of csharp) for (const hit of spanHits(file.content, "ef_owned", "csharp")) if (hit.value !== undefined) owned.add(hit.value);
  if (owned.size > 0) {
    for (const name of [...entities]) {
      for (const cls of byName.get(name) ?? []) {
        const body = cls.file.content.slice(cls.body.from, cls.body.to);
        for (const property of spanHits(body, "csharp_property", "csharp")) {
          if (property.value === undefined || !owned.has(property.value)) continue;
          const type = firstSpanValue(body.slice(property.index, property.end), "csharp_property_type", "csharp");
          if (type !== undefined && byName.has(type)) entities.add(type);
        }
      }
    }
  }
  for (const [name, site] of named) {
    if (!byName.has(name)) {
      partial.push({ file: site.file, line: site.line, style: "ef-core-entity", store: name, detail: `The entity class "${name}" is named here and its source is not in the scan, so its columns are not listed.` });
    }
  }
  const out: ColumnCandidate[] = [];
  for (const name of entities) {
    for (const cls of byName.get(name) ?? []) {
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
        if (byName.has(element) && element !== name) continue;
        out.push({ table: cls.name, model: cls.name, column, ...(type ? { type } : {}), file: cls.file.path, line, evidence: "orm-field", style: "ef-entity", ...ALL_TYPES });
      }
    }
  }
  return out;
}

// ---- Django migrations ----------------------------------------------------------------------

function djangoMigrationCandidates(file: FileInfo, partial: PartialSource[]): ColumnCandidate[] {
  if (!file.path.includes("migrations/")) return [];
  const out: ColumnCandidate[] = [];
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
          else if (type !== "ManyToManyField") out.push({ table: create.value, model: create.value, column: name, ...(type ? { type } : {}), file: file.path, line: lineOf(i), evidence: "migration", style: "django-migration", ...ALL_TYPES });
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
  });
  const models = spanHits(file.content, "django_migration_add_field_model", "python");
  const names = new Map(spanHits(file.content, "django_migration_add_field_name", "python").map((hit) => [hit.index, hit.value]));
  const types = new Map(spanHits(file.content, "django_migration_add_field_type", "python").map((hit) => [hit.index, hit.value]));
  for (const model of models) {
    const column = names.get(model.index);
    if (model.value === undefined || column === undefined) continue;
    const type = types.get(model.index);
    if (type === "ManyToManyField") continue;
    out.push({ table: model.value, model: model.value, column, ...(type ? { type } : {}), file: file.path, line: lineOf(model.index), evidence: "migration", style: "django-migration", ...ALL_TYPES });
  }
  return out;
}

/** What the later operations of the migrations of a scan took away: the fields and models of a CreateModel or AddField that no longer exist. */
function djangoUndone(files: readonly FileInfo[]): (candidate: ColumnCandidate) => ColumnCandidate | undefined {
  const folded = (name: string): string => name.toLowerCase();
  const deleted = new Set<string>();
  const removed = new Set<string>();
  const renamedFields = new Map<string, string>();
  const renamedModels = new Map<string, string>();
  for (const file of files) {
    if (file.language !== "python" || !file.path.includes("migrations/") || !file.content.includes("migrations.")) continue;
    const pairs = (first: string, second: string): Array<[string, string]> => {
      const names = new Map(spanHits(file.content, second, "python").map((hit) => [hit.index, hit.value]));
      return spanHits(file.content, first, "python").flatMap((hit) => (hit.value !== undefined && names.get(hit.index) !== undefined ? [[hit.value, names.get(hit.index) as string] as [string, string]] : []));
    };
    for (const hit of spanHits(file.content, "django_migration_delete_model", "python")) if (hit.value) deleted.add(folded(hit.value));
    for (const [model, name] of pairs("django_migration_remove_field_model", "django_migration_remove_field_name")) removed.add(`${folded(model)}.${folded(name)}`);
    const oldNames = new Map(spanHits(file.content, "django_migration_rename_field_old", "python").map((hit) => [hit.index, hit.value]));
    const newNames = new Map(spanHits(file.content, "django_migration_rename_field_new", "python").map((hit) => [hit.index, hit.value]));
    for (const hit of spanHits(file.content, "django_migration_rename_field_model", "python")) {
      const from = oldNames.get(hit.index);
      const to = newNames.get(hit.index);
      if (hit.value && from && to) renamedFields.set(`${folded(hit.value)}.${folded(from)}`, to);
    }
    for (const [from, to] of pairs("django_migration_rename_model_old", "django_migration_rename_model_new")) renamedModels.set(folded(from), to);
  }
  return (candidate) => {
    const model = candidate.model ?? candidate.table ?? "";
    if (deleted.has(folded(model))) return undefined;
    const moved = renamedModels.get(folded(model));
    const key = `${folded(model)}.${folded(candidate.column)}`;
    if (removed.has(key)) return undefined;
    const column = renamedFields.get(key) ?? candidate.column;
    return { ...candidate, column, ...(moved ? { table: moved, model: moved } : {}) };
  };
}

/** The candidates that these comment, list and operation sources give, and the files they only partly read. */
export function sourceCandidates(files: readonly FileInfo[]): { candidates: ColumnCandidate[]; partial: PartialSource[] } {
  const candidates: ColumnCandidate[] = [];
  const partial: PartialSource[] = [];
  for (const file of files) {
    if (file.language === "ruby" && file.content.includes("Table name")) candidates.push(...annotateCandidates(file, partial));
    else if (file.language === "php" && (file.content.includes("@property") || file.content.includes("$") || file.content.includes("#["))) candidates.push(...phpCandidates(file));
    else if (file.language === "python" && file.content.includes("migrations.")) candidates.push(...djangoMigrationCandidates(file, partial));
  }
  const undone = djangoUndone(files);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    if (candidates[i].style !== "django-migration") continue;
    const kept = undone(candidates[i]);
    if (kept) candidates[i] = kept;
    else candidates.splice(i, 1);
  }
  candidates.push(...entityFrameworkCandidates(files, partial));
  return { candidates, partial };
}
