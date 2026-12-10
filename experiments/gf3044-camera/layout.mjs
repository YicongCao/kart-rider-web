/*
 * Byte layout for wasm-src/gf3044_camera_abi.h. Every field is four bytes.
 * The native ChaseCameraman prefix is 0x00..0x4f; the host ABI starts at
 * 0x50 and is append-only.
 */
export const FIELDS = [
  ["vtable_mirror", "u32"],
  ["refcount_mirror", "u32"],
  ["reset_flag", "u32"],
  ["kart_ref_mirror", "u32"],
  ["pad_0x10", "u32"],
  ["orientation_w", "f32"],
  ["orientation_x", "f32"],
  ["orientation_y", "f32"],
  ["orientation_z", "f32"],
  ["filtered_speed", "f32"],
  ["camera_position_x", "f32"],
  ["camera_position_y", "f32"],
  ["camera_position_z", "f32"],
  ["fov_deg", "f32"],
  ["previous_ms", "u32"],
  ["extra_pitch", "f32"],
  ["kart_position_x", "f32"],
  ["kart_position_y", "f32"],
  ["kart_position_z", "f32"],
  ["mode", "u32"],
  ["abi_version", "u32"],
  ["time_now_ms", "u32"],
  ["kart_in_x", "f32"],
  ["kart_in_y", "f32"],
  ["kart_in_z", "f32"],
  ["kart_right_x", "f32"],
  ["kart_right_y", "f32"],
  ["kart_right_z", "f32"],
  ["kart_forward_x", "f32"],
  ["kart_forward_y", "f32"],
  ["kart_forward_z", "f32"],
  ["kart_up_x", "f32"],
  ["kart_up_y", "f32"],
  ["kart_up_z", "f32"],
  ["kart_speed", "f32"],
  ["wide_view", "u32"],
  ["host_flags", "u32"],
  ["out_position_x", "f32"],
  ["out_position_y", "f32"],
  ["out_position_z", "f32"],
  ["out_right_x", "f32"],
  ["out_right_y", "f32"],
  ["out_right_z", "f32"],
  ["out_up_x", "f32"],
  ["out_up_y", "f32"],
  ["out_up_z", "f32"],
  ["out_forward_x", "f32"],
  ["out_forward_y", "f32"],
  ["out_forward_z", "f32"],
  ["out_fov_deg", "f32"],
  ["status", "i32"],
  ["out_elapsed_ms", "u32"],
  ["reserved_0xd0", "u32"],
];

export const OFFSETS = Object.fromEntries(
  FIELDS.map(([name], index) => [name, index * 4]),
);
export const CAMERA_STATE_SIZE = FIELDS.length * 4;
/** Host-chosen base; the C step rejects a NULL pointer. */
export const CAMERA_STATE_BASE = 0x1000;

export const CAMERA_ABI_VERSION = 2;
export const CAMERA_OK = 0;
export const CAMERA_HOST_INITIALIZED = 1;

const WRITERS = {
  u32: (view, offset, value) => view.setUint32(offset, value >>> 0, true),
  i32: (view, offset, value) => view.setInt32(offset, value | 0, true),
  f32: (view, offset, value) => view.setFloat32(offset, Math.fround(value), true),
};

const READERS = {
  u32: (view, offset) => view.getUint32(offset, true),
  i32: (view, offset) => view.getInt32(offset, true),
  f32: (view, offset) => view.getFloat32(offset, true),
};

export function writeCameraState(view, state, base = 0) {
  for (const [name, type] of FIELDS) {
    WRITERS[type](view, base + OFFSETS[name], state[name] ?? 0);
  }
}

export function readCameraState(view, base = 0) {
  const state = {};
  for (const [name, type] of FIELDS) {
    state[name] = READERS[type](view, base + OFFSETS[name]);
  }
  return state;
}

/**
 * Writes only the host-owned tail. Orientation, filtered speed, FOV timestamp
 * and the previous camera position stay in WASM linear memory between steps.
 */
export function writeCameraInputs(view, input, base = 0) {
  const set = (name, value) => {
    const type = FIELDS.find(([field]) => field === name)[1];
    WRITERS[type](view, base + OFFSETS[name], value);
  };
  set("abi_version", input.abiVersion ?? CAMERA_ABI_VERSION);
  set("time_now_ms", Math.max(0, Math.round(input.timeNowMs ?? 0)));
  set("kart_in_x", input.kartPosition.x);
  set("kart_in_y", input.kartPosition.y);
  set("kart_in_z", input.kartPosition.z);
  set("kart_right_x", input.kartRight.x);
  set("kart_right_y", input.kartRight.y);
  set("kart_right_z", input.kartRight.z);
  set("kart_forward_x", input.kartForward.x);
  set("kart_forward_y", input.kartForward.y);
  set("kart_forward_z", input.kartForward.z);
  set("kart_up_x", input.kartUp.x);
  set("kart_up_y", input.kartUp.y);
  set("kart_up_z", input.kartUp.z);
  set("kart_speed", input.kartSpeed);
  set("wide_view", input.wideView ? 1 : 0);
}

/**
 * Mirrors the native reset branch's prefix writes before the first update:
 * identity orientation, narrow FOV, zero filters, and reset_flag = 1.
 */
export function writeCameraResetPrefix(view, base = 0) {
  const set = (name, value) => {
    const type = FIELDS.find(([field]) => field === name)[1];
    WRITERS[type](view, base + OFFSETS[name], value);
  };
  set("vtable_mirror", 0);
  set("refcount_mirror", 0);
  set("reset_flag", 1);
  set("kart_ref_mirror", 0);
  set("pad_0x10", 0);
  set("orientation_w", 1);
  set("orientation_x", 0);
  set("orientation_y", 0);
  set("orientation_z", 0);
  set("filtered_speed", 0);
  set("camera_position_x", 0);
  set("camera_position_y", 0);
  set("camera_position_z", 0);
  set("fov_deg", 0);
  set("previous_ms", 0);
  set("extra_pitch", 0);
  set("kart_position_x", 0);
  set("kart_position_y", 0);
  set("kart_position_z", 0);
  set("mode", 0);
  set("abi_version", CAMERA_ABI_VERSION);
  set("host_flags", CAMERA_HOST_INITIALIZED);
  set("status", 0);
}
