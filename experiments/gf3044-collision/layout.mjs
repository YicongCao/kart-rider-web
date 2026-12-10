/*
 * Field order for gf3044_collision_state. Every field is four bytes.
 * Must match wasm-src/gf3044_collision_abi.h.
 */
export const FIELDS = [
  "dt",
  "pos_x", "pos_y", "pos_z",
  "vel_cc", "vel_d0",
  "tri0_x", "tri0_y", "tri0_z",
  "tri1_x", "tri1_y", "tri1_z",
  "tri2_x", "tri2_y", "tri2_z",
  "normal_x", "normal_y", "normal_z",
  "centroid_x", "centroid_y", "centroid_z",
  "a44_x", "a44_y", "a44_z",
  "a38_x", "a38_y", "a38_z",
  "a50_x", "a50_y", "a50_z",
  "candidate_hit", "forced_deep", "out_enabled", "suppress_event",
  "wall_threshold", "push_scale", "tangent_damp",
  "penetration", "collision", "deep_wall", "shallow_wall",
  "out_flag", "out_depth", "time_ms", "event_cooldown_ms", "wall_count",
  "gauge_gate", "gauge_scale", "gauge", "gauge_balance",
  "wall_contact_flag", "gauge_active", "miniboost_latch", "gauge_event",
  "throttle", "steer_mag", "steer_invert", "assist_eligible", "drift_input",
  "yaw_steer", "assist_flag", "assist_strength", "assist_position_threshold",
  "charge_flag", "charge_eligible", "charge_disabled", "balance_gate",
  "gauge_delta",
  "status",
];

export const INT_FIELDS = new Set([
  "candidate_hit", "forced_deep", "out_enabled", "suppress_event",
  "collision", "deep_wall", "shallow_wall", "out_flag", "wall_count",
  "gauge_gate", "wall_contact_flag", "gauge_active", "miniboost_latch",
  "gauge_event", "steer_invert", "assist_eligible", "drift_input",
  "assist_flag", "charge_flag", "charge_eligible", "charge_disabled", "status",
]);

export const OFFSETS = Object.fromEntries(
  FIELDS.map((name, i) => [name, i * 4]),
);
export const STATE_SIZE = FIELDS.length * 4;

export function writeState(view, state, base = 0) {
  for (const name of FIELDS) {
    const off = base + OFFSETS[name];
    if (INT_FIELDS.has(name)) view.setInt32(off, state[name] | 0, true);
    else view.setFloat32(off, Math.fround(state[name] ?? 0), true);
  }
}

export function readState(view, base = 0) {
  const state = {};
  for (const name of FIELDS) {
    const off = base + OFFSETS[name];
    state[name] = INT_FIELDS.has(name)
      ? view.getInt32(off, true)
      : view.getFloat32(off, true);
  }
  return state;
}
