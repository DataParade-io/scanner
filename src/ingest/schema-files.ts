import { promises as fs } from "fs";
import * as path from "path";
import {
  DEFAULT_EXCLUDED_FILE_GLOBS,
  shouldSkipDirectoryName,
} from "../patterns/scan-exclusions";
import { signalsOf } from "../data-flow/rule-signals";
import { isExcludedByUserPatterns } from "./file-system";
import {
  gitignoreRulesForDir,
  isPathIgnored,
  type IgnoreRule,
  toPosixPath,
} from "./gitignore";

/**
 * Storage schema files (KDATAP-fded10): Prisma schemas, SQL DDL, and Rails and Laravel
 * migrations, the places many
 * repositories declare their tables when no ORM model in code does. They are read for the
 * column catalog only, never ingested for detection, so they add declared columns without
 * adding occurrences to any layer.
 */
export interface SchemaFile {
  /** Path relative to the scan root, POSIX separators. */
  path: string;
  content: string;
  kind: "prisma" | "sql" | "rails" | "laravel";
}

const MAX_SCHEMA_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SCHEMA_FILES = 5_000;

/**
 * Test, fixture, seed, example and infrastructure directories hold sample or test-server
 * schemas (supabase-js `infra/db/00-schema.sql` is the auth server's test database), not
 * the storage the application declares.
 */
const isNonAppDirectory = (name: string): boolean => signalsOf("path-conventions").has(name, "non_app_directory");

export function schemaFileKind(filePath: string): SchemaFile["kind"] | undefined {
  const posix = toPosixPath(filePath);
  const ext = path.extname(posix).toLowerCase();
  if (ext === ".prisma") return "prisma";
  if (ext === ".sql") return "sql";
  // Rails: db/schema.rb and db/migrate/*.rb; Laravel: database/migrations/*.php.
  const paths = signalsOf("path-conventions");
  if (paths.has(posix, "rails_schema_file")) return "rails";
  if (paths.has(posix, "laravel_migration_file")) return "laravel";
  return undefined;
}

export interface ReadSchemaFilesOptions {
  /** The scan's exclude patterns (`--exclude`); the default file globs are always added. */
  excludePaths?: readonly string[];
}

/**
 * Every `*.prisma` and `*.sql` file under the root, outside excluded, test and fixture
 * directories. Uses the same pruning as ingest: default excluded directories, the exclude
 * patterns and `.gitignore` are applied to each directory before it is entered.
 */
export async function readSchemaFiles(
  rootPath: string,
  options: ReadSchemaFilesOptions = {},
): Promise<SchemaFile[]> {
  const root = path.resolve(rootPath);
  const excludePaths = [...DEFAULT_EXCLUDED_FILE_GLOBS, ...(options.excludePaths ?? [])];
  const out: SchemaFile[] = [];
  const walk = async (dir: string, parentRules: IgnoreRule[]): Promise<void> => {
    if (out.length >= MAX_SCHEMA_FILES) return;
    let entries;
    let rules: IgnoreRule[];
    try {
      rules = await gitignoreRulesForDir(dir, parentRules);
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = toPosixPath(path.relative(root, full));
      if (entry.isDirectory()) {
        if (shouldSkipDirectoryName(entry.name) || isNonAppDirectory(entry.name)) continue;
        if (isExcludedByUserPatterns(rel, true, excludePaths)) continue;
        if (isPathIgnored(full, true, rules)) continue;
        await walk(full, rules);
      } else if (entry.isFile()) {
        const kind = schemaFileKind(rel);
        if (!kind) continue;
        if (isExcludedByUserPatterns(rel, false, excludePaths)) continue;
        if (isPathIgnored(full, false, rules)) continue;
        try {
          const stat = await fs.stat(full);
          if (stat.size > MAX_SCHEMA_FILE_BYTES) continue;
          out.push({ path: rel, content: await fs.readFile(full, "utf8"), kind });
        } catch {
          /* unreadable files are skipped */
        }
        if (out.length >= MAX_SCHEMA_FILES) return;
      }
    }
  };
  await walk(root, []);
  return out;
}
