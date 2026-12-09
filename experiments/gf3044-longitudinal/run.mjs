#!/usr/bin/env node
/*
 * End-to-end P2-B pipeline:
 *   1. generate the deterministic state set (gen-states.mjs)
 *   2. build the longitudinal diff WASM core (wasm-src/build-longitudinal.mjs)
 *   3. run the native Unicorn oracle (native-oracle/oracle.py)
 *   4. compare native vs WASM (compare.mjs)
 *
 * Usage: node experiments/gf3044-longitudinal/run.mjs [--skip-build]
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");

execFileSync("node", [join(here, "gen-states.mjs"), join(here, "states.json")],
  { stdio: "inherit" });
if (!process.argv.includes("--skip-build")) {
  execFileSync("node", [join(repo, "wasm-src", "build-longitudinal.mjs")],
    { stdio: "inherit" });
}
execFileSync("python3",
  [join(here, "native-oracle", "oracle.py"), join(here, "states.json"),
   join(here, "native.json")],
  { stdio: "inherit" });
execFileSync("node",
  [join(here, "compare.mjs"), join(here, "states.json"),
   join(here, "native.json")],
  { stdio: "inherit" });
