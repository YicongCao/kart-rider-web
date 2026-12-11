#!/usr/bin/env node
/*
 * Deterministic states for the 0xA3C250 collision oracle. The supplied
 * centroid/triangle replaces 0x968AA0's scene pick; all other response math
 * is the native function.
 */
import { writeFileSync } from "node:fs";

const f = Math.fround;
const states = [];

const BASE = {
  dt: f(0.002),
  pos_x: 0, pos_y: 0, pos_z: f(-1),
  vel_cc: 0, vel_d0: 0,
  tri0_x: 0, tri0_y: 0, tri0_z: 0,
  tri1_x: 1, tri1_y: 0, tri1_z: 0,
  tri2_x: 0, tri2_y: 1, tri2_z: 0,
  normal_x: 0, normal_y: 0, normal_z: 1,
  centroid_x: 0, centroid_y: 0, centroid_z: f(1),
  a44_x: 0, a44_y: 1, a44_z: 0,
  a38_x: 1, a38_y: 0, a38_z: 0,
  a50_x: 0, a50_y: 0, a50_z: 1,
  candidate_hit: 1,
  forced_deep: 0,
  out_enabled: 1,
  suppress_event: 0,
  wall_threshold: f(0.65),
  push_scale: f(0.7),
  tangent_damp: f(0.1),
  time_ms: f(-1),
  event_cooldown_ms: f(-1),
  wall_count: 0,
  gauge_gate: 0,
  gauge_scale: f(1),
  gauge: 0,
  gauge_balance: 0,
  wall_contact_flag: 0,
  gauge_active: 0,
  miniboost_latch: 0,
  throttle: 0,
  steer_mag: 0,
  steer_invert: 0,
  assist_eligible: 0,
  drift_input: 0,
  yaw_steer: 0,
  assist_strength: 0,
  assist_position_threshold: f(100),
  charge_flag: 0,
  charge_eligible: 0,
  charge_disabled: 0,
  balance_gate: 0,
};

function mk(group, overrides = {}) {
  const s = { ...BASE, group, ...overrides };
  const has = (prefix) =>
    Object.prototype.hasOwnProperty.call(overrides, `${prefix}_x`);
  if (has("centroid") && !has("normal")) {
    s.normal_x = s.centroid_x;
    s.normal_y = s.centroid_y;
    s.normal_z = s.centroid_z;
  } else if (has("normal") && !has("centroid")) {
    s.centroid_x = s.normal_x;
    s.centroid_y = s.normal_y;
    s.centroid_z = s.normal_z;
  }
  for (const k of Object.keys(s)) {
    if (typeof s[k] === "number" && ![
      "candidate_hit", "forced_deep", "out_enabled", "suppress_event",
      "wall_count", "gauge_gate", "wall_contact_flag", "gauge_active",
      "miniboost_latch", "steer_invert", "assist_eligible", "drift_input",
      "charge_flag", "charge_eligible", "charge_disabled",
    ].includes(k)) s[k] = f(s[k]);
  }
  return s;
}

/* Deep-wall push/damping: 14 orientations and two velocity regimes. */
for (let i = 0; i < 14; i++) {
  const a = 0.08 + i * 0.041;
  const z = 0.78 + (i % 5) * 0.045;
  const cx = f(Math.sin(a) * (0.25 + (i % 4) * 0.07));
  const cy = f(Math.cos(a) * (0.1 + (i % 3) * 0.06));
  const cz = f(z);
  states.push(mk("deep-wall", {
    pos_x: f(-0.15 - (i % 5) * 0.08),
    pos_y: f(0.05 * ((i % 3) - 1)),
    pos_z: f(-0.45 - i * 0.035),
    vel_cc: f((i % 2 ? -1 : 1) * (1.5 + i * 0.31)),
    vel_d0: f((i % 3 ? -1 : 1) * (0.4 + i * 0.13)),
    centroid_x: cx, centroid_y: cy, centroid_z: cz,
    a44_x: f(Math.sin(i * 0.7)), a44_y: f(Math.cos(i * 0.7)), a44_z: f(0.2),
    a38_x: f(Math.cos(i * 0.4)), a38_y: f(-Math.sin(i * 0.4)), a38_z: f(0.1),
    a50_x: f(Math.sin(i * 1.1) * 0.2), a50_y: f(0.1), a50_z: f(0.9),
  }));
}

