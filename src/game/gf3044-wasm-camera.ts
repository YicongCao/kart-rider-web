/**
 * GF3044 ChaseCameraman WASM adapter.
 *
 * The module is supplied by the browser loader or by a Node test through the
 * shared registry. This file has no Vite `?url` import, so the camera class
 * and tests can run without a bundler.
 *
 * Native frame convention at the camera boundary: X right, Y back, Z up.
 * The target matrix columns are [right, back, up], matching 0xA6CC20's
 * lead-point and offset math. The Three mapping lives in chase-camera.ts.
 */
import {
  CAMERA_ABI_VERSION,
  CAMERA_OK,
  CAMERA_STATE_BASE,
  CAMERA_STATE_SIZE,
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
  /** Original-frame target/kart centre. */
  targetPosition: Gf3044CameraVec3;
  /** Row-major target basis columns [right, back, up]. */
  targetBasis: number[];
  /** Original-frame velocity; its length is the native filtered speed. */
  targetVelocity: Gf3044CameraVec3;
  /**
   * Native target+0x218.z height/distance scale. The host currently supplies
   * the neutral P3563-proxy value 1.0; GF3044 same-frame data is still missing.
   */
  targetScale: number;
  /** Native this+0x10 effect-channel dt; zero in the normal chase path. */
  dtScalar?: number;
  /** Native wide-FOV predicates 0x67DFE0, 0x67E070, 0xA29F90. */
  wideFovA?: boolean;
  wideFovB?: boolean;
  wideFovC?: boolean;
  /** Absolute simulation time in milliseconds. */
  timeNowMs: number;
  /** Clear the native first-frame flag (this+0x90) before this step. */
  reset?: boolean;
}

export interface Gf3044CameraStepResult {
  position: Gf3044CameraVec3;
  /** Row-major camera rotation matrix columns [right, back, up]. */
  rotation: number[];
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

  /** Mirror the native reset slot: only this+0x90 = 0. */
  reset(): void {
    this.primed = false;
  }

  step(input: Gf3044CameraStepInput): Gf3044CameraStepResult | null {
    if (
      !finiteVec(input.targetPosition) ||
      !finiteVec(input.targetVelocity) ||
      !finite(input.targetScale) ||
      !finite(input.dtScalar ?? 0) ||
      !finite(input.timeNowMs) ||
      input.targetBasis.length !== 9 ||
      input.targetBasis.some((value) => !finite(value))
    ) {
      return null;
    }
    const view = this.module.memory;
    if (!this.primed || input.reset) {
      writeCameraResetPrefix(view, CAMERA_STATE_BASE);
      this.primed = true;
    }
    writeCameraInputs(
      view,
      {
        timeNowMs: input.timeNowMs,
        dtScalar: input.dtScalar ?? 0,
        targetPosition: input.targetPosition,
        targetBasis: input.targetBasis,
        targetVelocity: input.targetVelocity,
        targetScale: input.targetScale,
        wideFovA: input.wideFovA ?? false,
        wideFovB: input.wideFovB ?? false,
        wideFovC: input.wideFovC ?? false,
        reset: false,
      },
      CAMERA_STATE_BASE,
    );
    const status = this.module.run(CAMERA_STATE_BASE);
    const out = readCameraState(view, CAMERA_STATE_BASE);
    if (status !== CAMERA_OK || out.status !== CAMERA_OK) return null;
    if (
      !finiteVec(out.out_position) ||
      out.out_rotation.length !== 9 ||
      out.out_rotation.some((value) => !finite(value)) ||
      !finite(out.out_fov)
    ) {
      return null;
    }
    return {
      position: out.out_position,
      rotation: out.out_rotation,
      fovDeg: out.out_fov,
      elapsedMs: out.out_elapsed_ms,
    };
  }
}
