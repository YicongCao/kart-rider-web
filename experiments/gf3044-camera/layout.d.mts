/** Type declarations for experiments/gf3044-camera/layout.mjs. */
export const FIELDS: Array<[string, "u32" | "i32" | "f32"]>;
export const OFFSETS: Record<string, number>;
export const CAMERA_STATE_SIZE: number;
export const CAMERA_STATE_BASE: number;
export const CAMERA_ABI_VERSION: number;
export const CAMERA_OK: number;
export const CAMERA_HOST_INITIALIZED: number;

export interface CameraLayoutVec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraLayoutInput {
  abiVersion?: number;
  timeNowMs?: number;
  kartPosition: CameraLayoutVec3;
  kartRight: CameraLayoutVec3;
  kartForward: CameraLayoutVec3;
  kartUp: CameraLayoutVec3;
  kartSpeed: number;
  wideView?: boolean;
}

export declare function writeCameraState(
  view: DataView,
  state: Record<string, number>,
  base?: number,
): void;
export declare function readCameraState(
  view: DataView,
  base?: number,
): Record<string, number>;
export declare function writeCameraInputs(
  view: DataView,
  input: CameraLayoutInput,
  base?: number,
): void;
export declare function writeCameraResetPrefix(
  view: DataView,
  base?: number,
): void;
