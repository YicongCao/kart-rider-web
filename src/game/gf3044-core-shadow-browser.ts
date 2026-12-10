/**
 * Browser loader for the shadow-only shared three-kernel module.
 *
 * Kept separate from the shipped three adapters. The module is fetched only
 * when `?gf3044CoreShadow=1` is present; a failed fetch is retried on the next
 * eligible call in the same way as the other GF3044 lazy loaders.
 */
import coreWasmUrl from "../../experiments/gf3044-shared-state/gf3044-core-shared.wasm?url";
import {
  setSharedGf3044CoreShadow,
  type Gf3044CoreShadowModule,
} from "./gf3044-core-shadow";

let pending: Promise<void> | null = null;

function exportFn(
  exports: WebAssembly.Exports,
  name: string,
): (...args: number[]) => number {
  const fn = exports[name];
  if (typeof fn !== "function") {
    throw new Error(`GF3044 shadow export missing: ${name}`);
  }
  return fn as (...args: number[]) => number;
}

/** Idempotent install of the single-instance shared core. */
export function installSharedGf3044CoreShadow(): Promise<void> {
  if (!pending) {
    pending = (async () => {
      const response = await fetch(coreWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 shadow fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const exports = instance.exports;
      const memory = exports.memory as WebAssembly.Memory | undefined;
      if (!memory) throw new Error("GF3044 shadow module has no memory export");
      const stateSize = exportFn(exports, "gf3044CoreStateSize");
      const stateOffset = exportFn(exports, "gf3044CoreStateOffset");
      const storageBytes = exportFn(exports, "gf3044CoreStorageBytes");
      const copyBytesPerStep = exportFn(exports, "gf3044CoreCopyBytesPerStep");
      const traceOffset = exportFn(exports, "gf3044CoreTraceOffset");
      const resetAt = exportFn(exports, "gf3044CoreResetAt");
      const stepAt = exportFn(exports, "gf3044CoreStepAt");
      const stepAtWithGaugeVel = exports.gf3044CoreStepAtWithGaugeVel;
      const stepAtWithGaugeInputs = exports.gf3044CoreStepAtWithGaugeInputs;
      const stepAtWithGaugeInputsNoDrive =
        exports.gf3044CoreStepAtWithGaugeInputsNoDrive;
      const module: Gf3044CoreShadowModule = {
        memory: new DataView(memory.buffer),
        stateSize: () => stateSize(),
        stateOffset: () => stateOffset(),
        storageBytes: () => storageBytes(),
        copyBytesPerStep: () => copyBytesPerStep(),
        traceOffset: () => traceOffset(),
        resetAt: (ptr) => resetAt(ptr),
        stepAt: (ptr) => stepAt(ptr),
        stepAtWithGaugeVel:
          typeof stepAtWithGaugeVel === "function"
            ? (ptr, vForward, vLateral) => {
                const fn = stepAtWithGaugeVel as (
                  a: number,
                  b: number,
                  c: number,
                ) => number;
                return fn(ptr, vForward, vLateral);
              }
            : null,
        stepAtWithGaugeInputs:
          typeof stepAtWithGaugeInputs === "function"
            ? (ptr, vForward, vLateral, driftEvent) => {
                const fn = stepAtWithGaugeInputs as (
                  a: number,
                  b: number,
                  c: number,
                  d: number,
                ) => number;
                return fn(ptr, vForward, vLateral, driftEvent);
              }
            : null,
        stepAtWithGaugeInputsNoDrive:
          typeof stepAtWithGaugeInputsNoDrive === "function"
            ? (ptr, vForward, vLateral, driftEvent) => {
                const fn = stepAtWithGaugeInputsNoDrive as (
                  a: number,
                  b: number,
                  c: number,
                  d: number,
                ) => number;
                return fn(ptr, vForward, vLateral, driftEvent);
              }
            : null,
      };
      setSharedGf3044CoreShadow(module);
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
