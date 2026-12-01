import fs from "fs";
import os from "os";
import path from "path";

import {
  DEFAULT_EXCLUDED_FILE_GLOBS,
  shouldSkipDirectoryName,
} from "../../../src/patterns/scan-exclusions";
import { ingestFileSystem } from "../../../src/ingest/file-system";

describe("patterns/scan-exclusions", () => {
  it("skips __stories__ and storybook-static directory names", () => {
    expect(shouldSkipDirectoryName("__stories__")).toBe(true);
    expect(shouldSkipDirectoryName("storybook-static")).toBe(true);
    expect(shouldSkipDirectoryName("__tests__")).toBe(true);
    expect(shouldSkipDirectoryName("src")).toBe(false);
  });

  it("skips dependency, build output and cache directories", () => {
    for (const name of [
      "node_modules",
      ".next",
      ".nuxt",
      ".svelte-kit",
      ".turbo",
      ".vercel",
      ".git",
      "dist",
      "build",
      "out",
      "coverage",
      ".cache",
      "vendor",
      "storybook-static",
    ]) {
      expect(shouldSkipDirectoryName(name)).toBe(true);
    }
  });

  it("skips .storybook as a hidden directory", () => {
    expect(shouldSkipDirectoryName(".storybook")).toBe(true);
  });

  it("excludes Storybook story files via default file globs", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-cli-stories-"));
    try {
      fs.mkdirSync(path.join(tempRoot, "src"), { recursive: true });
      fs.mkdirSync(path.join(tempRoot, "__stories__"), { recursive: true });
      fs.writeFileSync(path.join(tempRoot, "src", "app.ts"), "export {};\n", "utf8");
      fs.writeFileSync(
        path.join(tempRoot, "Button.stories.tsx"),
        "export default {};\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(tempRoot, "__stories__", "Demo.stories.tsx"),
        "export default {};\n",
        "utf8",
      );

      const files = await ingestFileSystem(tempRoot, {
        excludePaths: [...DEFAULT_EXCLUDED_FILE_GLOBS],
        maxFileCount: 100,
      });
      const paths = files.map((f) => f.path);

      expect(paths).toContain("src/app.ts");
      expect(paths).not.toContain("Button.stories.tsx");
      expect(paths.some((p) => p.includes("__stories__"))).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("skips __stories__ directories even without explicit file globs", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-cli-stories-dir-"));
    try {
      fs.mkdirSync(path.join(tempRoot, "src"), { recursive: true });
      fs.mkdirSync(path.join(tempRoot, "__stories__"), { recursive: true });
      fs.writeFileSync(path.join(tempRoot, "src", "app.ts"), "export {};\n", "utf8");
      fs.writeFileSync(
        path.join(tempRoot, "__stories__", "only-in-stories.ts"),
        "export {};\n",
        "utf8",
      );

      const files = await ingestFileSystem(tempRoot, { maxFileCount: 100 });
      const paths = files.map((f) => f.path);

      expect(paths).toContain("src/app.ts");
      expect(paths.some((p) => p.includes("__stories__"))).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
  it("skips e2e-tests and e2e_tests folders", () => {
    expect(shouldSkipDirectoryName("e2e-tests")).toBe(true);
    expect(shouldSkipDirectoryName("e2e_tests")).toBe(true);
  });

  it("does not ingest translation catalogs, Go tests or RSpec specs, but keeps code beside them", async () => {
    const temporaryRepositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dp-translation-catalogs-"));
    const writeRepositoryFile = (relativePath: string, content: string): void => {
      fs.mkdirSync(path.dirname(path.join(temporaryRepositoryRoot, relativePath)), { recursive: true });
      fs.writeFileSync(path.join(temporaryRepositoryRoot, relativePath), content, "utf8");
    };
    try {
      writeRepositoryFile("config/locales/de.yml", "de:\n  ssn: Sozialversicherungsnummer\n");
      writeRepositoryFile("app/javascript/mastodon/locales/de.json", '{"ssn": "Sozialversicherungsnummer"}\n');
      writeRepositoryFile("locales/en.json", '{"ssn": "Social security number"}\n');
      writeRepositoryFile("src/i18n/fr/messages.yaml", "ssn: numero\n");
      writeRepositoryFile("src/i18n/index.ts", "export const ssnLabel = 'ssn';\n");
      writeRepositoryFile("server/store/user_store_test.go", "package store\n");
      writeRepositoryFile("server/store/user_store.go", "package store\n");
      writeRepositoryFile("spec/models/user_spec.rb", "describe User do; end\n");
      writeRepositoryFile("app/models/user.rb", "class User; end\n");

      const ingestResult = await ingestFileSystem(temporaryRepositoryRoot, {
        excludePaths: [...DEFAULT_EXCLUDED_FILE_GLOBS],
      });
      const ingestedPaths = ingestResult.map((file) => file.path).sort();
      expect(ingestedPaths).toEqual(["app/models/user.rb", "server/store/user_store.go", "src/i18n/index.ts"]);
    } finally {
      fs.rmSync(temporaryRepositoryRoot, { recursive: true, force: true });
    }
  });
});
