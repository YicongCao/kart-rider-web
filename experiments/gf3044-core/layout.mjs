/*
 * Linear-memory layout for gf3044_state. Field order mirrors
 * wasm-src/gf3044_abi.h; every field is 4 bytes so offsets are 4*i.
 * gf3044StateSize() exported by the module must equal FIELDS.length * 4.
 */
export const FIELDS = [
  "steer_mag", "steer_sign", "max_steer_deg", "throttle",
  "v_forward", "v_lateral", "yaw_rate", "speed_world",
  "slip_force_640",
  "mass", "front_grip", "rear_grip", "drift_trigger_factor",
  "drift_trigger_time", "drift_slip_factor", "drift_lean_factor",
  "steer_lean_factor", "corner_draw_factor", "steer_constraint",
  "steer_factor", "rec_front_add", "rec_rear_add", "rec_drift_mul",
  "drift_input", "linger", "trigger", "trigger_timer", "slip_state",
  "surface_mode", "flag_6b9", "drift_event", "miniboost_latch",
  "miniboost_window", "drift_cnt", "drift_cnt_rate", "drift_cnt_limit",
  "steer", "steer_prev", "time_now", "time_prev_drift", "dt",
  "front_force", "rear_force", "lateral_force", "yaw_torque",
  "roll_torque", "corner_draw", "drift_intensity", "status",
  "drift_event_fired",
  /* ABI v2 (0xA35D60 gauge): appended, v1 offsets unchanged. */
  "gauge_mode_1cc", "gauge_flag_188", "gauge_state_e00",
  "drift_max_gauge", "gauge_elapsed", "gauge",
  "per_drift_cap_6bc", "drift_cap_b44", "gauge_charge",
  "gauge_branch", "gauge_status",
];

export const OFFSETS = Object.fromEntries(
  FIELDS.map((name, i) => [name, 4 * i]),
);
export const STATE_SIZE = FIELDS.length * 4;

const INT_FIELDS = new Set([
  "drift_cnt_limit", "status", "drift_event_fired",
  "gauge_branch", "gauge_status",
]);

export function writeState(view, state, base = 0) {
  for (const name of FIELDS) {
    const offset = base + OFFSETS[name];
    if (INT_FIELDS.has(name)) {
      view.setInt32(offset, state[name] | 0, true);
    } else {
      view.setFloat32(offset, Math.fround(state[name] ?? 0), true);
    }
  }
}

export function readState(view, base = 0) {
  const state = {};
  for (const name of FIELDS) {
    const offset = base + OFFSETS[name];
    state[name] = INT_FIELDS.has(name)
      ? view.getInt32(offset, true)
      : view.getFloat32(offset, true);
  }
  return state;
}
