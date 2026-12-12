import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("./gf3044_vehicle_step.c", import.meta.url));
const output = fileURLToPath(new URL("../experiments/gf3044-vehicle-step/gf3044-vehicle-step.wasm", import.meta.url));
execFileSync(process.env.CLANG ?? "clang", [
  "--target=wasm32-unknown-unknown", "-O2", "-nostdlib", "-ffreestanding",
  "-Wl,--no-entry,--strip-all,--export-memory", "-o", output, source,
], { stdio: "inherit" });
chmodSync(output, 0o644);
