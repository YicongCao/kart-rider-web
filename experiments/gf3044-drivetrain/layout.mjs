/*
 * Linear-memory layout for gf3044_drivetrain_state. Field order mirrors
 * wasm-src/gf3044_drivetrain_abi.h; every field is 4 bytes so offsets are
 * 4*i. gf3044DrivetrainStateSize() exported by the module must equal
 * FIELDS.length * 4.
 */
export const FIELDS = [
  "dt", "throttle", "brake", "v_forward", "v_lateral", "speed_world",
  "mass", "v_144", "b0c", "coef_6f4", "coef_6f8", "timer_a00",
  "a38_x", "a38_y", "a38_z", "c9c8_x", "c9c8_y", "c9c8_z",
  "a50_x", "a50_y", "a50_z", "a44_x", "a44_y", "a44_z",
  "c0_x", "c0_y", "c0_z", "acc_x", "acc_y", "acc_z",
  "g_6bc", "g_b44", "g_80c", "g_818", "g_7dc", "g_7e8", "g_670",
  "g_658", "g_880", "g_8bc", "g_920", "g_720", "g_6c8",
  "st_1c0", "st_580", "st_1a8", "st_938", "st_e00", "st_a7c",
  "b_614", "b_6b8", "b_5a4", "b_1c", "a74",
  "e70", "x64_mode", "branch", "status",
];

export const OFFSETS = Object.fromEntries(
  FIELDS.map((name, i) => [name, 4 * i]),
);
export const STATE_SIZE = FIELDS.length * 4;

const INT_FIELDS = new Set([
  "st_1c0", "st_580", "st_1a8", "st_938", "st_e00", "st_a7c",
  "b_614", "b_6b8", "b_5a4", "b_1c", "a74", "e70", "x64_mode",
  "branch", "status",
]);

const VEC_FIELDS = {
  "vec_a38": ["a38_x", "a38_y", "a38_z"],
  "vec_c9c8": ["c9c8_x", "c9c8_y", "c9c8_z"],
  "vec_a50": ["a50_x", "a50_y", "a50_z"],
  "vec_a44": ["a44_x", "a44_y", "a44_z"],
  "vec_c0": ["c0_x", "c0_y", "c0_z"],
  "acc_5fc": ["acc_x", "acc_y", "acc_z"],
};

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

/** Expand vector aliases into component fields (for test ergonomics). */
export function withVectors(state) {
  const out = { ...state };
  for (const [alias, comps] of Object.entries(VEC_FIELDS)) {
    if (Array.isArray(out[alias])) {
      const [x, y, z] = out[alias];
      out[comps[0]] = x;
      out[comps[1]] = y;
      out[comps[2]] = z;
      delete out[alias];
    }
  }
  return out;
}
