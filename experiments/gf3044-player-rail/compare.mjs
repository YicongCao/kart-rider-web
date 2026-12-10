import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { aiRailMultiplier, railClamp, railEntry, railPending, railProjection } from "./reference.ts";

const [vectorsFile, engine = "both"] = process.argv.slice(2);
assert(vectorsFile && ["both", "ts", "wasm"].includes(engine),
  "Usage: node compare.mjs <oracle.json> [both|ts|wasm]");
const vectors = JSON.parse(await readFile(vectorsFile, "utf8"));
const counts = { ts: 0, wasm: 0, ai: 0 };
const compare = (implementation, row, actual, expected) => {
  assert.deepEqual(actual, expected, `${implementation}: ${row.case}`);
  counts[implementation]++;
};

if (engine !== "wasm") {
  for (const row of vectors.pending) {
    const { mode, speed, timers } = row.input;
    compare("ts", row, railPending(mode, speed, timers), { mode: row.mode, timers: row.timers });
  }
  for (const row of vectors.entry) {
    const { position, projected, limit } = row.input;
    compare("ts", row, railEntry(position, projected, limit), row.accepted);
  }
  for (const row of vectors.projection) {
    compare("ts", row, railProjection(row.input), row.out);
  }
  for (const row of vectors.clamp) {
    const { velocity, direction, bounds } = row.input;
    compare("ts", row, railClamp(velocity, direction, bounds), row.velocity);
  }
}

if (engine !== "ts") {
  const wasm = await readFile(new URL("./gf3044-player-rail.wasm", import.meta.url));
  const { instance } = await WebAssembly.instantiate(wasm);
  const { memory, rail_pending, rail_entry, rail_projection, rail_clamp } = instance.exports;
  const state = new Float32Array(memory.buffer, 0, 27);

  for (const row of vectors.pending) {
    const { mode, speed, timers } = row.input;
    state.set(timers);
    const nextMode = rail_pending(0, mode, speed);
    compare("wasm", row, { mode: nextMode, timers: Array.from(state.subarray(0, 3)) },
      { mode: row.mode, timers: row.timers });
  }
  for (const row of vectors.entry) {
    const { position, projected, limit } = row.input;
    state.set([...position, ...projected]);
    compare("wasm", row, rail_entry(0, limit), row.accepted);
  }
  for (const row of vectors.projection) {
    const { position, projected, tangent, normal, basis, elapsed, dt, rail, mode, flag, exit_timer } = row.input;
    state.set([...position, ...projected, ...tangent, ...normal, ...basis, elapsed, dt, +rail, mode, flag, exit_timer]);
    const accepted = rail_projection(0);
    compare("wasm", row, {
      accepted, basis: Array.from(state.subarray(12, 21)),
      elapsed: state[21], mode: state[24], flag: state[25], exit_timer: state[26],
    }, row.out);
  }
  for (const row of vectors.clamp) {
    const { velocity, direction, bounds } = row.input;
    state.set([...velocity, ...direction]);
    rail_clamp(0, ...bounds);
    compare("wasm", row, Array.from(state.subarray(0, 3)), row.velocity);
  }
}

for (const row of vectors.ai) {
  compare("ai", row, aiRailMultiplier(row.rail, row.milliseconds, row.before), row.after);
}
console.log(JSON.stringify(counts));
