// Prints the benchmark layers of a checkout as JSON: node discover.mjs <checkout dir>
import fs from "node:fs";
import path from "node:path";

import { discoverLayers } from "./lib.mjs";

const dir = process.argv[2] ?? ".";
const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
const layers = discoverLayers(pkg.scripts ?? {});
if (layers.length === 0) {
  console.error("No benchmark scripts found in package.json");
  process.exit(1);
}
process.stdout.write(JSON.stringify(layers));
