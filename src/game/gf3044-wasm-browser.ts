/**
 * Browser-side loader for the GF3044 WASM kernel.
 *
 * Fetches the Vite-processed module URL and installs it into the shared
 * registry of gf3044-wasm-kernel.ts. Kept in its own module so Node tests
 * and non-browser callers never touch the `?url` asset import.
 */
import gf3044WasmUrl from "../../experiments/gf3044-core/gf3044-core.wasm?url";
import gf3044DrivetrainWasmUrl from "../../experiments/gf3044-drivetrain/gf3044-drivetrain.wasm?url";
import gf3044CameraWasmUrl from "../../experiments/gf3044-camera/gf3044-camera.wasm?url";
import gf3044MechanicsWasmUrl from "../../experiments/gf3044-track-mechanics/gf3044-track-mechanics.wasm?url&no-inline";
import gf3044CollisionWasmUrl from "../../experiments/gf3044-collision/gf3044-collision.wasm?url&no-inline";
import {
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "./gf3044-wasm-kernel";
import {
  setSharedGf3044Drivetrain,
  type Gf3044DrivetrainModule,
} from "./gf3044-wasm-drivetrain";
import {
  setSharedGf3044Camera,
  type Gf3044WasmCameraModule,
} from "./gf3044-wasm-camera";
import { bindGf3044TrackMechanics, setSharedGf3044TrackMechanics } from "./gf3044-wasm-track-mechanics";
import { GF3044_COLLISION_STATE_SIZE, setSharedGf3044Collision } from "./gf3044-wasm-collision";

let pending: Promise<void> | null = null;

/**
 * Idempotent install of the shared kernel module. A failed attempt clears
 * the cached promise so the next call can retry.
 */
export function installSharedGf3044Kernel(): Promise<void> {
  if (!pending) {
    pending = (async () => {
      const response = await fetch(gf3044WasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 kernel fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const module: Gf3044WasmModule = {
        memory: new DataView(
          (instance.exports.memory as WebAssembly.Memory).buffer,
        ),
        run: instance.exports.gf3044A39040Surface0 as (ptr: number) => number,
      };
      setSharedGf3044Kernel(module);
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

let pendingDrivetrain: Promise<void> | null = null;

/**
 * Idempotent install of the shared A387C0 drivetrain module. A failed
 * attempt clears the cached promise so the next call can retry (same
 * retry contract as the lateral kernel).
 */
export function installSharedGf3044Drivetrain(): Promise<void> {
  if (!pendingDrivetrain) {
    pendingDrivetrain = (async () => {
      const response = await fetch(gf3044DrivetrainWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 drivetrain fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const module: Gf3044DrivetrainModule = {
        memory: new DataView(
          (instance.exports.memory as WebAssembly.Memory).buffer,
        ),
        run: instance.exports.gf3044A387C0Drivetrain as (ptr: number) => number,
      };
      setSharedGf3044Drivetrain(module);
    })();
    pendingDrivetrain.catch(() => {
      pendingDrivetrain = null;
    });
  }
  return pendingDrivetrain;
}

let pendingCamera: Promise<void> | null = null;

/**
 * Idempotent install of the GF3044 ChaseCameraman WASM module. A failed
 * fetch clears the cached promise so the next race can retry; ChaseCamera
 * falls back to the TS path until the module is installed.
 */
export function installSharedGf3044Camera(): Promise<void> {
  if (!pendingCamera) {
    pendingCamera = (async () => {
      const response = await fetch(gf3044CameraWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 camera fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const module: Gf3044WasmCameraModule = {
        memory: new DataView(
          (instance.exports.memory as WebAssembly.Memory).buffer,
        ),
        run: instance.exports.gf3044CameraStep as (ptr: number) => number,
        abiVersion: instance.exports.gf3044CameraAbiVersion as () => number,
        stateSize: instance.exports.gf3044CameraStateSize as () => number,
      };
      setSharedGf3044Camera(module);
    })();
    pendingCamera.catch(() => {
      pendingCamera = null;
    });
  }
  return pendingCamera;
}

let pendingMechanics: Promise<void> | null = null;

export function installSharedGf3044TrackMechanics(): Promise<void> {
  if (!pendingMechanics) {
    pendingMechanics = (async () => {
      const response = await fetch(gf3044MechanicsWasmUrl);
      if (!response.ok) {
        throw new Error(`gf3044 track mechanics fetch failed: ${response.status} ${response.statusText}`);
      }
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
      setSharedGf3044TrackMechanics(bindGf3044TrackMechanics(instance.exports));
    })();
    pendingMechanics.catch(() => {
      pendingMechanics = null;
    });
  }
  return pendingMechanics;
}

let pendingCollision: Promise<void> | null = null;

export function installSharedGf3044Collision(): Promise<void> {
  if (!pendingCollision) {
    pendingCollision = (async () => {
      const response = await fetch(gf3044CollisionWasmUrl);
      if (!response.ok) throw new Error(`gf3044 collision fetch failed: ${response.status}`);
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
      const { memory, gf3044A3C250Collision, gf3044CollisionStateSize } = instance.exports;
      if (!(memory instanceof WebAssembly.Memory) ||
          typeof gf3044A3C250Collision !== "function" ||
          typeof gf3044CollisionStateSize !== "function" ||
          gf3044CollisionStateSize() !== GF3044_COLLISION_STATE_SIZE ||
          memory.buffer.byteLength < GF3044_COLLISION_STATE_SIZE) {
        throw new Error("gf3044 collision ABI mismatch");
      }
      setSharedGf3044Collision({
        memory: new DataView(memory.buffer),
        run: gf3044A3C250Collision as (ptr: number) => number,
      });
    })().catch(error => {
      pendingCollision = null;
      throw error;
    });
  }
  return pendingCollision;
}
