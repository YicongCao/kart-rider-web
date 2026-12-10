/*
 * Field order for gf3044_tri_box_state / gf3044_pick_state /
 * gf3044_pick_triangle. Every field is four bytes and must match
 * wasm-src/gf3044_collision_abi.h.
 */
export const TRI_BOX_FIELDS = [
  "half_x", "half_y", "half_z",
  "a_x", "a_y", "a_z",
  "b_x", "b_y", "b_z",
  "c_x", "c_y", "c_z",
  "intersects",
];

export const PICK_TRIANGLE_FIELDS = [
  "a_x", "a_y", "a_z",
  "b_x", "b_y", "b_z",
  "c_x", "c_y", "c_z",
  "normal_x", "normal_y", "normal_z",
  "extra0_x", "extra0_y", "extra0_z", "extra0_w",
  "item_x", "item_y", "item_z",
];

export const PICK_STATE_FIELDS = [
  "center_x", "center_y", "center_z",
  "m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8",
  "half_x", "half_y", "half_z",
  "tris_ptr", "tri_count", "out_index", "out_hit",
  "out_normal_x", "out_normal_y", "out_normal_z",
  "out_centroid_x", "out_centroid_y", "out_centroid_z",
  "out_extra0_x", "out_extra0_y", "out_extra0_z", "out_extra0_w",
  "out_item_x", "out_item_y", "out_item_z",
];

const INT_FIELDS = new Set([
  "intersects", "tris_ptr", "tri_count", "out_index", "out_hit",
]);

function offsets(fields) {
  return Object.fromEntries(fields.map((name, i) => [name, i * 4]));
}

export const TRI_BOX_OFFSETS = offsets(TRI_BOX_FIELDS);
export const PICK_TRIANGLE_OFFSETS = offsets(PICK_TRIANGLE_FIELDS);
export const PICK_STATE_OFFSETS = offsets(PICK_STATE_FIELDS);
export const TRI_BOX_SIZE = TRI_BOX_FIELDS.length * 4;
export const PICK_TRIANGLE_SIZE = PICK_TRIANGLE_FIELDS.length * 4;
export const PICK_STATE_SIZE = PICK_STATE_FIELDS.length * 4;

export function writeFields(view, base, fields, fieldOffsets, state) {
  for (const name of fields) {
    const off = base + fieldOffsets[name];
    if (INT_FIELDS.has(name)) view.setInt32(off, state[name] | 0, true);
    else view.setFloat32(off, Math.fround(state[name] ?? 0), true);
  }
}

export function readFields(view, base, fields, fieldOffsets) {
  const state = {};
  for (const name of fields) {
    const off = base + fieldOffsets[name];
    state[name] = INT_FIELDS.has(name)
      ? view.getInt32(off, true)
      : view.getFloat32(off, true);
  }
  return state;
}
