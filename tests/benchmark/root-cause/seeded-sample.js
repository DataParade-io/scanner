#!/usr/bin/env node
/**
 * Seeded sample for a root-cause pass: `node seeded-sample.js <seed> <n> < ids.txt` reads one id per
 * line, sorts them, shuffles with a Fisher-Yates walk from the last index down to 1 using
 * mulberry32 seeded with <seed>, and prints the first n ids. Same walk as the third-party audit
 * (tests/benchmark/README.md, "Audit sampling").
 */
const fs = require("fs");

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sample(ids, seed, n) {
  const pool = [...ids].sort();
  const random = mulberry32(seed);
  for (let i = pool.length - 1; i >= 1; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

if (require.main === module) {
  const [seed, n] = process.argv.slice(2).map(Number);
  const ids = fs.readFileSync(0, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  console.log(sample(ids, seed, n).join("\n"));
}

module.exports = { mulberry32, sample };
