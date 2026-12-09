/*
 * Linear-memory layout for gf3044_long_state. Field order mirrors
 * wasm-src/gf3044_a387c0_abi.h; every field is 4 bytes so offsets are 4*i.
 * gf3044LongStateSize() exported by the module must equal FIELDS.length * 4.
 */
export const FIELDS = [
  "dt", "a04", "a10_a10", "gate_a1c",
  "phase_1c0", "phase_580", "phase_938", "phase_1a8",
  "phase_e00", "phase_a7c",
  "b614", "b6b8", "b5a4", "a74", "e70", "input_state",
  "c6bc",
  "c818", "c80c", "c7dc", "c7e8", "c670", "c658", "c880", "c8bc",
  "c920", "c720", "c6c8", "cb44", "c6f4", "c6f8", "a60", "a70", "mass",
  "v_forward",
  "v_a50x", "v_a50y", "v_a50z",
  "v_a44x", "v_a44y", "v_a44z",
  "v_a38x", "v_a38y", "v_a38z",
  "v_9c8x", "v_9c8y", "v_9c8z",
  "b144", "b0c", "a00",
  "world_x", "world_y", "world_z",
  "acc_x", "acc_y", "acc_z",
  "c0_x", "c0_y", "c0_z",
  "path",
  "f14", "thrust",
];

export const OFFSETS = Object.fromEntries(
  FIELDS.map((name, i) => [name, 4 * i]),
);
export const STATE_SIZE = FIELDS.length * 4;

const INT_FIELDS = new Set([
  "gate_a1c", "phase_1c0", "phase_580", "phase_938",
  "phase_1a8", "phase_e00", "phase_a7c", "b614", "b6b8", "b5a4", "a74",
  "e70", "input_state", "path",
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
