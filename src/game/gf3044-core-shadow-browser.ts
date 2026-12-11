/**
 * Browser loader for the shared shadow core.
 *
 * Kept separate from the shipped three adapters. The module is fetched only
 * when either shared-core shadow switch is present; a failed fetch is retried on the next
 * eligible call in the same way as the other GF3044 lazy loaders.
 */
import coreWasmUrl from "../../experiments/gf3044-shared-state/gf3044-core-shared.wasm?url";
import { bindGf3044CoreShadow, setSharedGf3044CoreShadow } from "./gf3044-core-shadow";

let pending: Promise<void> | null = null;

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
      setSharedGf3044CoreShadow(bindGf3044CoreShadow(instance.exports));
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