/* Threshold/forced-deep boundaries. */
for (const [i, z] of [0.65, 0.650001, 0.649999, 0.2, 0.1, 0.9].entries()) {
  states.push(mk("deep-boundary", {
    pos_x: f(-0.2), pos_y: f(0.03), pos_z: f(-0.7),
    vel_cc: f(2 + i), vel_d0: f(-0.5 - i * 0.2),
    centroid_x: f(0.2), centroid_y: f(0.1), centroid_z: f(z),
    forced_deep: i === 5 ? 1 : 0,
  }));
}
for (let i = 0; i < 4; i++) {
  states.push(mk("deep-boundary", {
    pos_x: f(-0.1 - i * 0.1), pos_y: f(0.01 * i), pos_z: f(-0.2 - i * 0.2),
    vel_cc: f(3 - i), vel_d0: f(1.5 + i),
    centroid_x: f(0.05 * i), centroid_y: f(0.15), centroid_z: f(0.1),
    forced_deep: 1,
  }));
}

/* Shallow events: fresh, cooldown-suppressed, and repeated counts. */
for (let i = 0; i < 10; i++) {
  states.push(mk("shallow-event", {
    pos_x: f(-0.3 - i * 0.03), pos_y: f(0.02 * (i % 3)), pos_z: f(-0.8),
    vel_cc: f(1 + i * 0.2), vel_d0: f(-2 + i * 0.15),
    centroid_x: f(0.18 + i * 0.02), centroid_y: f(0.08), centroid_z: f(0.25),
    time_ms: f(5000 + i * 100),
    event_cooldown_ms: f(-1),
    wall_count: i,
    gauge_gate: 1,
    gauge_scale: f(0.25 + (i % 4) * 0.25),
    gauge: f(2 + i * 0.5),
    gauge_balance: f(0.3),
    wall_contact_flag: 1,
  }));
}
for (let i = 0; i < 8; i++) {
  states.push(mk("shallow-cooldown", {
    pos_x: f(-0.2 - i * 0.02), pos_y: f(0.01 * i), pos_z: f(-0.6),
    vel_cc: f(-1 - i * 0.1), vel_d0: f(0.5 + i * 0.05),
    centroid_x: f(-0.15), centroid_y: f(0.05), centroid_z: f(0.3),
    time_ms: f(5000 + i * 200),
    event_cooldown_ms: f(4000 + i * 200),
    wall_count: 7,
    gauge_gate: 1,
    gauge_scale: f(0.8),
    gauge: f(3),
    gauge_balance: f(0.1),
  }));
}

/* Gauge scaling edge cases, including scale 0 and a suppressed event. */
for (let i = 0; i < 8; i++) {
  states.push(mk("gauge-scale", {
    pos_x: f(-0.1 - i * 0.02), pos_y: f(0), pos_z: f(-0.4),
    vel_cc: f(0.5), vel_d0: f(-0.4),
    centroid_x: f(0.1), centroid_y: f(0), centroid_z: f(0.2),
    time_ms: 6000,
    event_cooldown_ms: i % 2 ? -1 : 5900,
    suppress_event: i % 3 === 0 ? 1 : 0,
    wall_count: i,
    gauge_gate: 1,
    gauge_scale: [0, 0.1, 0.5, 1, 2, -0.25, 0.75, 0.333][i],
    gauge: i % 2 ? 0 : 2.5,
    gauge_balance: f(0.4),
    wall_contact_flag: 1,
    miniboost_latch: 1,
  }));
}

