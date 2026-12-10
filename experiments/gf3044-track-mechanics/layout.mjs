/*
 * Field order for gf3044_track_mechanics_state. Every field is four bytes.
 * Must match wasm-src/gf3044_track_mechanics_abi.h.
 */
export const FIELDS = [
  "dt",
  "now_ms",
  "stroke_j", "stroke_b", "stroke_d",
  "stroke_index", "stroke_flag_ok",
  "rail", "rail_direction_ok",
  "state_byte", "timer_ms", "multiplier", "rail_active",
  "speed", "effective_speed", "distance",
  "event", "timer_expired", "status",
];

export const INT_FIELDS = new Set([
  "now_ms", "stroke_j", "stroke_b", "stroke_d", "stroke_index",
  "stroke_flag_ok", "rail", "rail_direction_ok", "state_byte",
  "rail_active", "event", "timer_expired", "status",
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
