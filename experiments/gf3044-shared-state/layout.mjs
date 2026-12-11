/*
 * Linear-memory layout for gf3044_core_state. Field order mirrors
 * wasm-src/gf3044_core_shared_abi.h; every field is 4 bytes.
 *
 * gf3044CoreStateSize() exported by the shared module must equal
 * FIELDS.length * 4 (588).
 */
export const FIELDS = [
  /* host per-substep inputs / pose */
  "dt", "throttle", "brake", "v_forward", "v_lateral", "speed_world",
  "yaw_rate", "mass", "surface_mode", "steer_mag", "steer_sign",
  "max_steer_deg", "time_now", "drift_input", "trigger", "trigger_timer",
  "linger", "slip_force_640", "slip_state",
  /* A39040 tuning + surface rows */
  "front_grip", "rear_grip", "drift_trigger_factor", "drift_trigger_time",
  "drift_slip_factor", "drift_lean_factor", "steer_lean_factor",
  "corner_draw_factor", "steer_constraint", "steer_factor",
  "rec_div0", "rec_div1", "rec_div2",
  "rec_blend_mul0", "rec_blend_mul1", "rec_blend_mul2",
  "rec_autoslip_gate0", "rec_autoslip_gate1", "rec_autoslip_gate2",
  "rec_drift_div0", "rec_drift_div1", "rec_drift_div2",
  "rec_front_add0", "rec_front_add1", "rec_front_add2",
  "rec_rear_add0", "rec_rear_add1", "rec_rear_add2",
  "rec_drift_mul0", "rec_drift_mul1", "rec_drift_mul2",
  "rec_linger_front_add0", "rec_linger_front_add1", "rec_linger_front_add2",
  "rec_linger_rear_add0", "rec_linger_rear_add1", "rec_linger_rear_add2",
  "rec_linger_drift_mul0", "rec_linger_drift_mul1", "rec_linger_drift_mul2",
  "rec_drift_steer_scale0", "rec_drift_steer_scale1", "rec_drift_steer_scale2",
  "rec_linger_steer_scale0", "rec_linger_steer_scale1", "rec_linger_steer_scale2",
  /* A387C0-only geometry, tuning, gates, outputs */
  "v_144", "b0c", "coef_6f4", "coef_6f8", "timer_a00",
  "a38_x", "a38_y", "a38_z", "c9c8_x", "c9c8_y", "c9c8_z",
  "a50_x", "a50_y", "a50_z", "a44_x", "a44_y", "a44_z",
  "c0_x", "c0_y", "c0_z",
  "g_80c", "g_818", "g_7dc", "g_7e8", "g_670", "g_658",
  "g_880", "g_8bc", "g_920", "g_720", "g_6c8",
  "st_1c0", "st_580", "st_1a8", "st_938",
  "b_614", "b_6b8", "b_5a4", "b_1c",
  "e70", "x64_mode", "drivetrain_branch", "drivetrain_status",
  /* canonical native-object fields shared by two/three kernels */
  "field_6bc", "field_b44", "phase_e00", "drift_event",
  "acc_x", "acc_y", "acc_z",
  /* A39040/A35D60 state and outputs */
  "flag_6b9", "miniboost_latch", "miniboost_window",
  "drift_cnt", "drift_cnt_rate", "drift_cnt_limit",
  "steer", "steer_prev", "time_prev_drift",
  "front_force", "rear_force", "lateral_force", "yaw_torque", "roll_torque",
  "corner_draw", "drift_intensity", "lateral_status", "drift_event_fired",
  "blend_a30", "blend_a34", "c634", "c638", "b63c", "timer_ac4",
  "gauge_mode_1cc", "gauge_flag_188", "drift_max_gauge",
  "gauge_elapsed", "gauge", "gauge_charge", "gauge_branch", "gauge_status",
];

export const OFFSETS = Object.fromEntries(
  FIELDS.map((name, i) => [name, 4 * i]),
);
export const STATE_SIZE = FIELDS.length * 4;

/* Debug stage trace written by wasm-src/gf3044_core_shared.c. Offsets are
 * relative to gf3044CoreTraceOffset(), not to the canonical state. */
export const TRACE_FIELDS = [
  "drive_acc_x", "drive_acc_y", "drive_acc_z", "drive_timer_a00",
  "lateral_acc_x", "lateral_acc_y", "lateral_acc_z",
  "lateral_front_force", "lateral_rear_force", "lateral_roll_torque",
  "lateral_corner_draw", "lateral_drift_event", "lateral_status",
  "gauge_elapsed", "gauge", "gauge_status",
  "drive_ptr", "drive_in_acc_x", "drive_in_acc_y", "drive_in_acc_z",
  "lateral_ptr", "lateral_in_acc_x", "lateral_in_acc_y", "lateral_in_acc_z",
  "window_ptr", "window_in_latch", "window_in_seconds",
  "window_out_latch", "window_out_seconds",
  "gauge_ptr", "gauge_in_drift_event", "gauge_effective_drift_event",
  "gauge_in_value", "gauge_in_elapsed", "gauge_out_drift_event",
];
export const TRACE_OFFSETS = Object.fromEntries(
  TRACE_FIELDS.map((name, i) => [name, 4 * i]),
);
export const TRACE_SIZE = TRACE_FIELDS.length * 4;

