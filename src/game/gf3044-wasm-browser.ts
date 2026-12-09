/**
 * Browser-side loader for the GF3044 WASM kernel.
 *
 * Fetches the Vite-processed module URL and installs it into the shared
 * registry of gf3044-wasm-kernel.ts. Kept in its own module so Node tests
 * and non-browser callers never touch the `?url` asset import.
 */
import gf3044WasmUrl from "../../experiments/gf3044-core/gf3044-core.wasm?url";
import {
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "./gf3044-wasm-kernel";

let pending: Promise<void> | null = null;

/** Idempotent install of the shared kernel module. */
export function installSharedGf3044Kernel(): Promise<void> {
  pending ??= (async () => {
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
  return pending;
}
