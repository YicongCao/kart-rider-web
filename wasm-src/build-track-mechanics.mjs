#!/usr/bin/env node
/*
 * Build the GF3044 track-mechanics WASM without Emscripten:
 *   1. clang --target=wasm32-unknown-unknown -O3 -nostdlib -S
 *   2. normalize clang pseudo-assembly into standard WAT
 *   3. wat2wasm from the pinned wabt npm package
 *
 * Output: experiments/gf3044-track-mechanics/gf3044-track-mechanics.wasm
 * Usage: node wasm-src/build-track-mechanics.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const playerRail = process.argv[2] === "--player-rail";
const moduleName = playerRail ? "gf3044-player-rail" : "gf3044-track-mechanics";
const outDir = join(repo, "experiments", moduleName);
const src = playerRail
  ? join(outDir, "player_rail.c")
  : join(repo, "wasm-src", "gf3044_track_mechanics.c");
const wasm = join(outDir, `${moduleName}.wasm`);
const temp = mkdtempSync(join(tmpdir(), "gf3044-mechanics-"));
const rawWat = join(temp, "mechanics.clang.wat");
const wat = join(temp, "mechanics.wat");

const clang = process.env.CLANG ?? "clang";
execFileSync(clang, [
  "--target=wasm32-unknown-unknown",
  "-O3",
  "-nostdlib",
  "-ffreestanding",
  "-fno-math-errno",
  "-ffp-contract=off",
  "-S",
  "-o",
  rawWat,
  src,
], { stdio: "inherit" });

const lines = readFileSync(rawWat, "utf8").split("\n");
const funcs = [];
const exports = [];
let i = 0;
while (i < lines.length) {
  const line = lines[i].trimEnd();
  const t = line.trimStart();
  if (t.startsWith(".section")) {
    i += 1;
    while (i < lines.length && !lines[i].trimStart().startsWith(".section") &&
           !lines[i].includes(":")) i += 1;
    continue;
  }
  if (t.startsWith(".export_name")) {
    const m = t.match(/^\.export_name\s+(\S+),\s*(\S+)/);
    if (m) exports.push({ func: m[1], name: m[2] });
    i += 1;
    continue;
  }
  if (t.startsWith(".") || line === "" || line.includes("# -- Begin function") ||
      line.includes("# -- End function") || t.startsWith("# %bb")) {
    i += 1;
    continue;
  }
  const label = t.match(/^(\S+):/);
  if (label && !line.includes("=")) {
    const name = label[1];
    const body = [];
    let signature = null;
    i += 1;
    while (i < lines.length) {
      const b = lines[i];
      if (b.trim() === "end_function") {
        i += 1;
        break;
      }
      if (b.trim().startsWith("#")) {
        i += 1;
        continue;
      }
      const sig = b.trim().match(/^\.functype\s+\S+\s+\(([^)]*)\)\s*->\s*\(([^)]*)\)/);
      if (sig) {
        signature = { params: sig[1].trim(), results: sig[2].trim() };
        i += 1;
        continue;
      }
      const loc = b.trim().match(/^\.local\s+(.+)$/);
      if (loc) {
        body.push(`(local ${loc[1].trim()})`);
        i += 1;
        continue;
      }
      if (b.trim().startsWith(".")) {
        i += 1;
        continue;
      }
      body.push(b.split("#")[0]);
      i += 1;
    }
    funcs.push({ name, signature, body });
    continue;
  }
  i += 1;
}

const out = [
  "(module",
  "  (memory (export \"memory\") 2)",
  "  (global $__stack_pointer (mut i32) (i32.const 65536))",
];
const endTokens = new Set(["end_block", "end_if", "end_loop", "end_try"]);
for (const f of funcs) {
  if (f.name.startsWith("gf3044_scratch")) continue;
  const params = f.signature?.params
    ? ` (param ${f.signature.params.replaceAll(",", " ")})`
    : "";
  const results = f.signature?.results
    ? ` (result ${f.signature.results.replaceAll(",", " ")})`
    : "";
  out.push(`  (func $${f.name}${params}${results}`);
  for (const b of f.body) {
    let instr = b.trim();
    instr = instr.replace(/\b(f32|i32|f64|i64)\.select\b/g, "select");
    instr = instr.replace(/\b(f32|f64)\.const\s+infinity\b/g, "$1.const inf");
    instr = instr.replace(/\bglobal\.(get|set)\s+__stack_pointer\b/g,
      "global.$1 $__stack_pointer");
    instr = instr.replace(/^call\s+(?!\$)([A-Za-z_][\w.]*)\s*$/, "call $$$1");
    instr = instr.replace(/^\(local\s+(.+)\)$/, (m, types) =>
      `(local ${types.replaceAll(",", " ")})`);
    if (endTokens.has(instr)) instr = "end";
    instr = instr.replace(
      /\b(f32|i32|f64|i64)\.(load|store)(8|16|32)?(_u|_s)?\s+(-?\d+)\b/g,
      (m, vt, op, width, kind, offset) =>
        `${vt}.${op}${width ?? ""}${kind ?? ""} offset=${offset}`,
    );
    instr = instr.replace(/offset=(-?\d+):p2align=\d+/g, "offset=$1");
    out.push(`    ${instr}`);
  }
  out.push("  )");
}
for (const e of exports) out.push(`  (export "${e.name}" (func $${e.func}))`);
out.push(")");
writeFileSync(wat, out.join("\n") + "\n");

mkdirSync(outDir, { recursive: true });
execFileSync("npx", ["--yes", "--package=wabt@1.0.39", "wat2wasm", wat, "-o", wasm],
  { stdio: "inherit" });
console.log(`built ${wasm}`);
