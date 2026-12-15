import type { FileInfo, FileLanguage } from "../../../src/core/types/file";
import { argumentObjectText, typeIndexOf } from "../../../src/data-flow/argument-object-categories";
import { collectDataCategories } from "../../../src/data-flow/intra-component-lineage";

/** Categories of the objects that a call passes on (DATAP-1040). */

function file(path: string, language: string, code: string[]): FileInfo {
  const content = code.join("\n");
  return { path, name: path.split("/").pop() ?? path, content, language: language as FileLanguage, size: content.length };
}

/** Categories of the objects that the call on the line holding `needle` passes. */
function categoriesAt(files: FileInfo[], path: string, needle: string): string[] {
  const target = files.find((f) => f.path === path)!;
  const lines = target.content.split("\n");
  const index = lines.findIndex((line) => line.includes(needle));
  expect(index).toBeGreaterThanOrEqual(0);
  return collectDataCategories(argumentObjectText(lines, index, target.language, typeIndexOf(files)), "");
}

describe("argumentObjectText", () => {
  it("follows a parameters object built far above the call (TypeScript)", () => {
    const code = [
      "export async function signup(form: Form) {",
      "  const params = {",
      "    email: form.email,",
      "    firstName: form.firstName,",
      "  };",
      ...Array.from({ length: 30 }, (_, i) => `  const step${i} = compute(${i});`),
      "  return users.create(params);",
      "}",
    ];
    expect(categoriesAt([file("signup.ts", "typescript", code)], "signup.ts", "users.create(params)")).toEqual([
      "dpx:FirstName",
      "pd:EmailAddress",
    ]);
  });

  it("reads the fields that are set on the object, not other objects of the function (TypeScript)", () => {
    const code = [
      "export async function save(form: Form) {",
      "  const user = new User();",
      "  user.phone = form.phone;",
      "  const other = { email: form.email };",
      "  await repo.save(user);",
      "}",
    ];
    expect(categoriesAt([file("save.ts", "typescript", code)], "save.ts", "repo.save(user)")).toEqual(["pd:TelephoneNumber"]);
  });

  it("reads the fields set on the object that the call acts on (JavaScript)", () => {
    const code = [
      "async function linkProvider(user, providerProfile, accessToken) {",
      "  user.profile.location = providerProfile.location;",
      "  user.tokens.push({ kind: 'github', accessToken });",
      "  const unrelated = { phone: providerProfile.phone };",
      "  await user.save();",
      "  return user;",
      "}",
    ];
    expect(categoriesAt([file("passport.js", "javascript", code)], "passport.js", "user.save()")).toEqual(["dpx:AccessToken"]);
  });

  it("follows a Go struct to its declaration in another file", () => {
    const handler = [
      "package server",
      "",
      "func (s *Server) handleCreate(u *User) error {",
      "\treturn s.db.Insert(ctx, u)",
      "}",
    ];
    const model = [
      "package server",
      "",
      "type User struct {",
      "\tID       string",
      "\tEmail    string",
      "\tPassword string",
      "}",
      "",
      "type Order struct {",
      "\tTotal int",
      "}",
    ];
    const files = [file("server/handler.go", "go", handler), file("server/model.go", "go", model)];
    expect(categoriesAt(files, "server/handler.go", "s.db.Insert")).toEqual(["pd:EmailAddress", "pd:Password"]);
  });

  it("follows a Go struct literal built in the function", () => {
    const code = [
      "func register(name string) error {",
      "\tu := &User{",
      "\t\tFirstName: name,",
      "\t\tEmail:     email,",
      "\t}",
      "\treturn db.Insert(ctx, &u)",
      "}",
    ];
    expect(categoriesAt([file("register.go", "go", code)], "register.go", "db.Insert")).toEqual(["dpx:FirstName", "pd:EmailAddress"]);
  });

  it("follows a Python dict passed with ** (Python)", () => {
    const code = [
      "def create_member(form):",
      "    data = {",
      '        "email": form.email,',
      '        "phone": form.phone,',
      "    }",
      "    return Member.objects.create(**data)",
    ];
    expect(categoriesAt([file("views.py", "python", code)], "views.py", "objects.create")).toEqual(["pd:EmailAddress", "pd:TelephoneNumber"]);
  });

  it("follows a Ruby strong-params method of the same file (Ruby)", () => {
    const code = [
      "class ChildrenController < ApplicationController",
      "  def create",
      "    @child = family.children.new(child_params)",
      "    @child.save",
      "  end",
      "",
      "  private",
      "",
      "  def child_params",
      "    params.require(:child).permit(:first_name, :last_name, :date_of_birth)",
      "  end",
      "end",
    ];
    expect(categoriesAt([file("app/controllers/children_controller.rb", "ruby", code)], "app/controllers/children_controller.rb", "children.new(child_params)")).toEqual([
      "dpx:FirstName",
      "dpx:LastName",
      "pd:BirthDate",
    ]);
  });

  it("follows a Java DTO parameter to its class in another file (Java)", () => {
    const service = [
      "public class MemberService {",
      "    public int create(UmsMemberDto memberDto) {",
      "        return memberMapper.insert(memberDto);",
      "    }",
      "}",
    ];
    const dto = [
      "public class UmsMemberDto {",
      "    private String username;",
      "    private String phone;",
      "    private Integer age;",
      "}",
    ];
    const files = [file("src/MemberService.java", "java", service), file("src/UmsMemberDto.java", "java", dto)];
    expect(categoriesAt(files, "src/MemberService.java", "memberMapper.insert")).toEqual(["pd:TelephoneNumber", "pd:Username"]);
  });

  it("follows a PHP array built from the request (PHP)", () => {
    const code = [
      "public function login(Request $request) {",
      "    $credentials = $request->only('email', 'password');",
      "    return auth()->attempt($credentials);",
      "}",
    ];
    expect(categoriesAt([file("LoginController.php", "php", code)], "LoginController.php", "attempt($credentials)")).toEqual([
      "pd:EmailAddress",
      "pd:Password",
    ]);
  });

  it("reads no category from an object without personal data, and none from a name that nothing builds", () => {
    const plain = [
      "export function tally(rows: Row[]) {",
      "  const params = { limit: 10, offset: 0 };",
      "  return db.query(params);",
      "}",
    ];
    const unknown = ["export function load(params) {", "  return db.query(params);", "}"];
    const files = [file("tally.ts", "typescript", plain), file("load.ts", "typescript", unknown)];
    expect(categoriesAt(files, "tally.ts", "db.query")).toEqual([]);
    expect(categoriesAt(files, "load.ts", "db.query")).toEqual([]);
  });

  it("does not follow a type that many files declare", () => {
    const code = ["func f(u *Item) error {", "\treturn db.Insert(ctx, u)", "}"];
    const decl = (n: number) => file(`m${n}.go`, "go", ["type Item struct {", "\tEmail string", "}"]);
    const files = [file("f.go", "go", code), decl(1), decl(2), decl(3), decl(4)];
    expect(categoriesAt(files, "f.go", "db.Insert")).toEqual([]);
  });
});