/*
 * Low-speed wall assist, 0xA3C8D6..0xA3CC21. The native test is
 * |+0xc0..c8|^2 < 100 and steer == +/-1, throttle == 1, +0x188 set, +0xa74
 * clear. Normals deliberately include lengths above and below one so a
 * normalising transcription cannot pass accidentally.
 */
for (let i = 0; i < 18; i++) {
  const a = 0.15 + i * 0.19;
  const speed = 0.55 + (i % 5) * 0.23;
  const side = i % 2 ? -1 : 1;
  const nx = Math.sin(a) * (0.4 + (i % 4) * 0.3);
  const ny = Math.cos(a) * 0.35;
  const nz = 0.08 + (i % 6) * 0.07;
  const tangentX = nz, tangentZ = -nx;
  states.push(mk("low-speed-assist", {
    pos_x: f(-nx * speed + tangentX * 0.12),
    pos_y: f(-ny * speed),
    pos_z: f(-nz * speed + tangentZ * 0.12),
    vel_cc: f(side * (1 + i * 0.1)), vel_d0: f(-1 - i * 0.05),
    normal_x: f(nx), normal_y: f(ny), normal_z: f(nz),
    a50_x: f(Math.sin(a * 0.8)), a50_y: f(0.2 + (i % 3) * 0.2),
    a50_z: f(Math.cos(a * 0.8)),
    a38_x: f(Math.cos(a * 0.4)), a38_y: f(-Math.sin(a * 0.4)), a38_z: 0,
    throttle: 1, steer_mag: side, steer_invert: i % 3 === 0 ? 1 : 0,
    assist_eligible: 1, drift_input: 0,
    yaw_steer: f(0.1 * i - 0.5),
    time_ms: f(7000 + i * 70), event_cooldown_ms: f(6900),
    out_enabled: 0,
  }));
}
for (const [i, overrides] of [
  { pos_x: 0, pos_y: 0, pos_z: -9.99, assist_eligible: 1, throttle: 1,
    steer_mag: 1, normal_z: 0.1 },
  { pos_x: 0, pos_y: 0, pos_z: -10.01, assist_eligible: 1, throttle: 1,
    steer_mag: 1, normal_z: 0.1 },
  { pos_x: -1, pos_y: -2, pos_z: -3, assist_eligible: 1, throttle: 0,
    steer_mag: 1, normal_z: 0.1 },
  { pos_x: -1, pos_y: -2, pos_z: -3, assist_eligible: 1, throttle: 1,
    steer_mag: 0, normal_z: 0.1 },
  { pos_x: -1, pos_y: -2, pos_z: -3, assist_eligible: 1, throttle: 1,
    steer_mag: 1, drift_input: 1, normal_z: 0.1 },
  { pos_x: -1, pos_y: -2, pos_z: -3, assist_eligible: 0, throttle: 1,
    steer_mag: 1, normal_z: 0.1 },
].entries()) {
  states.push(mk("low-speed-boundary", {
    normal_x: 0.2, normal_y: 0.1, normal_z: -1,
    a50_x: 0, a50_y: 0.3, a50_z: 1,
    time_ms: 9000, event_cooldown_ms: -1, out_enabled: 0,
    ...overrides,
  }));
}

/* No-pick path. The native function should leave every kart field untouched. */
for (let i = 0; i < 4; i++) {
  states.push(mk("no-hit", {
    candidate_hit: 0,
    pos_x: f(i), pos_y: f(-i), pos_z: f(0.25 * i),
    vel_cc: f(1 + i), vel_d0: f(-1 - i),
    centroid_x: f(0.1), centroid_y: f(0.2), centroid_z: f(0.9),
    time_ms: -1,
  }));
}

writeFileSync(process.argv[2] ?? "states.json",
  JSON.stringify({ schema: 1, states }, null, 1) + "\n");
console.log(`generated ${states.length} collision states`);
