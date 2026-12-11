#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Use clang with a wasm32 linker on PATH or set CLANG to the WASI SDK clang.
const source = fileURLToPath(new URL("./gf3044_native_attitude.c", import.meta.url));
const output = fileURLToPath(new URL("../experiments/gf3044-native-attitude/gf3044-native-attitude.wasm", import.meta.url));
execFileSync(process.env.CLANG ?? "clang", [
  "--target=wasm32-unknown-unknown", "-O2", "-nostdlib", "-ffreestanding", "-mbulk-memory",
  "-fno-math-errno", "-ffp-contract=off", "-Wl,--no-entry,--strip-all,--export-memory",
  "-o", output, source,
], { stdio: "inherit" });
chmodSync(output, 0o644);
console.log(`built ${output}`);
