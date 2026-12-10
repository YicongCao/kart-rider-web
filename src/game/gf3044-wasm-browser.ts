/**
 * Browser-side loader for the GF3044 WASM kernel.
 *
 * Fetches the Vite-processed module URL and installs it into the shared
 * registry of gf3044-wasm-kernel.ts. Kept in its own module so Node tests
 * and non-browser callers never touch the `?url` asset import.
 */
import gf3044WasmUrl from "../../experiments/gf3044-core/gf3044-core.wasm?url";
import gf3044DrivetrainWasmUrl from "../../experiments/gf3044-drivetrain/gf3044-drivetrain.wasm?url";
import gf3044CollisionWasmUrl from "../../experiments/gf3044-collision/gf3044-collision.wasm?url";
import gf3044MechanicsWasmUrl from "../../experiments/gf3044-track-mechanics/gf3044-track-mechanics.wasm?url";
import {
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "./gf3044-wasm-kernel";
import {
  setSharedGf3044Drivetrain,
  type Gf3044DrivetrainModule,
} from "./gf3044-wasm-drivetrain";
import {
  setSharedGf3044Collision,
  type Gf3044CollisionModule,
} from "./gf3044-wasm-collision";
import {
  setSharedGf3044TrackMechanics,
  type Gf3044TrackMechanicsModule,
} from "./gf3044-wasm-track-mechanics";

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

let pendingCollision: Promise<void> | null = null;

/**
 * Idempotent install of the shared 0xA3C250 collision-response module.
 * A failed attempt clears the cached promise so the next call can retry.
 */
export function installSharedGf3044Collision(): Promise<void> {
  if (!pendingCollision) {
    pendingCollision = (async () => {
      const response = await fetch(gf3044CollisionWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 collision fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const module: Gf3044CollisionModule = {
        memory: new DataView(
          (instance.exports.memory as WebAssembly.Memory).buffer,
        ),
        run: instance.exports.gf3044A3C250Collision as (ptr: number) => number,
      };
      setSharedGf3044Collision(module);
    })();
    pendingCollision.catch(() => {
      pendingCollision = null;
    });
  }
  return pendingCollision;
}

let pendingMechanics: Promise<void> | null = null;

/**
 * Idempotent install of the shared booster/rail speed-multiplier module.
 * A failed attempt clears the cached promise so the next call can retry.
 */
export function installSharedGf3044TrackMechanics(): Promise<void> {
  if (!pendingMechanics) {
    pendingMechanics = (async () => {
      const response = await fetch(gf3044MechanicsWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 track mechanics fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const module: Gf3044TrackMechanicsModule = {
        memory: new DataView(
          (instance.exports.memory as WebAssembly.Memory).buffer,
        ),
        run: instance.exports.gf3044TrackMechanicsStep as (ptr: number) => number,
      };
      setSharedGf3044TrackMechanics(module);
    })();
    pendingMechanics.catch(() => {
      pendingMechanics = null;
    });
  }
  return pendingMechanics;
}
