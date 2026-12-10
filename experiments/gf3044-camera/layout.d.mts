/** Type declarations for experiments/gf3044-camera/layout.mjs (ABI v3). */
export const CAMERA_ABI_VERSION: number;
export const CAMERA_UPDATE_ADDRESS: number;
export const CAMERA_STATE_BASE: number;
export const CAMERA_STATE_SIZE: number;
export const CAMERA_OK: number;
export const OFFSETS: Readonly<Record<string, number>>;

export interface CameraLayoutVec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraLayoutInput {
  abiVersion?: number;
  timeNowMs?: number;
  dtScalar?: number;
  targetPosition: CameraLayoutVec3;
  targetBasis: number[];
  targetVelocity: CameraLayoutVec3;
  /** Native target+0x218.z height/distance scale; host default 1.0. */
  targetScale?: number;
  wideFovA?: boolean;
  wideFovB?: boolean;
  wideFovC?: boolean;
  reset?: boolean;
}

export interface CameraLayoutState {
  effect_enable: number;
  effect_dt: number;
  first_ms: number;
  previous_ms: number;
  elapsed_ms: number;
  initialized: number;
  filtered_speed: number;
  orientation: number[];
  position: CameraLayoutVec3;
  fov: number;
  lead_timer: number;
  target_scale_scalar: number;
  out_position: CameraLayoutVec3;
  out_rotation: number[];
  out_fov: number;
  status: number;
  out_elapsed_ms: number;
  out_initialized: number;
  out_update_address: number;
}

export declare function writeCameraInputs(
  view: DataView,
  input: CameraLayoutInput,
  base?: number,
): void;

export declare function writeCameraResetPrefix(
  view: DataView,
  base?: number,
): void;

export declare function readCameraState(
  view: DataView,
  base?: number,
): CameraLayoutState;
