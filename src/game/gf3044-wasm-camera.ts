/**
 * GF3044 ChaseCameraman mode-0 WASM adapter.
 *
 * The module is supplied by the browser loader or by a Node test through the
 * shared registry. This file has no Vite `?url` import, so the camera class
 * and tests can run without a bundler.
 *
 * All vectors in this adapter's input/output are in the original engine frame
 * (X right, Y back, Z up). ChaseCamera maps Three's Y-up frame at the boundary.
 */
import {
  CAMERA_ABI_VERSION,
  CAMERA_OK,
  CAMERA_STATE_BASE,
  CAMERA_STATE_SIZE,
  OFFSETS,
  readCameraState,
  writeCameraInputs,
  writeCameraResetPrefix,
} from "../../experiments/gf3044-camera/layout.mjs";

export interface Gf3044CameraVec3 {
  x: number;
  y: number;
  z: number;
}

export interface Gf3044WasmCameraModule {
  memory: DataView;
  run: (ptr: number) => number;
  abiVersion?: () => number;
  stateSize?: () => number;
}

export interface Gf3044CameraStepInput {
  /** Original-frame kart centre. */
  kartPosition: Gf3044CameraVec3;
  /** Original-frame kart basis; forward is the travelling direction. */
  kartRight: Gf3044CameraVec3;
  kartForward: Gf3044CameraVec3;
  kartUp: Gf3044CameraVec3;
  /** World-space velocity magnitude in m/s. */
  kartSpeed: number;
  /** Booster-like runtime flag read through kart vftable slot 26. */
  wideView: boolean;
  /** Absolute simulation time in milliseconds. */
  timeNowMs: number;
  /** Paste the kart sample and clear the filters (native reset branch). */
  reset?: boolean;
}

export interface Gf3044CameraStepResult {
  position: Gf3044CameraVec3;
  right: Gf3044CameraVec3;
  up: Gf3044CameraVec3;
  forward: Gf3044CameraVec3;
  fovDeg: number;
  elapsedMs: number;
}

let sharedModule: Gf3044WasmCameraModule | null = null;

export function setSharedGf3044Camera(
  module: Gf3044WasmCameraModule | null,
): void {
  sharedModule = module;
}

export function getSharedGf3044Camera(): Gf3044WasmCameraModule | null {
  return sharedModule;
}

function finite(value: number): boolean {
  return Number.isFinite(value);
}

function finiteVec(v: Gf3044CameraVec3): boolean {
  return finite(v.x) && finite(v.y) && finite(v.z);
}

export class Gf3044CameraKernel {
  private primed = false;

  constructor(readonly module: Gf3044WasmCameraModule) {
    if (module.stateSize && module.stateSize() !== CAMERA_STATE_SIZE) {
      throw new Error(
        `GF3044 camera ABI size ${module.stateSize()} != ${CAMERA_STATE_SIZE}`,
      );
    }
    if (module.abiVersion && module.abiVersion() !== CAMERA_ABI_VERSION) {
      throw new Error(
        `GF3044 camera ABI version ${module.abiVersion()} != ${CAMERA_ABI_VERSION}`,
      );
    }
  }

  /** Clear the native-side filter/orientation state on the next step. */
  reset(): void {
    this.primed = false;
  }

  step(input: Gf3044CameraStepInput): Gf3044CameraStepResult | null {
    if (
      !finiteVec(input.kartPosition) ||
      !finiteVec(input.kartRight) ||
      !finiteVec(input.kartForward) ||
      !finiteVec(input.kartUp) ||
      !finite(input.kartSpeed)
    ) {
      return null;
    }
    const view = this.module.memory;
    if (!this.primed || input.reset) {
      writeCameraResetPrefix(view, CAMERA_STATE_BASE);
      this.primed = true;
    }
    writeCameraInputs(view, input, CAMERA_STATE_BASE);
    const status = this.module.run(CAMERA_STATE_BASE);
    const out = readCameraState(view, CAMERA_STATE_BASE);
    if (status !== CAMERA_OK || out.status !== CAMERA_OK) return null;

    const result: Gf3044CameraStepResult = {
      position: {
        x: out[OFFSET_NAMES.positionX],
        y: out[OFFSET_NAMES.positionY],
        z: out[OFFSET_NAMES.positionZ],
      },
      right: {
        x: out[OFFSET_NAMES.rightX],
        y: out[OFFSET_NAMES.rightY],
        z: out[OFFSET_NAMES.rightZ],
      },
      up: {
        x: out[OFFSET_NAMES.upX],
        y: out[OFFSET_NAMES.upY],
        z: out[OFFSET_NAMES.upZ],
      },
      forward: {
        x: out[OFFSET_NAMES.forwardX],
        y: out[OFFSET_NAMES.forwardY],
        z: out[OFFSET_NAMES.forwardZ],
      },
      fovDeg: out[OFFSET_NAMES.fov],
      elapsedMs: out[OFFSET_NAMES.elapsed],
    };
    if (
      !finiteVec(result.position) ||
      !finiteVec(result.right) ||
      !finiteVec(result.up) ||
      !finiteVec(result.forward) ||
      !finite(result.fovDeg)
    ) {
      return null;
    }
    return result;
  }
}

const OFFSET_NAMES = {
  positionX: "out_position_x",
  positionY: "out_position_y",
  positionZ: "out_position_z",
  rightX: "out_right_x",
  rightY: "out_right_y",
  rightZ: "out_right_z",
  upX: "out_up_x",
  upY: "out_up_y",
  upZ: "out_up_z",
  forwardX: "out_forward_x",
  forwardY: "out_forward_y",
  forwardZ: "out_forward_z",
  fov: "out_fov_deg",
  elapsed: "out_elapsed_ms",
} as const;

/* Keep the offset table imported so a mismatch fails at module load. */
void OFFSETS;
