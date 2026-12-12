import {
  isSparseCheckoutSatisfied,
  sparseConeDirectories,
} from "../../benchmark/materialize-paths";

describe("sparseConeDirectories", () => {
  it("maps file includes to their parent directory", () => {
    expect(sparseConeDirectories(["a/b/file.py", "c/"])).toEqual(["a/b", "c"]);
  });

  it("leaves out a root-level file, which every cone checkout already holds", () => {
    expect(sparseConeDirectories(["go.mod", "pp/"])).toEqual(["pp"]);
  });

  it("drops directories nested under another include (git cone mode keeps only the outermost)", () => {
    expect(
      sparseConeDirectories([
        "backend/benefit/applications/api/v1/serializers/employee.py",
        "backend/benefit/",
      ]),
    ).toEqual(["backend/benefit"]);
    expect(
      sparseConeDirectories(["packages/medusa/src/modules/", "packages/medusa/src/"]),
    ).toEqual(["packages/medusa/src"]);
  });

  it("does not treat a sibling with a shared name prefix as nested", () => {
    expect(sparseConeDirectories(["packages/core", "packages/core-flows"])).toEqual([
      "packages/core",
      "packages/core-flows",
    ]);
  });
});

describe("isSparseCheckoutSatisfied with nested includes", () => {
  it("accepts the pattern file git writes when a child include is redundant", () => {
    const content = "/*\n!/*/\n/backend/\n!/backend/*/\n/backend/benefit/\n";
    expect(
      isSparseCheckoutSatisfied(content, [
        "backend/benefit/applications/api/v1/serializers/employee.py",
        "backend/benefit/",
      ]),
    ).toBe(true);
  });
});
