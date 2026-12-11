import type { DetectedComponent } from "../../../src/core/types/component";
import type { FileInfo } from "../../../src/core/types/file";
import fs from "fs";
import path from "path";
import { resolveComponentForEvidence } from "../../../src/data-flow/component-evidence-resolution";
import {
  detectIntraComponentLineage,
  enclosingScopeFinder,
} from "../../../src/data-flow/intra-component-lineage";
import {
  hasIntraComponentTransformationEvidence,
  hasPersonalDataRouteReference,
  inferFlowTypeFromSpan,
} from "../../../src/data-flow/transformation-patterns";

function makeComponent(
  overrides: Partial<DetectedComponent> &
    Pick<DetectedComponent, "id" | "name" | "type">,
): DetectedComponent {
  return {
    id: overrides.id,
    name: overrides.name,
    type: overrides.type,
    subType: overrides.subType,
    confidence: overrides.confidence ?? 0.9,
    detectedFrom: overrides.detectedFrom ?? [],
    sourceLocations: overrides.sourceLocations ?? [],
    properties: overrides.properties ?? {},
    description: overrides.description,
    dataFlowIds: overrides.dataFlowIds,
  };
}

function makeFile(path: string, content: string, language: FileInfo["language"] = "go"): FileInfo {
  return {
    path,
    name: path.split("/").pop() ?? path,
    content,
    language,
    size: content.length,
  };
}

function findMaterializedCacheEntry(
  cacheRoot: string,
  prefix: string,
): string | undefined {
  if (!fs.existsSync(cacheRoot)) {
    return undefined;
  }
  return fs.readdirSync(cacheRoot).find((entry) => entry.startsWith(prefix));
}

