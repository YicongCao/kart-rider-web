/**
 * Browser-side loader for the GF3044 WASM kernel.
 *
 * Fetches the Vite-processed module URL and installs it into the shared
 * registry of gf3044-wasm-kernel.ts. Kept in its own module so Node tests
 * and non-browser callers never touch the `?url` asset import.
 */
import gf3044WasmUrl from "../../experiments/gf3044-core/gf3044-core.wasm?url";
import gf3044DrivetrainWasmUrl from "../../experiments/gf3044-drivetrain/gf3044-drivetrain.wasm?url";
import gf3044MechanicsWasmUrl from "../../experiments/gf3044-track-mechanics/gf3044-track-mechanics.wasm?url";
import {
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "./gf3044-wasm-kernel";
import {
  setSharedGf3044Drivetrain,
  type Gf3044DrivetrainModule,
} from "./gf3044-wasm-drivetrain";
import { bindGf3044TrackMechanics, setSharedGf3044TrackMechanics } from "./gf3044-wasm-track-mechanics";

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
