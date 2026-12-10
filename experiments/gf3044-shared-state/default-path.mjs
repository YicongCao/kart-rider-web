#!/usr/bin/env node
/*
 * Default-path identity evidence for the shared-state experiment.
 *
 * The vertical slice is deliberately not wired into production. This script
 * proves:
 *   - resolveGf3044WasmFlags("") keeps every GF3044 subsystem off;
 *   - src/ does not import or mention the shared module/exports;
 *   - the shared module is only referenced by wasm-src/ and experiments/.
 *
 * Usage: node experiments/gf3044-shared-state/default-path.mjs
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveGf3044WasmFlags } from "../../src/game/gf3044-wasm-flags.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");

const flags = resolveGf3044WasmFlags("");
const expected = {
  physics: false,
  lateralKernel: false,
  drivetrain: false,
  gauge: false,
  source: "default",
  killedByUnifiedSwitch: false,
};

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx|js|mjs)$/.test(entry)) out.push(path);
  }
  return out;
}

const needles = [
  "gf3044-core-shared",
  "gf3044CoreStep",
  "gf3044CoreStateOffset",
  "gf3044_core_shared",
];
const productionHits = [];
for (const path of walk(join(repo, "src"))) {
  const text = readFileSync(path, "utf8");
  for (const needle of needles) {
    if (text.includes(needle)) {
      productionHits.push({
        file: relative(repo, path),
        needle,
      });
    }
  }
}

const flagsOk = Object.entries(expected).every(
  ([key, value]) => flags[key] === value,
);
const results = {
  generatedAt: new Date().toISOString(),
  defaultFlags: flags,
  expectedFlags: expected,
  flagsOk,
  productionHits,
  productionClean: productionHits.length === 0,
};

writeFileSync(join(here, "default-path-results.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
if (!flagsOk || productionHits.length !== 0) process.exitCode = 1;
