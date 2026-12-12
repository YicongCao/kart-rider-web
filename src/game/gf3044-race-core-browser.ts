/**
 * Lazy browser loader for the single-owner race core.
 *
 * The module is fetched only when `?gf3044WasmRaceCore=1` is present. A
 * failed fetch leaves the TypeScript kernel in charge and retries on the
 * next race launch.
 */
import raceCoreWasmUrl from "../../experiments/gf3044-race-core/gf3044-race-core.wasm?url";
import {
  bindGf3044RaceCore,
  getSharedGf3044RaceCore,
  setSharedGf3044RaceCore,
} from "./gf3044-race-core";

let pending: Promise<void> | null = null;

export function installSharedGf3044RaceCore(): Promise<void> {
  if (getSharedGf3044RaceCore()) return Promise.resolve();
  if (!pending) {
    pending = (async () => {
      const response = await fetch(raceCoreWasmUrl);
      if (!response.ok) {
        throw new Error(
          `gf3044 race core fetch failed: ${response.status} ${response.statusText}`,
        );
      }
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes);
      setSharedGf3044RaceCore(bindGf3044RaceCore(instance.exports));
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
