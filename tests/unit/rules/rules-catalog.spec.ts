import fs from "fs";

import { renderRuleCatalog, getRuleEngine } from "../../../src/rules";
import { catalogPath } from "../../../src/rules/catalog-cli";

describe("rule catalog", () => {
  it("docs/rules/catalog.md is up to date (run `pnpm run rules:catalog`)", () => {
    const committed = fs.readFileSync(catalogPath(), "utf8");
    expect(committed).toBe(renderRuleCatalog(getRuleEngine()));
  });
});
