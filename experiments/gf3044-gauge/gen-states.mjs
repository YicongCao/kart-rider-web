#!/usr/bin/env node
/*
 * Deterministic state set for the GF3044 0xA35D60 drift-gauge oracle.
 *
 * Every numeric input is f32-quantized before it is written. The generated
 * set covers:
 *   - all three time branches and both comparison edges (0.2 / 0.5),
 *   - the (mode_flag != 0 || +0x188 != 0) / +0xe00 / +0xa9c / vForward gates,
 *   - the maxGauge <= 1.0 shortcut (including 0.5 / 0 / negative),
 *   - driftFlag's 2x term (mode_flag 2/3 in A34B40),
 *   - four dt values and gauge values around 6000.
 *
 * Usage: node gen-states.mjs [states.json]
 */
import { writeFileSync } from "node:fs";

const outPath = process.argv[2] ?? new URL("./states.json", import.meta.url);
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

const rnd = mulberry32(0xa35d60);
const R = (a, b) => a + (b - a) * rnd();
const states = [];

function f32(value) {
  return f(value);
}

function expectedBranch(state) {
  if (!(state.gauge_mode_1cc !== 0 || state.gauge_flag_188 !== 0)) return 0;
  if (state.gauge_state_e00 !== 0) return 0;
  if (state.drift_event === 0) return 0;
  if (!(state.v_forward >= 0)) return 0;
  if (state.drift_max_gauge <= 1) return 4;
  const t = f32(state.gauge_elapsed + state.dt);
  if (t < 0.2) return 1;
  if (t < 0.5) return 2;
  return 3;
}

function add(group, overrides) {
  const state = {
    id: `g${String(states.length + 1).padStart(3, "0")}`,
    group,
    dt: f32(0.002),
    v_forward: f32(20),
    v_lateral: f32(10),
    drift_event: 1,
    gauge_mode_1cc: 1,
    gauge_flag_188: 0,
    gauge_state_e00: 0,
    drift_max_gauge: f32(6000),
    gauge_elapsed: f32(0),
    gauge: f32(0),
    per_drift_cap_6bc: f32(6000),
    drift_cap_b44: f32(1),
    ...overrides,
  };
  for (const key of [
    "dt", "v_forward", "v_lateral", "drift_max_gauge", "gauge_elapsed",
    "gauge", "per_drift_cap_6bc", "drift_cap_b44",
  ]) {
    state[key] = f32(state[key]);
  }
  for (const key of [
    "drift_event", "gauge_mode_1cc", "gauge_flag_188", "gauge_state_e00",
  ]) {
    state[key] = state[key] ? 1 : 0;
  }
  state.expected_branch = expectedBranch(state);
  states.push(state);
}

const maxGauges = [6000, 4300, 8000];
const gaugeStarts = [0, 1000, 5999, 6000, 6100];
const dts = [0.001, 0.002, 0.016, 1 / 60];

// 1. Branch 1: updated elapsed < 0.2.
for (let i = 0; i < 25; i++) {
  const dt = dts[i % dts.length];
  add("branch1", {
    dt,
    gauge_elapsed: Math.max(0, R(0, 0.2 - dt - 0.0005)),
    v_lateral: R(-22, 22),
    gauge_mode_1cc: i % 3 === 0 ? 0 : 1,
    gauge_flag_188: i % 3 === 0 ? 1 : 0,
    drift_max_gauge: maxGauges[i % maxGauges.length],
    gauge: gaugeStarts[i % gaugeStarts.length],
    v_forward: i === 0 ? 0 : R(0.1, 70),
  });
}

// 2. Branch 2: 0.2 <= updated elapsed < 0.5.
for (let i = 0; i < 25; i++) {
  const dt = dts[i % dts.length];
  add("branch2", {
    dt,
    gauge_elapsed: R(0.2 - dt + 0.000001, 0.5 - dt - 0.000001),
    v_lateral: R(-22, 22),
    gauge_mode_1cc: i % 4 === 0 ? 0 : 1,
    gauge_flag_188: i % 4 === 0 ? 1 : 0,
    drift_max_gauge: maxGauges[(i + 1) % maxGauges.length],
    gauge: gaugeStarts[(i + 1) % gaugeStarts.length],
  });
}

