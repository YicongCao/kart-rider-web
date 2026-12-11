#!/usr/bin/env node
/*
 * Build -> generate states -> native Unicorn oracles -> WASM comparison.
 * Covers the 0xA3C250 response kernel, the 0x996930 tri-box test and the
 * 0x968AA0 first-hit pick loop.
 * Usage: node experiments/gf3044-collision/run.mjs [--skip-build]
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
execFileSync("node", [join(here, "gen-states.mjs"), join(here, "states.json")],
  { stdio: "inherit" });
execFileSync("node",
  [join(here, "gen-pick-states.mjs"), join(here, "pick-states.json")],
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
execFileSync("python3",
  [join(here, "native-oracle", "pick-oracle.py"),
   join(here, "pick-states.json"), join(here, "native-pick.json")],
  { stdio: "inherit" });
execFileSync("node",
  [join(here, "compare-pick.mjs"), join(here, "pick-states.json"),
   join(here, "native-pick.json")], { stdio: "inherit" });
