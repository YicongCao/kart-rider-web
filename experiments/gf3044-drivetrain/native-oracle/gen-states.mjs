#!/usr/bin/env node
/*
 * Deterministic oracle state set for the GF3044 0xA387C0 drivetrain kernel.
 *
 * Groups (all float inputs are f32-quantized):
 *   traction        - throttle chain, scalar ladder, modes, launch latches
 *   brake           - 0.61 s heavy-brake scenario, timer boundaries,
 *                     stop-below-0.2-m/s lateral, slope projection
 *   coast_reverse   - throttle=0, brake=0, reverse gates at +/-0.5 m/s
 *   reverse_recovery - throttle held while rolling backward
 *   downhill_accel  - corner-11-like states: v up to 64 m/s, tangent
 *                     tilted downhill, cotton6 S7 drive magnitudes
 *   telemetry       - town-highway downhill playtest rows (s 3490..3568)
 *
 * The TS-mapped coefficients (g_6bc*g_b44 = forwardAccel*accelMult,
 * g_6c8*g_b44 = backwardAccel*accelMult, coef_6f4/6f8 = gripBrake/slipBrake)
 * are the production-wiring values from kart-tuning.ts (cotton6 S7); they
 * are NOT native-recorded constants (recording is an oracle must-sample).
 *
 * Usage: node gen-states.mjs [out.json] [telemetry.json]
 */
import { readFileSync, writeFileSync } from "node:fs";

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

const rnd = mulberry32(0x243f6a88);

const BASE = {
  dt: f(1 / 60), throttle: 0, brake: 0, v_forward: f(20), v_lateral: f(0),
  speed_world: f(20), mass: f(100), v_144: f(0), b0c: f(1),
  coef_6f4: f(2070), coef_6f8: f(1415), timer_a00: f(0),
  vec_a38: [f(1), 0, 0], vec_c9c8: [0, f(1), 0], vec_a50: [0, 0, f(1)],
  vec_a44: [0, 0, f(1)], vec_c0: [0, f(1), 0], acc_5fc: [0, 0, 0],
  g_6bc: f(21.5), g_b44: f(100), g_80c: f(30), g_818: f(0),
  g_7dc: f(1.5), g_7e8: f(1.2), g_670: f(1.1), g_658: f(1.4),
  g_880: f(1.3), g_8bc: f(1.6), g_920: f(0), g_720: f(0.9), g_6c8: f(17.25),
  st_1c0: 0, st_580: 0, st_1a8: 0, st_938: 0, st_e00: 0, st_a7c: 0,
  b_614: 0, b_6b8: 0, b_5a4: 0, b_1c: 0, a74: 0, e70: 0, x64_mode: 0,
  branch: 0, status: 0,
};

const base = (group) => ({ ...BASE, group });
const R = (a, b) => a + (b - a) * rnd();

function synth(group, overrides) {
  const s = base(group);
  Object.assign(s, overrides);
  for (const k of Object.keys(s)) {
    if (typeof s[k] === "number") s[k] = f(s[k]);
  }
  return s;
}