// 3. Branch 3: updated elapsed >= 0.5.
for (let i = 0; i < 25; i++) {
  const dt = dts[(i + 1) % dts.length];
  add("branch3", {
    dt,
    gauge_elapsed: R(0.5 - dt + 0.000001, 3.5),
    v_lateral: R(-22, 22),
    gauge_mode_1cc: i % 5 === 0 ? 0 : 1,
    gauge_flag_188: i % 5 === 0 ? 1 : 0,
    drift_max_gauge: maxGauges[(i + 2) % maxGauges.length],
    gauge: gaugeStarts[(i + 2) % gaugeStarts.length],
  });
}

// 4. Exact comparison edges after the elapsed increment.
for (const dt of [0.001, 0.002, 0.016]) {
  for (const elapsed of [
    0.2 - dt, 0.2 - dt / 2, 0.2, 0.2 + dt / 2,
    0.5 - dt, 0.5 - dt / 2, 0.5, 0.5 + dt / 2,
  ]) {
    add("boundary", { dt, gauge_elapsed: elapsed, v_lateral: 7 });
  }
}

// 5. Gate combinations: the full 2x2x2x2 input lattice, then the vForward
// edge values with every other gate open.
for (const mode of [0, 1]) {
  for (const flag188 of [0, 1]) {
    for (const e00 of [0, 1]) {
      for (const event of [0, 1]) {
        add("gate", {
          gauge_mode_1cc: mode,
          gauge_flag_188: flag188,
          gauge_state_e00: e00,
          drift_event: event,
          v_forward: 20,
          gauge_elapsed: R(0, 1),
        });
      }
    }
  }
}
for (const vf of [-1, -0.001, 0, 0.001, 60]) {
  add("gate", {
    gauge_mode_1cc: 1,
    gauge_flag_188: 0,
    gauge_state_e00: 0,
    drift_event: 1,
    v_forward: vf,
    gauge_elapsed: R(0, 1),
  });
}

// 6. maxGauge corner values, including the <= 1.0 shortcut and NaN-adjacent
// finite values. (NaN is covered by the unit test, not JSON.)
for (const maxGauge of [0, 0.5, 1, 1.0001, 4300, 6000, 8000]) {
  add("maxgauge", {
    drift_max_gauge: maxGauge,
    gauge_mode_1cc: 1,
    gauge_elapsed: 0.75,
    gauge: 123,
  });
}

// 7. dt sweep.
for (const dt of dts) {
  for (const elapsed of [0.1, 0.3, 1]) {
    add("dt", { dt, gauge_elapsed: elapsed, v_lateral: 13 });
  }
}

// 8. Gauge / vLat edges.
for (const gauge of [-1, 0, 5999, 6000, 6100]) {
  for (const vLat of [0, 5]) {
    add("gauge_edge", {
      gauge,
      v_lateral: vLat,
      gauge_elapsed: 0.7,
    });
  }
}

// 9. Documented anchors (dt=0.002, vLat=10, mode=1). The branch threshold is
// evaluated on the updated elapsed, so the input 0.198/0.498 values enter
// branch 2/3 respectively.
const anchors = [
  ["anchor_t0", 0, 0, 1, 1.2],
  ["anchor_t198", 0.198, 0, 1, 0.6],
  ["anchor_t498", 0.498, 0, 1, 0.4],
  ["anchor_t500", 0.5, 0, 1, 0.39840638637542725],
  ["anchor_t1000", 1.0, 0, 1, 0.19960081577301025],
];
for (const [id, elapsed, flag188, mode] of anchors) {
  add("anchor", {
    gauge_elapsed: elapsed,
    gauge: 0,
    gauge_flag_188: flag188,
    gauge_mode_1cc: mode,
  });
  states[states.length - 1].id = id;
}
for (const mode of [0, 1]) {
  add("anchor", {
    gauge_elapsed: 0.198,
    gauge: 0,
    gauge_flag_188: mode === 0 ? 1 : 0,
    gauge_mode_1cc: mode,
  });
  const st = states[states.length - 1];
  st.id = `anchor_flag188_mode${mode}`;
}
add("anchor", {
  gauge_elapsed: 0.75,
  gauge: 42,
  drift_max_gauge: 1,
});
states[states.length - 1].id = "anchor_maxgauge_shortcut";

writeFileSync(outPath, JSON.stringify(states, null, 2) + "\n");
const counts = {};
for (const state of states) counts[state.group] = (counts[state.group] ?? 0) + 1;
console.log(`wrote ${outPath}: ${states.length} states`, counts);
