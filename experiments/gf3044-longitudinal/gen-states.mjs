#!/usr/bin/env node
/*
 * Deterministic oracle state set for the GF3044 0xA387C0 longitudinal
 * kernel.
 *
 * Groups:
 *   downhill-accel  - 70 m downhill straight-line acceleration, throttle 1,
 *                     v_forward 5 -> 63 m/s (corner-11 entry regime)
 *   brake-061       - 0.61 s heavy brake from ~63 m/s (throttle 0, brake 1)
 *   coast           - throttle released, brake 0, speed decay
 *   reverse-low     - low-speed reverse with/without drift input
 *   boundary        - 0.5/-0.5/0.2/0.8 compare edges + NaN-path notes
 *   phase-sweep     - phase_1a8 x {0,1,2,7,10,12} on a driving profile
 *   random          - seeded structured sweep across every input field
 *   telemetry       - town-highway downhill corner-11 telemetry rows
 *                     (s ~ 3490..3568) mapped onto the ABI (throttle,
 *                     v_forward/v_lateral/speed, drift/slip flags)
 *
 * Phase values are fixture inputs: the native game supplies them from its
 * phase objects; the ABI seam replaces those objects with bytes. See
 * docs/gf3044-drift-wasm-longitudinal.md.
 *
 * Usage: node gen-states.mjs [out.json] [telemetry.json]
 */
import { readFileSync, writeFileSync } from "node:fs";

const outPath = process.argv[2] ?? "states.json";
const telemetryPath =
  process.argv[3] ??
  "/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/BV1aXfJBREz6/" +
    "camera-study/web-downhill-early/telemetry.json";

const f = Math.fround;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = mulberry32(0x387c0);

const BASE = {
  dt: f(0.002),
  a04: 0, a10_a10: 0, gate_a1c: 0,
  phase_1c0: 0, phase_580: 0, phase_938: 0, phase_1a8: 0,
  phase_e00: 0, phase_a7c: 0,
  b614: 0, b6b8: 0, b5a4: 0, a74: 0, e70: 0, input_state: 0,
  c6bc: f(1), c818: f(1), c80c: f(0.9), c7dc: f(1), c7e8: f(0.8), c670: f(0.9),
  c658: f(0.95), c880: f(0.85), c8bc: f(1), c920: f(0.5), c720: f(0.3),
  c6c8: f(1), cb44: f(0.5), c6f4: f(1.5), c6f8: f(0.5),
  a60: 0, a70: f(20), mass: f(100),
  v_forward: f(20),
  v_a50x: 0, v_a50y: 0, v_a50z: f(20),
  v_a44x: 0, v_a44y: 0, v_a44z: f(20),
  v_a38x: 0, v_a38y: f(1), v_a38z: 0,
  v_9c8x: 0, v_9c8y: 0, v_9c8z: f(1),
  b144: f(0.4), b0c: f(1), a00: 0,
  world_x: 0, world_y: f(-1), world_z: 0,
  acc_x: 0, acc_y: 0, acc_z: 0,
  c0_x: 0, c0_y: f(-1), c0_z: 0,
  path: 0,
};

const INT_KEYS = new Set([
  "gate_a1c", "phase_1c0", "phase_580", "phase_938",
  "phase_1a8", "phase_e00", "phase_a7c", "b614", "b6b8", "b5a4", "a74",
  "e70", "input_state", "path",
]);

function mk(group, overrides = {}) {
  const s = { ...BASE, group, ...overrides };
  for (const k of Object.keys(s)) {
    if (INT_KEYS.has(k)) s[k] = s[k] | 0;
    else if (typeof s[k] === "number") s[k] = f(s[k]);
  }
  return s;
}

const states = [];

// ---- downhill-accel: 70 m of full-throttle acceleration ------------------
{
  const dist = 70;
  let v = 5;
  let s = 0;
  let i = 0;
  while (s < dist && i < 500) {
    const accel = f(1.8 + 0.3 * Math.sin(i / 12)); /* 1.5..2.1 m/s^2 */
    states.push(mk("downhill-accel", {
      a04: f(1), a10_a10: 0,
      v_forward: f(v),
      v_a50z: f(v), v_a44z: f(v),
      a70: f(v), a60: f(0),
      b0c: f(1),
    }));
    const vNext = v + accel * 0.002;
    s += v * 0.002;
    v = vNext;
    i += 1;
  }
}

