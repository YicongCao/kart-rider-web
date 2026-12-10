/**
 * Browser loader for the GF3044 frame-clock WASM kernel.
 *
 * Kept separate from gf3044-frame-clock.ts so Node tests and non-browser
 * callers never touch the Vite `?url` asset import.
 */
import gf3044FrameClockWasmUrl from "../../experiments/gf3044-frame-clock/gf3044-frame-clock.wasm?url";
import {
  setSharedGf3044FrameClock,
  type Gf3044FrameClockWasmModule,
} from "./gf3044-frame-clock";

let pending: Promise<void> | null = null;

/**
 * Idempotent install of the shared frame-clock module. A failed attempt
 * clears the cached promise so the next call can retry.
 */
export function installSharedGf3044FrameClock(): Promise<void> {
  if (!pending) {
    pending = (async () => {
      const response = await fetch(gf3044FrameClockWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 frame clock fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const exports = instance.exports;
      const memory = new DataView(
        (exports.memory as WebAssembly.Memory).buffer,
      );
      const module: Gf3044FrameClockWasmModule = {
        memory,
        stateSize: (exports.gf3044FrameClockStateSize as () => number)(),
        reset: exports.gf3044FrameClockReset as (ptr: number) => void,
        push: exports.gf3044FrameClockPush as (
          ptr: number,
          elapsedMs: number,
        ) => number,
        take: exports.gf3044FrameClockTake as (
          ptr: number,
          maxStepMs: number,
        ) => number,
        pending: exports.gf3044FrameClockPending as (ptr: number) => number,
      };
      setSharedGf3044FrameClock(module);
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
