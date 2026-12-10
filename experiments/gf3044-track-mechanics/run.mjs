#!/usr/bin/env node
/*
 * Build and verify the GF3044 track-mechanics WASM against the native
 * 0x952040/0xA3E680 constant table:
 *
 *   J stroke, index >= 5 -> state 0xe, 1500 ms, 1.5x
 *   B stroke, flag + index 5 -> state 0xd, 1500 ms, 1.5x
 *   D stroke -> state 0xf, 3000 ms, 2.0x
 *   rail -> 2.0x while attached
 *   expiry -> state 0, timer 0, 1.0x
 *
 * Usage: node experiments/gf3044-track-mechanics/run.mjs [--skip-build]
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  STATE_SIZE,
  readState,
  writeState,
} from "./layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const wasmPath = join(here, "gf3044-track-mechanics.wasm");

if (!process.argv.includes("--skip-build")) {
  execFileSync("node", [join(repo, "wasm-src", "build-track-mechanics.mjs")],
    { stdio: "inherit" });
}

const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
const size = instance.exports.gf3044TrackMechanicsStateSize();
if (size !== STATE_SIZE) {
  throw new Error(`ABI size mismatch: wasm ${size}, layout ${STATE_SIZE}`);
}
const memory = new DataView(instance.exports.memory.buffer);

const BASE = {
  dt: Math.fround(0.002),
  now_ms: 0,
  stroke_j: 0,
  stroke_b: 0,
  stroke_d: 0,
  stroke_index: 0,
  stroke_flag_ok: 0,
  rail: 0,
  rail_direction_ok: 0,
  state_byte: 0,
  timer_ms: 0,
  multiplier: 1,
  rail_active: 0,
  speed: 10,
  effective_speed: 0,
  distance: 0,
  event: 0,
  timer_expired: 0,
  status: 0,
};

const STATUS = 0x7;
const EVENT = {
  boost: 0x1, jump: 0x2, delivery: 0x4, rail: 0x8, expired: 0x10,
};

function run(state) {
  writeState(memory, { ...BASE, ...state });
  instance.exports.gf3044TrackMechanicsStep(0);
  return readState(memory);
}

const rows = [];
let mismatches = 0;
function check(name, actual, expected) {
  const row = { name, expected, actual, mismatches: [] };
  for (const [key, value] of Object.entries(expected)) {
    const got = actual[key];
    const exact = Array.isArray(value)
      ? JSON.stringify(got) === JSON.stringify(value)
      : typeof value === "number" && !Number.isInteger(value)
        ? Math.abs(got - value) <= 1e-5
        : got === value;
    if (!exact) row.mismatches.push({ key, expected: value, actual: got });
  }
  if (row.mismatches.length) mismatches += row.mismatches.length;
  rows.push(row);
}

check("jump-stroke", run({
  stroke_j: 1, stroke_index: 5, speed: 10,
}), {
  state_byte: 0xe, timer_ms: 1500, multiplier: 1.5,
  effective_speed: 15, distance: 0.03,
  event: EVENT.jump, status: STATUS, timer_expired: 0,
});

check("jump-index-gate-4", run({
  stroke_j: 1, stroke_index: 4,
}), {
  state_byte: 0, timer_ms: 0, multiplier: 1,
  effective_speed: 10, event: 0,
});

check("boost-stroke", run({
  stroke_b: 1, stroke_index: 5, stroke_flag_ok: 1, speed: 10,
}), {
  state_byte: 0xd, timer_ms: 1500, multiplier: 1.5,
  effective_speed: 15, distance: 0.03, event: EVENT.boost,
});

check("boost-index-gate-4", run({
  stroke_b: 1, stroke_index: 4, stroke_flag_ok: 1,
}), {
  state_byte: 0, timer_ms: 0, multiplier: 1, event: 0,
});

check("boost-flag-gate", run({
  stroke_b: 1, stroke_index: 5, stroke_flag_ok: 0,
}), {
  state_byte: 0, timer_ms: 0, multiplier: 1, event: 0,
});

check("delivery-stroke", run({
  stroke_d: 1, speed: 10,
}), {
  state_byte: 0xf, timer_ms: 3000, multiplier: 2,
  effective_speed: 20, distance: 0.04, event: EVENT.delivery,
});

check("rail-attached", run({
  rail: 1, rail_direction_ok: 1, speed: 10,
}), {
  state_byte: 0, timer_ms: 0, multiplier: 2, rail_active: 1,
  effective_speed: 20, distance: 0.04, event: EVENT.rail,
});

check("rail-exit", run({
  rail: 0, rail_direction_ok: 0, rail_active: 1, speed: 10,
}), {
  multiplier: 1, rail_active: 0, effective_speed: 10,
});

check("rail-wrong-direction", run({
  rail: 1, rail_direction_ok: 0, speed: 10,
}), {
  multiplier: 1, rail_active: 0, event: 0,
});

check("rail-overrides-jump", run({
  rail: 1, rail_direction_ok: 1, stroke_j: 1, stroke_index: 5,
}), {
  state_byte: 0xe, timer_ms: 1500, multiplier: 2,
  effective_speed: 20, event: EVENT.rail | EVENT.jump,
});

check("same-state-no-retrigger", run({
  state_byte: 0xe, timer_ms: 1500, multiplier: 1.5,
  stroke_j: 1, stroke_index: 5, dt: 0.1,
}), {
  state_byte: 0xe, timer_ms: 1400, multiplier: 1.5,
  event: 0, effective_speed: 15, timer_expired: 0,
});

check("stroke-refreshes-before-expiry", run({
  state_byte: 0xd, timer_ms: 1, multiplier: 1.5,
  stroke_d: 1, dt: 0.002,
}), {
  state_byte: 0xf, timer_ms: 3000, multiplier: 2,
  event: EVENT.delivery, effective_speed: 20, timer_expired: 0,
});

check("rail-event-latches-on-attachment", run({
  rail: 1, rail_direction_ok: 1, rail_active: 1, speed: 10,
}), {
  multiplier: 2, rail_active: 1, event: 0, effective_speed: 20,
});

/* Timer decay over 0.25 s clamped slices: 6 steps exhaust 1500 ms. */
let decay = {
  state_byte: 0xd, timer_ms: 1500, multiplier: 1.5, speed: 10,
};
let last;
for (let i = 0; i < 6; i++) {
  last = run({ ...decay, dt: 0.25 });
  decay = last;
}
check("timer-expiry", last, {
  state_byte: 0, timer_ms: 0, multiplier: 1, timer_expired: 1,
  event: EVENT.expired, effective_speed: 10,
});

