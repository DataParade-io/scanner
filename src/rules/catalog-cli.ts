/** Writes docs/rules/catalog.md. Run with `pnpm run rules:catalog`. */
import fs from "fs";
import path from "path";

import { renderRuleCatalog } from "./catalog";
import { loadRuleEngine, patternsDir } from "./engine";

export function catalogPath(): string {
  return path.join(patternsDir(), "..", "docs", "rules", "catalog.md");
}

if (require.main === module) {
  const target = catalogPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${renderRuleCatalog(loadRuleEngine())}`, "utf8");
  console.log(`Wrote ${path.relative(process.cwd(), target)}`);
}
