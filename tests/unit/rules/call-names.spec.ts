import { CALL_SHAPES, callNamesRegex, escapeRegex, literalsRegex, normalizePhpCallee, phpCallNamesRegex } from "../../../src/rules/call-names";

describe("call-names", () => {
  it("escapes regex syntax in a literal", () => {
    expect(new RegExp(escapeRegex("a.b(c)")).test("a.b(c)")).toBe(true);
    expect(new RegExp(escapeRegex("a.b")).test("axb")).toBe(false);
  });

  it("matches any literal", () => {
    const re = literalsRegex(["pg.Pool", "mysql2"]);
    expect(re.test("const p = new pg.Pool()")).toBe(true);
    expect(re.test("pgxPool")).toBe(false);
  });

  it("matches a call only when the name does not continue a word", () => {
    const re = callNamesRegex(["sql.Open"], CALL_SHAPES.go);
    expect(re.test("db, err := sql.Open(\"pgx\", dsn)")).toBe(true);
    expect(re.test("mysql.Open(")).toBe(false);
    expect(re.test("x := sql.Open")).toBe(false);
  });

  it("uses the opening characters of each language", () => {
    expect(callNamesRegex(["Foo"], CALL_SHAPES.csharp).test("Foo<Bar>(")).toBe(true);
    expect(callNamesRegex(["Foo"], CALL_SHAPES.cpp).test("Foo<Bar>(")).toBe(false);
    expect(callNamesRegex(["Foo"], CALL_SHAPES.jvm).test("Foo<Bar>(")).toBe(true);
    expect(callNamesRegex(["Foo"], CALL_SHAPES.jvm).test("x.Foo(")).toBe(false);
  });

  describe("php", () => {
    it("drops a trailing parenthesis and matches new with a leading backslash", () => {
      expect(phpCallNamesRegex(["config("]).test("config('app.name')")).toBe(true);
      expect(phpCallNamesRegex(["new PDO"]).test("$db = new \\PDO($dsn)")).toBe(true);
    });
    it("matches any static method after Class::", () => {
      expect(phpCallNamesRegex(["Eloquent::"]).test("Eloquent::unguard()")).toBe(true);
      expect(phpCallNamesRegex(["Eloquent::"]).test("MyEloquent::unguard()")).toBe(false);
    });
    it("allows a receiver before ->", () => {
      expect(phpCallNamesRegex(["->get"]).test("$client->get('/x')")).toBe(true);
      expect(phpCallNamesRegex(["->get"]).test("$client?->get('/x')")).toBe(true);
    });
    it("never matches an empty list", () => {
      expect(phpCallNamesRegex([]).test("anything")).toBe(false);
    });
    it("normalizes a qualified new", () => {
      expect(normalizePhpCallee("new \\PDO")).toBe("new PDO");
    });
  });
});