// ---- brake-061: 0.61 s heavy braking from ~63 m/s ------------------------
{
  let v = 63;
  for (let i = 0; i < 31; i++) {
    const decel = f(8 + 1.5 * Math.sin(i / 5)); /* 6.5..9.5 m/s^2 */
    states.push(mk("brake-061", {
      a04: 0, a10_a10: f(1),
      v_forward: f(v),
      v_a50z: f(v), v_a44z: f(v),
      a70: f(v), a60: f(i % 3 ? 0.2 : -0.2),
      b0c: f(1),
    }));
    v -= decel * 0.002;
  }
}

// ---- coast: throttle/brake released, speed decay ------------------------
{
  let v = 63;
  for (let i = 0; i < 30; i++) {
    states.push(mk("coast", {
      a04: 0, a10_a10: 0,
      v_forward: f(v),
      v_a50z: f(v), v_a44z: f(v),
      a70: f(v), a60: f(0),
      b0c: f(1),
    }));
    v -= f(0.06) * v * 0.002 + 0.1 * 0.002;
  }
}

// ---- reverse-low: low-speed reverse, drift on/off ------------------------
for (let i = 0; i < 10; i++) {
  const v = f(-(0.3 + i * 0.15));
  states.push(mk("reverse-low", {
    a04: f(i % 2 ? 1 : 0), a10_a10: f(i % 2 ? 0 : 1),
    v_forward: v, a70: f(Math.abs(v)), a60: 0,
    v_a50z: v, v_a44z: v,
    a74: i % 2, phase_a7c: (i + 1) % 2,
    b0c: f(0),
  }));
}
for (let i = 0; i < 10; i++) {
  const v = f(-(2 + i * 0.5));
  states.push(mk("reverse-low", {
    a04: f(1),
    v_forward: v, a70: f(Math.abs(v)), a60: 0,
    v_a50z: v, v_a44z: v,
    a74: i % 3 === 0, phase_a7c: i % 3 === 1,
    b0c: f(i % 3 === 2),
  }));
}

// ---- boundary: compare edges --------------------------------------------
for (const v of [0.49, 0.5, 0.51, -0.49, -0.5, -0.51, 0.2, 0.21]) {
  states.push(mk("boundary", {
    a04: 0, a10_a10: 0,
    v_forward: f(v), a70: f(Math.abs(v)), a60: f(0),
    v_a50z: f(v), v_a44z: f(v),
    b0c: f(1), a00: f(0.199),
  }));
}
for (const [a00, a60] of [[0.19, 0.19], [0.2, 0.19], [0.2, 0.2], [0.21, 0.19], [0.5, 0.1]]) {
  states.push(mk("boundary", {
    a04: 0, a10_a10: 0,
    v_forward: f(0.3), a70: f(0.3), a60: f(a60),
    v_a50z: f(0.3), v_a44z: f(0.3),
    b0c: f(1), a00: f(a00),
  }));
}
// gate byte swaps which component is throttle/brake
for (const gate of [0, 1]) {
  states.push(mk("boundary", {
    gate_a1c: gate,
    a04: f(1), a10_a10: f(0.5),
    v_forward: f(20), a70: f(20),
    v_a50z: f(20), v_a44z: f(20),
    b0c: f(1),
  }));
}

// ---- phase sweep on a driving profile ------------------------------------
for (const p1a8 of [0, 1, 2, 7, 10, 12]) {
  for (const [p1c0, p580, p938, pe00, pa7c] of [
    [0, 0, 0, 0, 0], [0, 0, 0, 0, 1], [0, 0, 1, 0, 1],
    [1, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 1, 0, 0],
  ]) {
    states.push(mk("phase-sweep", {
      a04: f(1),
      phase_1a8: p1a8, phase_1c0: p1c0, phase_580: p580,
      phase_938: p938, phase_e00: pe00, phase_a7c: pa7c,
      b614: 0, b6b8: p938, input_state: (p938 ? 2 : 0), e70: 0, b5a4: 0,
      v_forward: f(25), a70: f(25), a60: f(1.2),
      v_a50z: f(25), v_a44z: f(25),
    }));
  }
}

