#!/usr/bin/env node
/*
 * Build -> generate states -> native Unicorn oracle -> WASM comparison.
 * Usage: node experiments/gf3044-collision/run.mjs [--skip-build]
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
execFileSync("node", [join(here, "gen-states.mjs"), join(here, "states.json")],
  { stdio: "inherit" });
if (!process.argv.includes("--skip-build")) {
  execFileSync("node", [join(repo, "wasm-src", "build-collision.mjs")],
    { stdio: "inherit" });
}
execFileSync("python3",
  [join(here, "native-oracle", "oracle.py"), join(here, "states.json"),
   join(here, "native.json")], { stdio: "inherit" });
execFileSync("node",
  [join(here, "compare.mjs"), join(here, "states.json"),
   join(here, "native.json")], { stdio: "inherit" });