export function generateStates(telemetryPath) {
  const states = [];
  const downhill = { n: [0, f(0.985), f(-0.174)] }; /* 10 deg downhill normal */

  /* ---- traction ------------------------------------------------------ */
  for (let i = 0; i < 12; i++) {
    const vF = f(R(8, 64));
    states.push(synth("traction", {
      throttle: f([0.25, 0.5, 1][i % 3]),
      v_forward: vF, speed_world: vF,
      g_6bc: f(R(10, 30)), g_b44: f(R(50, 150)),
      vec_a38: [1, 0, 0], vec_c9c8: [0, 1, 0],
    }));
  }
  /* scalar ladder coverage */
  for (const st1a8 of [1, 2, 5, 7, 10]) {
    states.push(synth("traction", {
      throttle: 1, st_1a8: st1a8,
      v_forward: f(20), speed_world: f(20),
      b_614: st1a8 === 1 ? 1 : 0,
      st_938: st1a8 === 1 ? 1 : 0,
    }));
  }
  /* mode chain (0x27c) + phase gates */
  for (const mode of [0, 2, 4, 5, 6, 3]) {
    states.push(synth("traction", {
      throttle: 1, st_938: 1, b_6b8: 1, x64_mode: mode,
      st_1a8: mode === 3 ? 1 : 3,
      v_forward: f(20), speed_world: f(20),
    }));
  }
  /* phase-2 / e70 / launch latches */
  states.push(synth("traction", { throttle: 1, st_1a8: 2, st_e00: 0 }));
  states.push(synth("traction", { throttle: 1, st_1a8: 2, st_e00: 1 }));
  states.push(synth("traction", { throttle: 1, e70: 1, g_658: f(1.4) }));
  states.push(synth("traction", { throttle: 1, b_5a4: 1, g_8bc: f(1.6), g_920: f(25), v_144: f(20) }));
  states.push(synth("traction", { throttle: 1, b_5a4: 1, g_8bc: f(1.6), g_920: f(19), v_144: f(20) }));
  /* slip scalar */
  states.push(synth("traction", { throttle: 1, st_a7c: 1, g_720: f(0.9) }));
  states.push(synth("traction", { throttle: 1, st_a7c: 0, g_720: f(0.9) }));
  /* zero throttle boundary -> brake chain */
  states.push(synth("traction", { throttle: 0.0001 }));
  states.push(synth("brake", { throttle: 0, brake: 0, v_forward: f(20) }));

  /* ---- brake: 0.61 s heavy brake and timer boundaries --------------- */
  for (const timer of [0, 0.1, 0.199, 0.2, 0.2001, 0.21, 0.6, 0.61, 1.0]) {
    states.push(synth("brake", {
      throttle: 0, brake: 1, timer_a00: f(timer),
      v_forward: f(30), v_lateral: f(0.3), speed_world: f(30.04),
    }));
  }
  /* stop-below-0.2-m/s lateral (low-speed brake) */
  for (const [vL, vF] of [[0, 0.4], [0.19, 0.4], [0.21, 0.4], [0, -0.4], [0.3, -0.6]]) {
    states.push(synth("brake", {
      throttle: 0, brake: 1, timer_a00: f(0.05),
      v_forward: f(vF), v_lateral: f(vL), speed_world: f(Math.hypot(vF, vL)),
    }));
  }
  /* slope chain geometry: downhill / uphill / flat / zero c0 */
  for (const [n, b0c] of [
    [downhill.n, 1], [[0, 1, 0], 1], [[0, f(0.707), f(0.707)], 1],
    [[0, 1, 0], 0], [[0, 0, 0], 1], [[0, 0, 1], 1],
  ]) {
    states.push(synth("brake", {
      throttle: 0, brake: f(R(0.3, 1)), timer_a00: f(0.3),
      v_forward: f(40), v_lateral: f(5), speed_world: f(40.3),
      vec_c9c8: n, vec_c0: n, vec_a44: [0, 0, f(40)], b0c: f(b0c),
    }));
  }
  /* st1c0 / st580 set -> no-input block skipped */
  states.push(synth("brake", { throttle: 0, brake: 1, st_1c0: 1, v_forward: f(30) }));
  states.push(synth("brake", { throttle: 0, brake: 0, st_580: 1, v_forward: f(-2), timer_a00: f(0) }));
  /* high-speed brake v >= 0.5 skips timer block entirely */
  states.push(synth("brake", { throttle: 0, brake: 1, v_forward: f(0.5) }));
  states.push(synth("brake", { throttle: 0, brake: 1, v_forward: f(0.5001) }));

  /* ---- coast / reverse ---------------------------------------------- */
  for (const vF of [-2, -0.6, -0.5, -0.49, 0, 0.3, 0.49, 0.5, 0.51, 30]) {
    states.push(synth("coast_reverse", {
      throttle: 0, brake: 0, v_forward: f(vF),
      speed_world: f(Math.abs(vF)), dt: f(1 / 60),
    }));
  }
  /* st gates with brake=0 -> reverse timer also accumulates */
  for (const [st1, st2] of [[1, 0], [0, 1]]) {
    states.push(synth("coast_reverse", {
      throttle: 0, brake: 0, st_1c0: st1, st_580: st2,
      v_forward: f(-0.3), speed_world: f(0.3), timer_a00: f(0.1),
    }));
  }

  /* ---- reverse recovery (throttle held while rolling backward) ------- */
  for (let i = 0; i < 10; i++) {
    const vF = f(-R(0.5, 30));
    states.push(synth("reverse_recovery", {
      throttle: 1, v_forward: vF, speed_world: f(-vF),
      a74: i % 3 === 0 ? 1 : 0, st_a7c: i % 2,
      vec_a50: [0, 0, 1],
    }));
  }
  /* speed_world around the min(5, speed) cap */
  for (const sw of [4.99, 5.0, 5.01, 12]) {
    states.push(synth("reverse_recovery", {
      throttle: 1, v_forward: f(-sw), speed_world: f(sw), a74: 0, st_a7c: 0,
    }));
  }

  /* ---- downhill_accel (corner-11 entry, cotton6 S7 magnitudes) ------- */
  for (let i = 0; i < 14; i++) {
    const vF = f(R(15, 64)); /* up to 230 km/h */
    const tilt = R(0, 0.3); /* downhill tangent tilt */
    const ny = f(Math.sqrt(1 - tilt * tilt));
    states.push(synth("downhill_accel", {
      throttle: f([0.5, 1][i % 2]), v_forward: vF,
      speed_world: f(vF * (1 + R(0, 0.05))),
      vec_a38: [1, 0, 0],
      vec_c9c8: [0, ny, f(-tilt)],
      vec_a50: [0, f(-tilt), ny],
      g_6bc: f(21.5), g_b44: f(100),
      dt: f(1 / 60),
    }));
  }

  /* ---- telemetry (town-highway downhill, s 3490..3568) --------------- */
  let telemetryError = null;
  try {
    const t = JSON.parse(readFileSync(telemetryPath, "utf8"));
    const rows = (t.rows ?? []).filter(
      (r) => typeof r.s === "number" && r.s >= 3490 && r.s <= 3568,
    ).sort((a, b) => a.t - b.t);
    for (const r of rows) {
      const vF = f(Math.sqrt(Math.max(0, r.speed * r.speed - r.lateral * r.lateral)));
      states.push(synth("telemetry", {
        throttle: r.throttle ? 1 : 0,
        brake: r.brake ? 1 : 0,
        v_forward: vF,
        v_lateral: f(r.lateral),
        speed_world: f(r.speed),
        a74: r.drifting ? 1 : 0,
        vec_a38: [1, 0, 0], vec_c9c8: downhill.n, vec_a50: [0, 0, 1],
        vec_a44: [0, 0, f(r.speed)],
        vec_c0: downhill.n,
        dt: f(1 / 60),
      }));
    }
  } catch (err) {
    telemetryError = String(err);
  }
  return { states, telemetryError };
}

const DEFAULT_TELEMETRY =
  "/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/BV1aXfJBREz6/" +
  "camera-study/web-downhill-early/telemetry.json";

if (import.meta.url === `file://${process.argv[1]}` ||
    process.argv[1]?.endsWith("gen-states.mjs")) {
  const outPath = process.argv[2] ?? "states.json";
  const telemetryPath = process.argv[3] ?? DEFAULT_TELEMETRY;
  const { states, telemetryError } = generateStates(telemetryPath);
  const groups = {};
  for (const s of states) groups[s.group] = (groups[s.group] ?? 0) + 1;
  writeFileSync(outPath, JSON.stringify({ groups, states }, null, 1));
  console.log(
    `states: ${states.length} (${Object.entries(groups).map(([g, n]) => `${g} ${n}`).join(", ")}) -> ${outPath}`,
  );
  if (telemetryError) console.log("telemetry skipped:", telemetryError);
}
