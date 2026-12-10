/*
 * Byte layout for wasm-src/gf3044_camera_abi.h (ABI v3).
 *
 * 0x00..0xbb mirrors GF3044 ChaseCameraman's native this block. Host inputs
 * start at 0xbc. Arrays are little-endian f32 unless noted.
 */
export const CAMERA_ABI_VERSION = 3;
export const CAMERA_UPDATE_ADDRESS = 0xa6cc20;
export const CAMERA_STATE_BASE = 0x1000;
export const CAMERA_STATE_SIZE = 0x160;
export const CAMERA_OK = 0;

export const OFFSETS = Object.freeze({
  vtable_mirror: 0x00,
  refcount_mirror: 0x04,
  effect_enable: 0x08,
  effect_channels: 0x0c,
  effect_dt: 0x10,
  first_ms: 0x78,
  previous_ms: 0x7c,
  elapsed_ms: 0x80,
  target_array_mirror: 0x84,
  target_count_mirror: 0x88,
  target_index_mirror: 0x8c,
  initialized: 0x90,
  filtered_speed: 0x94,
  orientation: 0x98,
  position: 0xa8,
  fov: 0xb4,
  lead_timer: 0xb8,
  abi_version: 0xbc,
  time_now_ms: 0xc0,
  dt_scalar: 0xc4,
  target_position: 0xc8,
  target_basis: 0xd4,
  target_velocity: 0xf8,
  target_scale_scalar: 0x104,
  wide_fov_a: 0x108,
  wide_fov_b: 0x10c,
  wide_fov_c: 0x110,
  reset_requested: 0x114,
  out_position: 0x118,
  out_rotation: 0x124,
  out_fov: 0x148,
  status: 0x14c,
  out_elapsed_ms: 0x150,
  out_initialized: 0x154,
  out_update_address: 0x158,
});

function writeVec3(view, offset, value) {
  view.setFloat32(offset, Math.fround(value.x), true);
  view.setFloat32(offset + 4, Math.fround(value.y), true);
  view.setFloat32(offset + 8, Math.fround(value.z), true);
}

function writeMat3(view, offset, value) {
  for (let index = 0; index < 9; index++) {
    view.setFloat32(offset + index * 4, Math.fround(value[index]), true);
  }
}

function readVec3(view, offset) {
  return {
    x: view.getFloat32(offset, true),
    y: view.getFloat32(offset + 4, true),
    z: view.getFloat32(offset + 8, true),
  };
}

function readMat3(view, offset) {
  const value = new Array(9);
  for (let index = 0; index < 9; index++) {
    value[index] = view.getFloat32(offset + index * 4, true);
  }
  return value;
}

/**
 * Host-owned inputs. The native prefix state (orientation, filters, position,
 * timestamps) is persisted in WASM memory between calls.
 */
export function writeCameraInputs(view, input, base = CAMERA_STATE_BASE) {
  view.setUint32(base + OFFSETS.abi_version, CAMERA_ABI_VERSION, true);
  view.setUint32(
    base + OFFSETS.time_now_ms,
    Math.max(0, Math.round(input.timeNowMs ?? 0)),
    true,
  );
  view.setFloat32(
    base + OFFSETS.dt_scalar,
    Math.fround(input.dtScalar ?? 0),
    true,
  );
  writeVec3(view, base + OFFSETS.target_position, input.targetPosition);
  writeMat3(view, base + OFFSETS.target_basis, input.targetBasis);
  writeVec3(view, base + OFFSETS.target_velocity, input.targetVelocity);
  view.setFloat32(
    base + OFFSETS.target_scale_scalar,
    Math.fround(input.targetScale ?? 1),
    true,
  );
  view.setUint32(base + OFFSETS.wide_fov_a, input.wideFovA ? 1 : 0, true);
  view.setUint32(base + OFFSETS.wide_fov_b, input.wideFovB ? 1 : 0, true);
  view.setUint32(base + OFFSETS.wide_fov_c, input.wideFovC ? 1 : 0, true);
  view.setUint32(
    base + OFFSETS.reset_requested,
    input.reset ? 1 : 0,
    true,
  );
}

/**
 * Mirrors the native reset slot 8: only this+0x90 = 0. Timestamps and filter
 * state persist exactly as they do in the native object.
 */
export function writeCameraResetPrefix(view, base = CAMERA_STATE_BASE) {
  view.setUint32(base + OFFSETS.initialized, 0, true);
}

export function readCameraState(view, base = CAMERA_STATE_BASE) {
  return {
    effect_enable: view.getUint32(base + OFFSETS.effect_enable, true),
    effect_dt: view.getFloat32(base + OFFSETS.effect_dt, true),
    first_ms: view.getUint32(base + OFFSETS.first_ms, true),
    previous_ms: view.getUint32(base + OFFSETS.previous_ms, true),
    elapsed_ms: view.getUint32(base + OFFSETS.elapsed_ms, true),
    initialized: view.getUint32(base + OFFSETS.initialized, true),
    filtered_speed: view.getFloat32(base + OFFSETS.filtered_speed, true),
    orientation: [
      view.getFloat32(base + OFFSETS.orientation, true),
      view.getFloat32(base + OFFSETS.orientation + 4, true),
      view.getFloat32(base + OFFSETS.orientation + 8, true),
      view.getFloat32(base + OFFSETS.orientation + 12, true),
    ],
    position: readVec3(view, base + OFFSETS.position),
    fov: view.getFloat32(base + OFFSETS.fov, true),
    lead_timer: view.getFloat32(base + OFFSETS.lead_timer, true),
    target_scale_scalar: view.getFloat32(
      base + OFFSETS.target_scale_scalar,
      true,
    ),
    out_position: readVec3(view, base + OFFSETS.out_position),
    out_rotation: readMat3(view, base + OFFSETS.out_rotation),
    out_fov: view.getFloat32(base + OFFSETS.out_fov, true),
    status: view.getInt32(base + OFFSETS.status, true),
    out_elapsed_ms: view.getUint32(base + OFFSETS.out_elapsed_ms, true),
    out_initialized: view.getUint32(base + OFFSETS.out_initialized, true),
    out_update_address: view.getUint32(
      base + OFFSETS.out_update_address,
      true,
    ),
  };
}