describe("data-flow/intra-component-lineage", () => {
  describe("transformation gates", () => {
    it("accepts bcrypt password hashing spans", () => {
      const span = "hash, err := bcrypt.GenerateFromPassword([]byte(password), cost)";
      const context = "func setValue(password string) {\n" + span;
      expect(hasIntraComponentTransformationEvidence(span, context)).toBe(true);
      expect(inferFlowTypeFromSpan(span, context)).toBe("data_transfer");
    });

    it("accepts ORM model field declarations", () => {
      const span = "    email = models.EmailField(unique=True)";
      const context = "class User(models.Model):\n" + span;
      expect(hasIntraComponentTransformationEvidence(span, context)).toBe(true);
      expect(inferFlowTypeFromSpan(span, context)).toBe("database_query");
    });

    it("accepts JWT signing spans", () => {
      const span = "token := jwt.Sign(claims, tokenKey)";
      const context = "func newAuthToken(tokenKey string) {\n" + span;
      expect(hasIntraComponentTransformationEvidence(span, context)).toBe(true);
    });

    it("accepts Rails webhook route declarations", () => {
      const span = '    post "webhooks/mailgun" => "webhooks#mailgun"';
      expect(hasIntraComponentTransformationEvidence(span, span)).toBe(true);
    });

    it("accepts Rails resources routes for personal-data resources", () => {
      const span = "      resources :users, id: RouteFormat.username, only: %i[index destroy]";
      expect(hasIntraComponentTransformationEvidence(span, span)).toBe(true);
    });

    it("accepts nested lines inside a personal-data resources route block", () => {
      const span = "        collection do";
      const context = [
        "      resources :users, id: RouteFormat.username, only: %i[index destroy] do",
        span,
      ].join("\n");
      expect(hasPersonalDataRouteReference(span, context)).toBe(true);
    });

    it("accepts lookup query spans", () => {
      const span = "  user = User.find_by_email(email)";
      const context = "def lookup_user(email)\n" + span;
      expect(hasIntraComponentTransformationEvidence(span, context)).toBe(true);
    });

    it("accepts model callbacks and validations, and not association declarations", () => {
      const context = "class User < ActiveRecord::Base\n";
      for (const span of ["  validates :email, presence: true", "  after_create :send_welcome_email", "  has_secure_password"]) {
        expect(hasIntraComponentTransformationEvidence(span, context + span)).toBe(true);
      }
      for (const span of ["  has_many :sessions", "  belongs_to :customer", "  has_one :user_password", "  has_and_belongs_to_many :emails"]) {
        expect(hasIntraComponentTransformationEvidence(span, context + span)).toBe(false);
      }
    });

    it("accepts argon2 password hashing spans", () => {
      const span = "  hash = await argon2.hash(password)";
      const context = "async function setPassword(password) {\n" + span;
      expect(hasIntraComponentTransformationEvidence(span, context)).toBe(true);
    });
  });

  describe("component evidence resolution", () => {
    it("skips ambiguous equally tight component matches", () => {
      const evidence = { filePath: "core/auth.go", startLine: 10, endLine: 10 };
      const components = [
        makeComponent({
          id: "cmp_a",
          name: "Auth A",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "core/auth.go", startLine: 1, endLine: 20 },
          ],
        }),
        makeComponent({
          id: "cmp_b",
          name: "Auth B",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "core/auth.go", startLine: 1, endLine: 20 },
          ],
        }),
      ];

      expect(resolveComponentForEvidence(components, evidence)).toBeUndefined();
    });

    it("prefers the smallest overlapping component span", () => {
      const evidence = { filePath: "core/auth.go", startLine: 10, endLine: 10 };
      const components = [
        makeComponent({
          id: "cmp_wide",
          name: "Wide",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "core/auth.go", startLine: 1, endLine: 100 },
          ],
        }),
        makeComponent({
          id: "cmp_tight",
          name: "Tight",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "core/auth.go", startLine: 8, endLine: 12 },
          ],
        }),
      ];

      expect(resolveComponentForEvidence(components, evidence)?.id).toBe("cmp_tight");
    });
  });

  describe("detectIntraComponentLineage", () => {
    it("emits a self-loop flow for password bcrypt hashing", () => {
      const file = makeFile(
        "core/field_password.go",
        [
          "func setValue(password string) {",
          "  hash, err := bcrypt.GenerateFromPassword([]byte(password), 10)",
          "}",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "auth_service",
          name: "Auth Service",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "core/field_password.go", startLine: 1, endLine: 3 },
          ],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBeGreaterThanOrEqual(1);
      expect(flows.every((flow) => flow.sourceComponentId === "auth_service")).toBe(true);
      expect(flows.every((flow) => flow.targetComponentId === "auth_service")).toBe(true);
      expect(flows[0]?.type).toBe("data_transfer");
      expect(flows[0]?.dataCategories).toContain("pd:Password");
      expect(flows[0]?.confidence).toBe(0.75);
    });

    it("emits a self-loop flow for ORM email field persistence", () => {
      const file: FileInfo = {
        path: "saleor/account/models.py",
        name: "models.py",
        language: "python",
        size: 0,
        content: [
          "class User(models.Model):",
          "    email = models.EmailField(unique=True)",
          "    name = models.CharField(max_length=255)",
        ].join("\n"),
      };
      file.size = file.content.length;

      const components = [
        makeComponent({
          id: "customer_actor",
          name: "Customer",
          type: "actor",
          subType: "customer",
          sourceLocations: [
            { filePath: "saleor/account/models.py", startLine: 1, endLine: 3 },
          ],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBeGreaterThanOrEqual(1);
      expect(flows.every((flow) => flow.sourceComponentId === "customer_actor")).toBe(true);
      expect(flows.every((flow) => flow.targetComponentId === "customer_actor")).toBe(true);
      expect(flows[0]?.type).toBe("database_query");
      expect(flows[0]?.dataCategories).toContain("pd:EmailAddress");
    });

    it("emits a self-loop flow for JWT signing with tokenKey", () => {
      const file = makeFile(
        "core/record_tokens.go",
        [
          "func newAuthToken(tokenKey string) {",
          "  claims := jwt.MapClaims{\"sub\": tokenKey}",
          "  token := jwt.Sign(claims, secret)",
          "}",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "jwt_auth",
          name: "JWT Auth",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "core/record_tokens.go", startLine: 1, endLine: 4 },
          ],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBeGreaterThanOrEqual(1);
      const selfLoop = flows.find(
        (flow) =>
          flow.sourceComponentId === "jwt_auth" &&
          flow.targetComponentId === "jwt_auth",
      );
      expect(selfLoop).toBeDefined();
      expect(selfLoop?.type).toBe("data_transfer");
    });

    it("skips spans with ambiguous component ownership", () => {
      const file = makeFile(
        "core/auth.go",
        "password := bcrypt.Hash(input.password)",
      );
      const components = [
        makeComponent({
          id: "cmp_a",
          name: "Auth A",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: "core/auth.go", startLine: 1, endLine: 1 }],
        }),
        makeComponent({
          id: "cmp_b",
          name: "Auth B",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: "core/auth.go", startLine: 1, endLine: 1 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows).toHaveLength(0);
    });

    it("emits one self-loop per enclosing scope (best evidence line)", () => {
      const file = makeFile(
        "core/auth.go",
        [
          "func hashPassword(password string) {",
          "  hash, err := bcrypt.GenerateFromPassword([]byte(password), 10)",
          "}",
          "func verifyPassword(password string) {",
          "  ok := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password))",
          "}",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "auth_service",
          name: "Auth Service",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: "core/auth.go", startLine: 1, endLine: 6 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBe(2);
      const lines = flows.map((flow) => flow.sourceLocation?.startLine).sort();
      expect(new Set(lines).size).toBe(2);
    });

    it("emits a self-loop flow for SaveAsync session handling", () => {
      const file = makeFile(
        "services/session.ts",
        [
          "async function persistSession(userId: string, sessionToken: string) {",
          "  await sessionStore.SaveAsync(userId, sessionToken);",
          "}",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "session_store",
          name: "Session Store",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: "services/session.ts", startLine: 1, endLine: 3 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBeGreaterThanOrEqual(1);
    });

    it("emits a self-loop flow for Rails session_store initializer", () => {
      const file = makeFile(
        "config/initializers/100-session_store.rb",
        [
          "# frozen_string_literal: true",
          "",
          "Rails.application.config.session_store :cookie_store, key: \"_forum_session\"",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "session_auth",
          name: "discourse_cookie_store",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [
            { filePath: "config/initializers/100-session_store.rb", startLine: 3, endLine: 3 },
          ],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBeGreaterThanOrEqual(1);
      expect(flows[0]?.sourceComponentId).toBe("session_auth");
      expect(flows[0]?.targetComponentId).toBe("session_auth");
      expect(flows[0]?.sourceLocation?.startLine).toBe(3);
      expect(flows[0]?.dataCategories).toContain("dpx:SessionToken");
    });

    it("emits a self-loop flow for validates :email in model", () => {
      const file = makeFile(
        "app/models/user_email.rb",
        [
          "class UserEmail < ApplicationRecord",
          "  validates :email, presence: true",
          "end",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "user_email_model",
          name: "UserEmail",
          type: "asset",
          subType: "database",
          sourceLocations: [{ filePath: "app/models/user_email.rb", startLine: 1, endLine: 1 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows.length).toBeGreaterThanOrEqual(1);
      expect(flows[0]?.sourceLocation?.startLine).toBe(2);
      expect(flows[0]?.dataCategories).toContain("pd:EmailAddress");
    });

    it("scopes Ruby def bodies to matching end keyword", () => {
      const file = makeFile(
        "app/models/session.rb",
        [
          "class Session < ActiveRecord::Base",
          "  def self.generate(email)",
          "    new(email: email).save()",
          "  end",
          "",
          "  def self.lookup(email)",
          "    user = find_by_email(email)",
          "    user.touch",
          "  end",
          "end",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "auth_lookup",
          name: "lookup",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: "app/models/session.rb", startLine: 6, endLine: 6 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      const lookupFlow = flows.find(
        (flow) =>
          flow.sourceLocation &&
          flow.sourceLocation.startLine <= 7 &&
          flow.sourceLocation.endLine >= 7,
      );
      const generateFlow = flows.find((flow) => flow.sourceLocation?.startLine === 3);
      expect(lookupFlow).toBeDefined();
      expect(lookupFlow?.sourceLocation?.endLine).toBeLessThanOrEqual(9);
      expect(generateFlow).toBeDefined();
      expect(generateFlow?.sourceLocation?.endLine).toBeLessThanOrEqual(4);
    });


    it("collects session-only categories for session/sso route declarations", () => {
      const file = makeFile(
        "config/routes.rb",
        [
          '  post "webhooks/sendgrid" => "webhooks#sendgrid"',
          '  get "session/sso" => "session#sso"',
          '  get "session/current" => "session#current"',
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "sso_api",
          name: "SSO API",
          type: "asset",
          subType: "api",
          sourceLocations: [{ filePath: "config/routes.rb", startLine: 2, endLine: 2 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      const ssoFlow = flows.find((flow) => flow.sourceLocation?.startLine === 2);
      expect(ssoFlow).toBeDefined();
      expect(ssoFlow?.dataCategories).toEqual(["dpx:SessionToken"]);
    });

    it("emits a self-loop flow for after_create on User model", () => {
      const file = makeFile(
        "app/models/user.rb",
        [
          "class User < ApplicationRecord",
          "  after_create :create_user_stat",
          "end",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "user_actor",
          name: "User",
          type: "actor",
          subType: "customer",
          sourceLocations: [{ filePath: "app/models/user.rb", startLine: 1, endLine: 1 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      const statFlow = flows.find((flow) => flow.sourceLocation?.startLine === 2);
      expect(statFlow).toBeDefined();
      expect(statFlow?.sourceComponentId).toBe("user_actor");
      expect(statFlow?.type).toBe("database_query");
    });

    it("skips belongs_to :category without personal-data association", () => {
      const file = makeFile(
        "app/models/post.rb",
        [
          "class Post < ApplicationRecord",
          "  belongs_to :category",
          "end",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "post_model",
          name: "Post",
          type: "asset",
          subType: "database",
          sourceLocations: [{ filePath: "app/models/post.rb", startLine: 1, endLine: 1 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      expect(flows).toHaveLength(0);
    });

    it("anchors Magento LoginPost authenticate inside execute() scope", () => {
      const file = makeFile(
        "app/code/Magento/Customer/Controller/Account/LoginPost.php",
        [
          "class LoginPost",
          "    public function execute()",
          "    {",
          "        if ($loggedIn) {",
          "            $resultRedirect = $this->resultRedirectFactory->create();",
          "        }",
          "        if ($this->getRequest()->isPost()) {",
          "            $login = $this->getRequest()->getPost('login');",
          "            if (!empty($login['username']) && !empty($login['password'])) {",
          "                try {",
          "                    $customer = $this->customerAccountManagement->authenticate($login['username'], $login['password']);",
          "                    $this->session->setCustomerDataAsLoggedIn($customer);",
          "                } catch (\\Exception $e) {",
          "                }",
          "            }",
          "        }",
          "    }",
          "}",
        ].join("\n"),
      );
      const components = [
        makeComponent({
          id: "login_post_api",
          name: "LoginPost",
          type: "asset",
          subType: "api",
          sourceLocations: [
            {
              filePath: "app/code/Magento/Customer/Controller/Account/LoginPost.php",
              startLine: 1,
              endLine: 1,
            },
          ],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      const authenticateFlow = flows.find(
        (flow) =>
          flow.sourceLocation?.startLine === 11 &&
          flow.sourceLocation.endLine >= 11,
      );
      expect(authenticateFlow).toBeDefined();
      expect(authenticateFlow?.sourceComponentId).toBe("login_post_api");
      expect(authenticateFlow?.dataCategories).toEqual(["dpx:SessionToken", "pd:Password"]);
    });

    it("anchors Magento LoginPost authenticate in the materialized corpus file", () => {
      const cacheRoot = path.join(
        __dirname,
        "../../../tests/benchmark/.cache/repos",
      );
      const materialized = findMaterializedCacheEntry(cacheRoot, "magento@");
      if (!materialized) {
        return;
      }
      const rel = "app/code/Magento/Customer/Controller/Account/LoginPost.php";
      const content = fs.readFileSync(path.join(cacheRoot, materialized, rel), "utf8");
      const file: FileInfo = {
        path: rel,
        name: "LoginPost.php",
        content,
        language: "php",
        size: content.length,
      };
      const components = [
        makeComponent({
          id: "login_post_api",
          name: "LoginPost",
          type: "asset",
          subType: "api",
          sourceLocations: [{ filePath: rel, startLine: 33, endLine: 33 }],
        }),
      ];

      const { flows } = detectIntraComponentLineage([file], components, 0);
      const overlapping = flows.filter(
        (flow) =>
          flow.sourceLocation &&
          flow.sourceLocation.startLine <= 192 &&
          flow.sourceLocation.endLine >= 191,
      );
      expect(overlapping.length).toBeGreaterThan(0);
    });

  });

  describe("enclosing scopes", () => {
    // The scope rules before the linear-time rewrite: a backward search for the nearest
    // header, then a forward brace (or Ruby `end`) scan for every line.
    function naiveScope(lines: string[], lineIndex: number) {
      const headers = [
        /^\s*(export\s+)?(async\s+)?function\s+\w+/,
        /^\s*(?:public|private|protected|internal|static|final|abstract)\s+function\s+\w+/,
        /^\s*def\s+\w+/,
        /^\s*(export\s+)?class\s+\w+/,
        /^\s*module\s+\w+/,
      ];
      let scopeStart = lineIndex;
      for (let index = lineIndex; index >= 0; index -= 1) {
        if (headers.some((pattern) => pattern.test(lines[index] ?? ""))) {
          scopeStart = index;
          break;
        }
      }
      const scopeLine = lines[scopeStart] ?? "";
      const indent = (line: string) => (line.match(/^(\s*)/)?.[1] ?? "").replace(/\t/g, "  ").length;
      if (/^\s*(?:def|class|module)\s+/.test(scopeLine)) {
        for (let index = scopeStart + 1; index < lines.length; index += 1) {
          const line = lines[index] ?? "";
          if (/^\s*end\b/.test(line) && indent(line) === indent(scopeLine)) {
            return { startLine: scopeStart + 1, endLine: index + 1 };
          }
        }
        return { startLine: scopeStart + 1, endLine: lineIndex + 1 };
      }
      let bodyStart = scopeStart;
      for (let index = scopeStart; index < lines.length; index += 1) {
        if ((lines[index] ?? "").includes("{")) {
          bodyStart = index;
          break;
        }
      }
      let depth = 0;
      let opened = false;
      let scopeEnd = lineIndex;
      for (let index = bodyStart; index < lines.length; index += 1) {
        for (const char of lines[index] ?? "") {
          if (char === "{") {
            depth += 1;
            opened = true;
          } else if (char === "}") {
            depth -= 1;
          }
        }
        scopeEnd = index;
        if (opened && depth <= 0 && index > bodyStart) break;
      }
      return { startLine: scopeStart + 1, endLine: scopeEnd + 1 };
    }

    const sources: Record<string, string> = {
      php: [
        "<?php",
        "$config = [",
        "  'a' => 1,",
        "];",
        "class Account {",
        "  public function setPassword($password) {",
        "    if ($password) { $this->hash = password_hash($password); }",
        "  }",
        "  private function token() { return 1; }",
        "}",
        "$tail = ['x' => '}'];",
      ].join("\n"),
      js: [
        "const x = 1;",
        "export function save(user) {",
        "  db.insert({",
        "    email: user.email,",
        "  });",
        "}",
        "} } {",
        "function unclosed() {",
        "  return {",
      ].join("\n"),
      ruby: [
        "module Accounts",
        "  def create(email)",
        "    User.create!(email: email)",
        "  end",
        "  def dangling",
        "    1",
        "end",
        "def last",
        "  2",
      ].join("\n"),
    };

    it.each(Object.keys(sources))("matches the per-line scope scan on %s", (name) => {
      const lines = sources[name]!.split("\n");
      const scopeOf = enclosingScopeFinder(lines);
      for (let index = 0; index < lines.length; index += 1) {
        const expected = naiveScope(lines, index);
        const scope = scopeOf(index);
        expect({ line: index, startLine: scope.startLine, endLine: scope.endLine }).toEqual({
          line: index,
          ...expected,
        });
        expect(scope.text).toBe(lines.slice(expected.startLine - 1, expected.endLine).join("\n"));
      }
    });

    it("scans a large header-less PHP array without keeping a scope text per line", () => {
      // Shape of drupal core/.phpstan-baseline.php: thousands of `$ignoreErrors[] = [...]`
      // statements, no function or class header, so every line is its own scope start and
      // its scope runs to the end of the file. Caching the text of each of those scopes
      // retained O(lines^2) bytes and ran a 2 GB heap out of memory on a 1.7 MB file.
      const entry = [
        "$ignoreErrors[] = [",
        "\t'message' => '#^Method Drupal\\\\Core\\\\Action\\\\EmailAction\\:\\:execute\\(\\) has no return type specified\\.$#',",
        "\t'identifier' => 'missingType.return',",
        "\t'count' => 1,",
        "\t'path' => __DIR__ . '/lib/Drupal/Core/Action/Plugin/Action/EmailAction.php',",
        "];",
      ];
      const lines = ["<?php declare(strict_types = 1);", "", "$ignoreErrors = [];"];
      for (let index = 0; index < 5000; index += 1) lines.push(...entry);
      lines.push("return ['parameters' => ['ignoreErrors' => $ignoreErrors]];");
      const content = lines.join("\n");

      const scopeOf = enclosingScopeFinder(lines);
      const before = process.memoryUsage().heapUsed;
      const ends = lines.map((_, index) => scopeOf(index).endLine);
      const growth = process.memoryUsage().heapUsed - before;
      expect(ends.every((end) => end === lines.length)).toBe(true);
      // The scope texts of this file would sum to ~25 GB; only line numbers are kept.
      expect(growth).toBeLessThan(64 * 1024 * 1024);

      const file: FileInfo = {
        path: "core/.phpstan-baseline.php",
        name: ".phpstan-baseline.php",
        language: "php",
        size: content.length,
        content,
      };
      const components = [
        makeComponent({
          id: "auth_service",
          name: "Auth Service",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: file.path, startLine: 1, endLine: lines.length }],
        }),
      ];
      expect(() => detectIntraComponentLineage([file], components, 0)).not.toThrow();
    });
  });
  describe("ORM and query builder calls, and Rails associations (DATAP-1004 step 3)", () => {
    function flowsFor(path: string, language: FileInfo["language"], lines: string[]) {
      const content = lines.join("\n");
      const components = [
        makeComponent({
          id: "db",
          name: "Database",
          type: "asset",
          subType: "database",
          sourceLocations: [{ filePath: path, startLine: 1, endLine: lines.length }],
        }),
      ];
      return detectIntraComponentLineage([makeFile(path, content, language)], components, 0).flows;
    }
    const atLine = (flows: ReturnType<typeof flowsFor>, line: number) =>
      flows.find((flow) => flow.sourceLocation && flow.sourceLocation.startLine <= line && flow.sourceLocation.endLine >= line);

    const queryCases: Array<{ name: string; path: string; language: FileInfo["language"]; lines: string[]; line: number }> = [
      {
        name: "Knex",
        path: "src/users.js",
        language: "javascript",
        line: 3,
        lines: ["const knex = require('knex')(config);", "async function findUser(email) {", "  return knex('users').where({ email }).first();", "}"],
      },
      {
        name: "Sequelize",
        path: "src/users.js",
        language: "javascript",
        line: 3,
        lines: ["const { Sequelize } = require('sequelize');", "async function findUser(email) {", "  return User.findOne({ where: { email } });", "}"],
      },
      {
        name: "Prisma",
        path: "src/users.ts",
        language: "typescript",
        line: 3,
        lines: ["import { PrismaClient } from '@prisma/client';", "async function findUser(email: string) {", "  return prisma.user.findUnique({ where: { email } });", "}"],
      },
      {
        name: "ActiveRecord",
        path: "app/services/lookup.rb",
        language: "ruby",
        line: 3,
        lines: ["class Lookup", "  def call(email)", "    User.find_by(email: email)", "  end", "end"],
      },
      {
        name: "SQLAlchemy",
        path: "app/users.py",
        language: "python",
        line: 3,
        lines: ["from sqlalchemy.orm import Session", "def find_user(session, email):", "    return session.query(User).filter_by(email=email).first()"],
      },
      {
        name: "Django ORM",
        path: "app/users.py",
        language: "python",
        line: 2,
        lines: ["def find_user(email):", "    return User.objects.get(email=email)"],
      },
    ];

    it.each(queryCases)("$name call is a database_query flow", ({ path: filePath, language, lines, line }) => {
      const hit = atLine(flowsFor(filePath, language, lines), line);
      expect(hit?.type).toBe("database_query");
      expect(hit?.dataCategories).toContain("pd:EmailAddress");
    });

    it("a query-builder method without the library imported is not a database call", () => {
      const flows = flowsFor("src/users.js", "javascript", ["async function findUser(email) {", "  return people.where({ email }).first();", "}"]);
      expect(atLine(flows, 2)).toBeUndefined();
    });

    it("a Rails association is a schema declaration and moves no data", () => {
      const lines = [
        "class Account < ApplicationRecord",
        "  has_many :sessions",
        "  belongs_to :user",
        "  has_one :user_password",
        "  validates :email, presence: true",
        "end",
      ];
      const flows = flowsFor("app/models/account.rb", "ruby", lines);
      expect(atLine(flows, 2)).toBeUndefined();
      expect(atLine(flows, 3)).toBeUndefined();
      expect(atLine(flows, 4)).toBeUndefined();
      expect(atLine(flows, 5)).toBeDefined();
    });
  });
  describe("in-process authentication flows (DATAP-1012)", () => {
    function authFlows(path: string, language: FileInfo["language"], lines: string[]) {
      const components = [
        makeComponent({
          id: "auth",
          name: "Auth",
          type: "asset",
          subType: "auth_service",
          sourceLocations: [{ filePath: path, startLine: 1, endLine: lines.length }],
        }),
      ];
      return detectIntraComponentLineage([makeFile(path, lines.join("\n"), language)], components, 0).flows;
    }
    const covering = (flows: ReturnType<typeof authFlows>, line: number) =>
      flows.find((flow) => flow.sourceLocation && flow.sourceLocation.startLine <= line && flow.sourceLocation.endLine >= line);

    const positives: Array<{ name: string; path: string; language: FileInfo["language"]; line: number; category: string; lines: string[] }> = [
      {
        name: "Express middleware reads the bearer header, verifies it and stores the user on the request",
        path: "src/middleware/authenticate.js",
        language: "javascript",
        line: 4,
        category: "dpx:AccessToken",
        lines: [
          "function authenticate(req, res, next) {",
          "  const header = req.headers.authorization || '';",
          "  const token = header.split(' ')[1];",
          "  req.user = jwt.verify(token, process.env.JWT_SECRET);",
          "  next();",
          "}",
        ],
      },
      {
        name: "Koa middleware stores the user on ctx.state",
        path: "src/auth.ts",
        language: "typescript",
        line: 3,
        category: "dpx:AccessToken",
        lines: [
          "export async function auth(ctx, next) {",
          "  const raw = ctx.get('Authorization');",
          "  ctx.state.user = await decodeToken(raw);",
          "  await next();",
          "}",
        ],
      },
      {
        name: "Laravel reads the bearer token from the request",
        path: "app/Http/Middleware/Token.php",
        language: "php",
        line: 3,
        category: "dpx:AccessToken",
        lines: [
          "class Token {",
          "  public function handle($request, $next) {",
          "    $token = $request->bearerToken();",
          "    return $next($request);",
          "  }",
          "}",
        ],
      },
      {
        name: "Go net/http handler reads the Authorization header",
        path: "internal/auth/middleware.go",
        language: "go",
        line: 3,
        category: "dpx:AccessToken",
        lines: [
          "func Require(next http.Handler) http.Handler {",
          "\traw := r.Header.Get(\"Authorization\")",
          "\tclaims, err := jwt.Parse(raw, keyFunc)",
          "\treturn next",
          "}",
        ],
      },
      {
        name: "Django view compares the password hash",
        path: "accounts/views.py",
        language: "python",
        line: 3,
        category: "pd:Password",
        lines: [
          "def login_view(request):",
          "    user = Account.objects.get(email=request.POST['email'])",
          "    if not user.check_password(request.POST['password']):",
          "        return deny()",
        ],
      },
      {
        name: "Flask view compares the password hash",
        path: "app/auth.py",
        language: "python",
        line: 3,
        category: "pd:Password",
        lines: [
          "def sign_in(email, password):",
          "    user = lookup(email)",
          "    ok = check_password_hash(user.pw_hash, password)",
          "    return ok",
        ],
      },
      {
        name: "PHP compares with password_verify",
        path: "src/Login.php",
        language: "php",
        line: 3,
        category: "pd:Password",
        lines: [
          "function login($email, $password) {",
          "  $row = fetch_user($email);",
          "  return password_verify($password, $row['hash']);",
          "}",
        ],
      },
      {
        name: "Go compares with bcrypt.CompareHashAndPassword",
        path: "internal/users/login.go",
        language: "go",
        line: 3,
        category: "pd:Password",
        lines: [
          "func Check(stored []byte, supplied string) error {",
          "\t// compare",
          "\treturn bcrypt.CompareHashAndPassword(stored, []byte(supplied))",
          "}",
        ],
      },
      {
        name: "Rails sessions controller stores the user id in the session",
        path: "app/controllers/sessions_controller.rb",
        language: "ruby",
        line: 4,
        category: "dpx:SessionToken",
        lines: [
          "class SessionsController < ApplicationController",
          "  def create",
          "    user = User.find_by(email: params[:email])",
          "    session[:user_id] = user.id",
          "  end",
          "end",
        ],
      },
      {
        name: "TypeORM service looks the user up by email",
        path: "src/users/users.service.ts",
        language: "typescript",
        line: 4,
        category: "pd:EmailAddress",
        lines: [
          "import { Repository } from 'typeorm';",
          "export class UsersService {",
          "  async validate(email: string) {",
          "    return this.repo.findOne({ where: { email } });",
          "  }",
          "}",
        ],
      },
    ];

    it.each(positives)("$name", ({ path: filePath, language, lines, line, category }) => {
      const hit = covering(authFlows(filePath, language, lines), line);
      expect(hit).toBeDefined();
      expect(hit?.dataCategories).toContain(category);
    });

    it("a flow from a credential rule names the rule in producedByRules", () => {
      const flows = authFlows("src/auth.js", "javascript", [
        "function authenticate(req, res, next) {",
        "  req.user = jwt.verify(req.headers.authorization, secret);",
        "}",
      ]);
      expect(covering(flows, 2)?.producedByRules?.length).toBeGreaterThan(0);
    });

    const negatives: Array<{ name: string; path: string; language: FileInfo["language"]; line: number; lines: string[] }> = [
      {
        name: "setting an outgoing Authorization header is not a credential read",
        path: "src/client.js",
        language: "javascript",
        line: 2,
        lines: ["function build(opts) {", "  opts.headers.authorization = 'x';", "  return opts;", "}"],
      },
      {
        name: "a Content-Type header read carries no credential",
        path: "src/body.js",
        language: "javascript",
        line: 2,
        lines: ["function kind(req) {", "  return req.headers['content-type'];", "}"],
      },
      {
        name: "a lookup by id is not a credential lookup",
        path: "src/items.js",
        language: "javascript",
        line: 2,
        lines: ["async function load(id) {", "  return Item.findOne({ id });", "}"],
      },
      {
        name: "defining a password check method is not a password check",
        path: "app/models/account.py",
        language: "python",
        line: 1,
        lines: ["    def check_password(self, raw):", "        return self.verify(raw)"],
      },
      {
        name: "storing a locale in the session is not an auth state",
        path: "app/controllers/locale_controller.rb",
        language: "ruby",
        line: 3,
        lines: ["class LocaleController < ApplicationController", "  def update", "    session[:locale] = params[:locale]", "  end", "end"],
      },
    ];

    it.each(negatives)("$name", ({ path: filePath, language, lines, line }) => {
      expect(covering(authFlows(filePath, language, lines), line)).toBeUndefined();
    });
  });

  describe("framework APIs run only under their framework (DATAP-1004 step 3)", () => {
    function run(language: FileInfo["language"], path: string, lines: string[], manifest?: { path: string; content: string }) {
      const content = lines.join("\n");
      const components = [
        makeComponent({
          id: "svc",
          name: "Service",
          type: "asset",
          subType: "service",
          sourceLocations: [{ filePath: path, startLine: 1, endLine: lines.length }],
        }),
      ];
      const files = [makeFile(path, content, language)];
      if (manifest) files.push({ ...makeFile(manifest.path, manifest.content, "json"), name: manifest.path.split("/").pop()! });
      return detectIntraComponentLineage(files, components, 0).flows.find((flow) => flow.sourceLocation?.filePath === path);
    }

    const strapiLines = ["module.exports = {", "  async find(email) {", "    return strapi.db.query('api::user.user').findOne({ where: { email } });", "  },", "};"];

    it("Strapi db.query is a database_query when the package depends on @strapi", () => {
      const flow = run("javascript", "src/api/user/service.js", strapiLines, {
        path: "package.json",
        content: JSON.stringify({ name: "shop", dependencies: { "@strapi/strapi": "4.0.0" } }),
      });
      expect(flow?.type).toBe("database_query");
    });

    it("the same call without a Strapi manifest is not framework evidence", () => {
      expect(run("javascript", "src/api/user/service.js", strapiLines)).toBeUndefined();
      expect(
        run("javascript", "src/api/user/service.js", strapiLines, { path: "package.json", content: JSON.stringify({ name: "shop", dependencies: { express: "4" } }) }),
      ).toBeUndefined();
    });

    it("a Magento composer package gates the customer session API", () => {
      const lines = ["class Post", "{", "    public function execute($email, $password)", "    {", "        $this->session->setCustomerDataAsLoggedIn($customer);", "    }", "}"];
      const manifest = { path: "composer.json", content: JSON.stringify({ name: "magento/module-customer", require: { "magento/framework": "*" } }) };
      expect(run("php", "Controller/Account/Post.php", lines, manifest)).toBeDefined();
      expect(run("php", "Controller/Account/Post.php", lines)).toBeUndefined();
    });
  });
});