// ---- seeded random sweep --------------------------------------------------
{
  const R = (a, b) => a + (b - a) * rnd();
  for (let i = 0; i < 60; i++) {
    const vF = f(i % 2 ? R(-8, 8) : R(-0.55, 0.55));
    const vL = f(R(-12, 12));
    const gate = i % 3 === 0 ? 1 : 0;
    states.push(mk("random", {
      a04: f(R(0, 1)), a10_a10: f(R(0, 1)), gate_a1c: gate,
      phase_1c0: (i % 7 === 0) | 0, phase_580: (i % 5 === 0) | 0,
      phase_938: (i % 2) | 0,
      phase_1a8: [0, 1, 2, 7, 10, 12][i % 6] | 0,
      phase_e00: (i % 4 === 0) | 0, phase_a7c: (i % 2) | 0,
      b614: (i % 5 === 0) | 0, b6b8: (i % 3 === 0) | 0,
      b5a4: (i % 4 === 0) | 0, a74: (i % 2) | 0,
      e70: (i % 6 === 0) | 0,
      input_state: [0, 2, 4, 5, 6, 1, 3][i % 7] | 0,
      c6bc: f(R(0.5, 1.5)), c818: f(R(0.2, 1.5)), c80c: f(R(0.2, 1.5)),
      c7dc: f(R(0.5, 1.5)), c7e8: f(R(0.5, 1.5)),
      c670: f(R(0.5, 1.2)), c658: f(R(0.5, 1.2)),
      c880: f(R(0.5, 1.2)), c8bc: f(R(0.5, 1.5)),
      c920: f(R(0.1, 1)), b144: f(R(0.1, 1)),
      c720: f(R(0.1, 0.9)), c6c8: f(R(0.5, 1.5)), cb44: f(R(0.2, 1)),
      c6f4: f(R(0.5, 2)), c6f8: f(R(0.2, 1)),
      a60: vL, a70: f(R(0, 65)), mass: f(R(80, 140)),
      v_forward: vF,
      v_a50x: vL, v_a50z: f(vF),
      v_a44x: vL, v_a44z: f(vF),
      b0c: f(i % 2), a00: f(R(0, 1.2)),
      world_x: f(R(-1, 1)), world_y: f(R(-1, 1)), world_z: f(R(-1, 1)),
      c0_x: f(R(-1, 1)), c0_y: f(R(-1, 1)), c0_z: f(R(-1, 1)),
    }));
  }
}

// ---- telemetry: downhill corner-11 rows ----------------------------------
{
  const t = JSON.parse(readFileSync(telemetryPath, "utf8"));
  const rows = t.rows
    .filter((r) => typeof r.s === "number" && r.s >= 3490 && r.s <= 3568)
    .sort((a, b) => a.t - b.t);
  const step = Math.max(1, Math.floor(rows.length / 40));
  let n = 0;
  for (let i = 0; i < rows.length && n < 40; i += step) {
    const r = rows[i];
    const vF = f(Math.sqrt(Math.max(0, r.speed * r.speed - r.lateral * r.lateral)));
    const drifting = r.drifting || r.driftPhase !== "none";
    states.push(mk("telemetry", {
      a04: r.throttle ? f(1) : 0, a10_a10: 0,
      phase_a7c: drifting ? 1 : 0, a74: r.drifting ? 1 : 0,
      phase_1a8: n % 2 ? 2 : 0,
      v_forward: vF, a60: f(r.lateral), a70: f(r.speed),
      v_a50x: f(r.lateral), v_a50z: vF,
      v_a44x: f(r.lateral), v_a44z: vF,
      b0c: f(1),
    }));
    n += 1;
  }
}

const counts = {};
for (const s of states) counts[s.group] = (counts[s.group] ?? 0) + 1;
writeFileSync(outPath, JSON.stringify({ groups: counts, states }, null, 1));
console.log(`states: ${states.length} ${JSON.stringify(counts)} -> ${outPath}`);
