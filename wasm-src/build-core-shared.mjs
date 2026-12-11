#!/usr/bin/env node
/*
 * Build the single-instance GF3044 shared core without Emscripten:
 *
 *   1. clang --target=wasm32-unknown-unknown -O3 -nostdlib -S  (WAT text)
 *   2. normalize the clang pseudo-assembly into standard WAT
 *   3. wat2wasm from the wabt npm package
 *
 * Input:  wasm-src/gf3044_core_shared.c, which includes the three existing
 *         kernel bodies and the attitude reference against the shared layout.
 * Output: experiments/gf3044-shared-state/gf3044-core-shared.wasm
 *         (one memory, three pages; no imports).
 *
 * Usage: node wasm-src/build-core-shared.mjs
 */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(repo, "wasm-src", "gf3044_core_shared.c");
const tmp = mkdtempSync(join(tmpdir(), "gf3044-core-shared-"));
const rawWat = join(tmp, "gf3044_core_shared.clang.wat");
const wat = join(tmp, "gf3044_core_shared.wat");
const outDir = join(repo, "experiments", "gf3044-shared-state");
const wasm = join(outDir, "gf3044-core-shared.wasm");

const clang = process.env.CLANG ?? "clang";
execFileSync(clang, [
  "--target=wasm32-unknown-unknown",
  "-O3",
  "-nostdlib",
  "-ffreestanding",
  "-fno-math-errno",
  "-S",
  "-o",
  rawWat,
  src,
], { stdio: "inherit" });

const text = readFileSync(rawWat, "utf8");
const lines = text.split("\n");
const funcs = [];
const exports = [];
let i = 0;
while (i < lines.length) {
  const line = lines[i].trimEnd();
  const t = line.trimStart();
  if (t.startsWith(".section")) {
    i += 1;
    while (i < lines.length && !lines[i].trimStart().startsWith(".section") &&
           !lines[i].includes(":")) {
      i += 1;
    }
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

const out = [];
out.push("(module");
out.push("  (global $__stack_pointer (mut i32) (i32.const 0x10000))");
out.push("  (memory (export \"memory\") 3)");
const endTokens = new Set(["end_block", "end_if", "end_loop", "end_try"]);
for (const f of funcs) {
  if (f.name.startsWith("gf3044_scratch") ||
      f.name.startsWith("gf3044_gauge_scratch")) continue;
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
    instr = instr.replace(
      /\b(f32|f64)\.const\s+infinity\b/g, "$1.const inf");
    instr = instr.replace(/^call\s+(?!\$)([A-Za-z_][\w.]*)\s*$/, "call $$$1");
    instr = instr.replace(
      /^global\.(get|set)\s+__stack_pointer$/, "global.$1 $__stack_pointer");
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
for (const e of exports) {
  out.push(`  (export "${e.name}" (func $${e.func}))`);
}
out.push(")");
writeFileSync(wat, out.join("\n") + "\n");

mkdirSync(outDir, { recursive: true });
execFileSync("npx", [
  "--yes", "--package=wabt@1.0.39", "wat2wasm", wat, "-o", wasm,
], { stdio: "inherit" });
rmSync(tmp, { recursive: true, force: true });
console.log(`built ${wasm}`);
