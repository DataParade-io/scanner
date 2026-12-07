import type { DetectedComponent } from "../../../src/core/types/component";
import type { FileInfo } from "../../../src/core/types/file";
import { annotateComponentControls } from "../../../src/threats/component-controls";

/** Code controls on processes and data stores (DATAP-977). */

function component(subType: string, type: DetectedComponent["type"] = "asset", name = subType): DetectedComponent {
  return { id: `cmp_${name}`, name, type, subType, confidence: 1, detectedFrom: [], sourceLocations: [], properties: {} };
}

function file(path: string, code: string[]): FileInfo {
  const content = code.join("\n");
  return { path, name: path.split("/").pop()!, content, language: "typescript", size: content.length };
}

/** Control ids found on a component of the given subType. */
function found(files: FileInfo[], subType = "api", extra: DetectedComponent[] = []): string[] {
  const target = component(subType);
  annotateComponentControls([target, ...extra], files);
  return [...new Set((target.controls ?? []).map((e) => e.control))];
}

describe("component controls", () => {
  describe("sql_string_built", () => {
    it("finds request input interpolated into SQL, directly and through a variable", () => {
      const direct = file("a.ts", ["db.query(`SELECT * FROM users WHERE email = '${req.body.email}'`)"]);
      const indirect = file("b.ts", [
        "const q = req.query.q",
        "db.query(`SELECT * FROM items WHERE name LIKE '%${q}%'`)",
      ]);
      expect(found([direct])).toEqual(["sql_string_built"]);
      expect(found([indirect])).toEqual(["sql_string_built"]);
    });

    it("finds Python f-strings, format and % formatting with request input", () => {
      const py = (code: string[]): FileInfo => ({ ...file("v.py", code), language: "python" });
      expect(found([py(['cur.execute(f"SELECT * FROM t WHERE id = {request.args[\'id\']}")'])])).toEqual(["sql_string_built"]);
      expect(found([py(["name = request.form['n']", 'cur.execute("DELETE FROM t WHERE n = \'{}\'".format(name))'])])).toEqual([
        "sql_string_built",
      ]);
      expect(found([py(["n = request.json['n']", 'cur.execute("DELETE FROM t WHERE n = \'%s\'" % n)'])])).toEqual(["sql_string_built"]);
    });

    it("does not match placeholders, parameter lists, numeric casts or values that are not request input", () => {
      expect(found([file("a.ts", ["db.query('SELECT * FROM users WHERE email = ?', [req.body.email])"])])).toEqual([]);
      expect(found([file("b.ts", ["const id = parseInt(req.params.id)", "db.query(`SELECT * FROM t WHERE id = ${id}`)"])])).toEqual([]);
      expect(found([file("c.ts", ["const table = 'users'", "db.query(`SELECT * FROM ${table}`)"])])).toEqual([]);
      expect(found([file("d.ts", ["// db.query(`SELECT * FROM t WHERE a = ${req.body.a}`)"])])).toEqual([]);
    });

    it("joins a multi-line template", () => {
      const f = file("m.ts", ["db.query(`", "  SELECT * FROM t", "  WHERE a = '${req.body.a}'", "`)"]);
      expect(found([f])).toEqual(["sql_string_built"]);
    });

    it("does not read test files", () => {
      expect(found([file("tests/a.ts", ["db.query(`SELECT * FROM t WHERE a = '${req.body.a}'`)"])])).toEqual([]);
    });

    it("attaches to API and application processes, not to other subTypes", () => {
      const f = file("a.ts", ["db.query(`SELECT * FROM t WHERE a = '${req.body.a}'`)"]);
      expect(found([f], "application")).toEqual(["sql_string_built"]);
      expect(found([f], "worker")).toEqual([]);
    });
  });

  describe("nosql_where_injection", () => {
    it("finds request input in a $where expression", () => {
      const a = file("a.ts", ["const id = req.params.id", "col.find({ $where: 'this.product == ' + id })"]);
      const b = file("b.ts", ["col.find({ $where: `this.orderId === '${req.params.id}'` })"]);
      expect(found([a])).toEqual(["nosql_where_injection"]);
      expect(found([b])).toEqual(["nosql_where_injection"]);
    });

    it("does not match a constant $where or a cast value", () => {
      expect(found([file("a.ts", ["col.find({ $where: 'this.qty > 5' })"])])).toEqual([]);
      expect(found([file("b.ts", ["const id = Number(req.params.id)", "col.find({ $where: 'this.p == ' + id })"])])).toEqual([]);
    });
  });

  describe("nosql_operator_injection", () => {
    const store = component("database", "asset", "db");
    const sole = (f: FileInfo) => {
      annotateComponentControls([store], [f]);
      return (store.controls ?? []).map((e) => e.control);
    };

    it("finds a collection filter that is one raw request value", () => {
      expect(sole(file("a.ts", ["db.reviewsCollection.update(", "  { _id: req.body.id },", "  { $set: { m: 1 } })"]))).toEqual([
        "nosql_operator_injection",
      ]);
    });

    it("does not match a cast value, a filter with a second key, or a non-collection receiver", () => {
      expect(sole(file("a.ts", ["db.reviewsCollection.update(", "  { _id: String(req.body.id) },", "  {})"]))).toEqual([]);
      expect(sole(file("b.ts", ["db.reviewsCollection.update(", "  { _id: req.body.id, owner: me },", "  {})"]))).toEqual([]);
      expect(sole(file("c.ts", ["repo.update(", "  { _id: req.body.id },", "  {})"]))).toEqual([]);
    });

    it("attaches to a data store only when the scan has exactly one database", () => {
      const f = file("a.ts", ["db.reviewsCollection.update(", "  { _id: req.body.id },", "  {})"]);
      const a = component("database", "asset", "one");
      const b = component("database", "asset", "two");
      annotateComponentControls([a, b], [f]);
      expect(a.controls).toBeUndefined();
      expect(b.controls).toBeUndefined();
      const cache = component("cache", "asset", "cache");
      annotateComponentControls([a, cache], [f]);
      expect(a.controls?.[0]?.control).toBe("nosql_operator_injection");
      expect(cache.controls).toBeUndefined();
    });
  });

  describe("code_exec_injection", () => {
    it("finds request input run through eval or a shell", () => {
      expect(found([file("a.ts", ["eval(req.body.expr)"])])).toEqual(["code_exec_injection"]);
      expect(found([file("b.ts", ["const host = req.query.host", "exec(`ping -c 1 ${host}`)"])])).toEqual(["code_exec_injection"]);
      const py = { ...file("c.py", ["os.system(f\"ping {request.args['h']}\")"]), language: "python" as const };
      expect(found([py])).toEqual(["code_exec_injection"]);
    });

    it("does not match constants, regex exec or sanitized input", () => {
      expect(found([file("a.ts", ["exec('ls -l')"])])).toEqual([]);
      expect(found([file("b.ts", ["const m = /a(b)/.exec(req.body.text)"])])).toEqual([]);
      expect(found([file("c.ts", ["const n = parseInt(req.query.n)", "exec(`sleep ${n}`)"])])).toEqual([]);
    });
  });

  describe("object_lookup_by_request_id", () => {
    it("finds a lookup whose only filter key is a request id", () => {
      const a = file("a.ts", ["const id = req.params.id", "const o = await Order.findOne({ where: { id } })"]);
      const b = file("b.ts", ["const o = await Order.findByPk(req.params.id)"]);
      expect(found([a])).toEqual(["object_lookup_by_request_id"]);
      expect(found([b])).toEqual(["object_lookup_by_request_id"]);
    });

    it("does not match a lookup scoped to the user, or a handler with an authorization check", () => {
      expect(found([file("a.ts", ["const id = req.params.id", "await Order.findOne({ where: { id, userId: me.id } })"])])).toEqual([]);
      expect(
        found([file("b.ts", ["const id = req.params.id", "await authorize(req.user, 'read', id)", "await Order.findOne({ where: { id } })"])]),
      ).toEqual([]);
      expect(found([file("c.ts", ["const id = parseInt(req.params.id)", "await Order.findOne({ where: { id } })"])])).toEqual([]);
      expect(found([file("d.ts", ["const id = 5", "await Order.findOne({ where: { id } })"])])).toEqual([]);
    });
  });

  describe("rate_limit", () => {
    it("finds app-wide rate-limit middleware and a Rack::Attack request throttle", () => {
      expect(found([file("a.ts", ["app.use(rateLimit({ windowMs: 1000, max: 5 }))"])])).toEqual(["rate_limit"]);
      const rb = { ...file("rack.rb", ["  throttle('req/ip', limit: 300, period: 5.minutes, &:ip)"]), language: "ruby" as const };
      expect(found([rb])).toEqual(["rate_limit"]);
      const py = { ...file("a.py", ["limiter = Limiter(app, default_limits=['100/hour'])"]), language: "python" as const };
      expect(found([py])).toEqual(["rate_limit"]);
    });

    it("does not match a path-scoped limiter, a sign-in throttle, a comment, or a middleware switched on by env", () => {
      expect(found([file("a.ts", ["app.use('/reset', rateLimit({ max: 5 }))"])])).toEqual([]);
      const rb = { ...file("rack.rb", ["throttle('login/ip', limit: 5, period: 5.minutes, &:ip)"]), language: "ruby" as const };
      expect(found([rb])).toEqual([]);
      expect(found([file("b.ts", ["// app.use(rateLimit({ max: 5 }))"])])).toEqual([]);
      expect(found([file("c.ts", ["if (env.RATE_LIMITER_ENABLED === true) {", "  app.use(rateLimiter)", "}"])])).toEqual([]);
    });
  });

  describe("login_throttle and mfa_verification", () => {
    it("finds sign-in throttles and one-time-password checks on an authentication service", () => {
      const rb = { ...file("rack.rb", ["throttle('logins/ip', limit: 5, period: 20.seconds, &:ip)"]), language: "ruby" as const };
      expect(found([rb], "auth_service")).toEqual(["login_throttle"]);
      expect(found([file("a.ts", ["app.use('/api/login', rateLimit({ max: 5 }))"])], "auth_service")).toEqual(["login_throttle"]);
      expect(found([file("b.ts", ["const ok = await tfa.verifyOTP(user.id, otp)"])], "auth_service")).toEqual(["mfa_verification"]);
      const py = { ...file("c.py", ["ok = pyotp.TOTP(secret).verify(code)"]), language: "python" as const };
      expect(found([py], "auth_service")).toEqual(["mfa_verification"]);
    });

    it("does not match other auth throttles, other subTypes, or an OTP that is only mentioned", () => {
      const rb = { ...file("rack.rb", ["throttle('resend_confirmation_auth/ip', limit: 5, period: 30.minutes, &:ip)"]), language: "ruby" as const };
      expect(found([rb], "auth_service")).toEqual([]);
      expect(found([file("b.ts", ["const ok = await tfa.verifyOTP(user.id, otp)"])], "api")).toEqual([]);
      expect(found([file("c.ts", ["const otpLabel = 'Enter your code'"])], "auth_service")).toEqual([]);
    });
  });

  describe("default_credentials", () => {
    const yml = (code: string[]): FileInfo => ({ ...file("data/users.yml", code), language: "yaml" });

    it("finds an administrator account with a literal password in seed data", () => {
      expect(found([yml(["- email: admin", "  password: 'admin123'", "  role: admin"])])).toEqual(["default_credentials"]);
      expect(found([file("seed.ts", ["await User.create({", "  username: 'root',", "  password: 'toor1234',", "})"])])).toEqual([
        "default_credentials",
      ]);
    });

    it("does not match env-based passwords, placeholders, other accounts or test files", () => {
      expect(found([file("seed.ts", ["const u = { username: 'admin', password: process.env.ADMIN_PASSWORD }"])])).toEqual([]);
      expect(found([yml(["- email: admin", "  password: ${ADMIN_PASSWORD}"])])).toEqual([]);
      expect(found([yml(["- email: jim", "  password: 'ncc-1701'"])])).toEqual([]);
      expect(found([{ ...yml(["- email: admin", "  password: 'admin123'"]), path: "tests/users.yml" }])).toEqual([]);
    });
  });
});
