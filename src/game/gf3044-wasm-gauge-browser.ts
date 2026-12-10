/**
 * Browser-side loader for the GF3044 0xA35D60 drift-gauge module.
 *
 * Kept separate from gf3044-wasm-browser.ts so the existing lateral and
 * drivetrain loader contracts are untouched. Same `?url` + lazy-install
 * pattern, with a failed fetch retried on the next call.
 */
import gf3044GaugeWasmUrl from "../../experiments/gf3044-gauge/gf3044-gauge.wasm?url";
import {
  setSharedGf3044Gauge,
  type Gf3044GaugeModule,
} from "./gf3044-wasm-gauge";

let pending: Promise<void> | null = null;

/** Idempotent install of the shared 0xA35D60 gauge module. */
export function installSharedGf3044Gauge(): Promise<void> {
  if (!pending) {
    pending = (async () => {
      const response = await fetch(gf3044GaugeWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 gauge fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      const module: Gf3044GaugeModule = {
        memory: new DataView(
          (instance.exports.memory as WebAssembly.Memory).buffer,
        ),
        run: instance.exports.gf3044A35D60Gauge as (ptr: number) => number,
      };
      setSharedGf3044Gauge(module);
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