const INT_FIELDS = new Set([
  "st_1c0", "st_580", "st_1a8", "st_938",
  "b_614", "b_6b8", "b_5a4", "b_1c", "e70", "x64_mode",
  "drivetrain_branch", "drivetrain_status", "phase_e00",
  "drift_cnt_limit", "lateral_status", "drift_event_fired",
  "gauge_branch", "gauge_status",
]);

export function writeCore(view, state, base = 0) {
  for (const name of FIELDS) {
    const offset = base + OFFSETS[name];
    if (INT_FIELDS.has(name)) {
      view.setInt32(offset, state[name] | 0, true);
    } else {
      view.setFloat32(offset, Math.fround(state[name] ?? 0), true);
    }
  }
}

export function readCore(view, base = 0) {
  const state = {};
  for (const name of FIELDS) {
    const offset = base + OFFSETS[name];
    state[name] = INT_FIELDS.has(name)
      ? view.getInt32(offset, true)
      : view.getFloat32(offset, true);
  }
  return state;
}

export function readTrace(view, base = 0) {
  const state = {};
  for (const name of TRACE_FIELDS) {
    state[name] = view.getFloat32(base + TRACE_OFFSETS[name], true);
  }
  return state;
}

/** Fields the host writes every substep in the experiment. */
export const STEP_INPUT_FIELDS = [
  "dt", "throttle", "brake", "v_forward", "v_lateral", "speed_world",
  "yaw_rate", "surface_mode", "steer_mag", "steer_sign", "time_now",
  "drift_input",
];

/** Fields the experiment reads back as the three-core result. */
export const STEP_OUTPUT_FIELDS = [
  "front_force", "rear_force", "lateral_force", "yaw_torque", "roll_torque",
  "corner_draw", "drift_intensity", "drift_event", "drift_input",
  "slip_state", "surface_mode", "linger", "trigger", "trigger_timer",
  "drift_cnt", "miniboost_latch", "miniboost_window",
  "drivetrain_branch", "drivetrain_status", "lateral_status",
  "acc_x", "acc_y", "acc_z", "timer_a00",
  "gauge", "gauge_elapsed", "gauge_charge", "gauge_branch", "gauge_status",
];

/**
 * Count DataView byte traffic for the given fields. Used by the experiment
 * to report the real JS<->WASM boundary copy per substep.
 */
export function readFields(view, base, names) {
  const out = {};
  let bytes = 0;
  for (const name of names) {
    out[name] = INT_FIELDS.has(name)
      ? view.getInt32(base + OFFSETS[name], true)
      : view.getFloat32(base + OFFSETS[name], true);
    bytes += 4;
  }
  return { values: out, bytes };
}

export function writeFields(view, base, state, names) {
  let bytes = 0;
  for (const name of names) {
    if (INT_FIELDS.has(name)) {
      view.setInt32(base + OFFSETS[name], state[name] | 0, true);
    } else {
      view.setFloat32(base + OFFSETS[name], Math.fround(state[name] ?? 0), true);
    }
    bytes += 4;
  }
  return bytes;
}

// Attitude extension v1. The canonical vehicle pointer still uses the 588 B stride.
export const ATTITUDE_VERSION = 1;
export const ATTITUDE_BASE = 0x21200;
export const ATTITUDE_FIELDS = [
  "valid", "was_grounded", "grounded", "contact_mask", "previous_contact_mask",
  "support_valid", "landing", "flags",
  "px", "py", "pz", "qx", "qy", "qz", "qw", "wx", "wy", "wz",
  "compression0", "compression1", "compression2", "compression3",
  "previous_compression0", "previous_compression1", "previous_compression2", "previous_compression3",
  "support_height", "support_vertical_speed", "suspension_y", "displacement",
  "vx", "vy", "vz", "dt", "mass", "inverse_inertia", "damping",
  "fx", "fy", "fz", "tx", "ty", "tz", "jump_vx", "jump_vy", "jump_vz",
  "correction_x", "correction_z", "wall_yaw_delta", "velocity_correction_x", "velocity_correction_z",
  "nx", "ny", "nz", "rest_compression",
];
export const ATTITUDE_OFFSETS = Object.fromEntries(
  ATTITUDE_FIELDS.map((name, i) => [name, i * 4]),
);
export const ATTITUDE_SIZE = ATTITUDE_FIELDS.length * 4;
export const ATTITUDE_F32_START = ATTITUDE_OFFSETS.px;
export const ATTITUDE_JUMP = 1;
export const ATTITUDE_IDLE = 2;
