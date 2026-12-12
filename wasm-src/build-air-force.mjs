import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("./gf3044_air_force.c", import.meta.url));
const output = process.argv[2] ?? fileURLToPath(new URL(
  "../experiments/gf3044-air-force/gf3044_air_force.wasm", import.meta.url,
));
execFileSync(process.env.CLANG ?? "clang", [
  "--target=wasm32-unknown-unknown", "-O2", "-nostdlib", "-ffreestanding", "-mbulk-memory",
  "-fno-math-errno", "-ffp-contract=off", "-Wl,--no-entry,--strip-all,--export-memory",
  "-o", output, source,
], { stdio: "inherit" });
chmodSync(output, 0o644);