/* The rail evidence fixtures are extracted verbatim from the native/exported
   source ranges. Jump stroke data is not present in the workspace and is
   recorded as null rather than synthesized. */
const v15 = JSON.parse(readFileSync(join(
  repo, "tests", "fixtures", "gf3044-rail-village_I15.json"), "utf8"));
const nemo = JSON.parse(readFileSync(join(
  repo, "tests", "fixtures", "gf3044-rail-nemo_I03.json"), "utf8"));
const r14 = JSON.parse(readFileSync(join(
  repo, "tests", "fixtures", "gf3044-boost-village_R14.json"), "utf8"));
const jump = JSON.parse(readFileSync(join(
  repo, "tests", "fixtures", "gf3044-jump-village_L03_03.json"), "utf8"));

const v15Rails = v15.railRanges.map((row) =>
  row.attributes.find((a) => a.name === "rail")?.value);
check("village_I15-rail-fixture", {
  count: v15.railRanges.length,
  highSpeed: v15Rails.filter((v) => v === "highSpeed").length,
  kazamaspeed01: v15Rails.filter((v) => v === "kazamaspeed01").length,
}, { count: 4, highSpeed: 3, kazamaspeed01: 1 });

check("nemo_I03-rail-fixture", {
  sourceSha256: nemo.sourceSha256,
  rangeCount: nemo.railRanges.length,
  count: nemo.railRoads.length,
  name: nemo.railRoads[0]?.name,
  positions: nemo.railRoads[0]?.positions?.length,
}, {
  sourceSha256: "0689a35e3e9557a018f52a9e517554b7057c17021157975f7708da3b6e60dc8a",
  rangeCount: 2,
  count: 1,
  name: "liftup",
  positions: 4,
});

check("village_R14-boost-fixture", {
  count: r14.ranges.length,
  values: r14.ranges.flatMap((row) =>
    row.attributes.filter((a) => a.name === "surface").map((a) => a.value)),
}, { count: 3, values: ["bcharge", "bcharge", "bcharge"] });

check("jump-stroke-data-status", {
  track: jump.track,
  strokeAttributes: jump.strokeAttributes,
  status: jump.strokeAttributeStatus,
  track1sSha256: jump.track1sSha256,
  matches: jump.sourceScan.strokeAttributeMatches + jump.sourceScan.trackIdStrokeAttributeMatches,
}, {
  track: "village_L03_03",
  strokeAttributes: null,
  status: "not-exported-by-web-chain",
  track1sSha256: "ea53eeadded9709b867295ff16d508d8b06e2a6551ecae3c819e3eb2596f2aa3",
  matches: 0,
});

for (const row of rows) {
  console.log(`${row.mismatches.length ? "FAIL" : "ok  "} ${row.name}`);
  for (const m of row.mismatches) {
    console.log(`     ${m.key}: expected ${m.expected}, got ${m.actual}`);
  }
}
console.log(`ALL: ${rows.length} cases, ${mismatches} mismatches`);

writeFileSync(join(here, "compare-summary.json"),
  JSON.stringify({
    schema: 1,
    cases: rows.length,
    mismatches,
    statusBits: STATUS,
    rows,
  }, null, 1) + "\n");
process.exitCode = mismatches === 0 ? 0 : 1;
