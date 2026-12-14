// Renders the comment body from downloaded result artifacts.
//
//   node render.mjs --results <dir> --layers '<json>' --head <sha> --base <sha> --base-ref develop \
//     --run-url <url> --out comment.md
//
// Exits 0 after writing; prints FAILED_HEAD=<n> so the workflow can fail when the head lost numbers.
import fs from "node:fs";
import path from "node:path";

import { renderComment } from "./lib.mjs";

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function findResults(dir) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findResults(full));
    else if (entry.name === "result.json") found.push(JSON.parse(fs.readFileSync(full, "utf8")));
  }
  return found;
}

const results = findResults(arg("results") ?? "results");
const layers = JSON.parse(arg("layers") ?? "[]");
const body = renderComment({
  results,
  layers,
  context: {
    headSha: arg("head"),
    baseSha: arg("base"),
    baseRef: arg("base-ref"),
    runUrl: arg("run-url"),
  },
});
fs.writeFileSync(arg("out") ?? "comment.md", body + "\n");
const scripts = new Set(layers.map((layer) => layer.script));
const okHead = results.filter((r) => r.side === "head" && r.status === "ok" && scripts.has(r.script)).length;
console.log(`FAILED_HEAD=${scripts.size - okHead}`);
