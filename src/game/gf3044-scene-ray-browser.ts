import wasmUrl from "../../experiments/gf3044-scene-ray/gf3044-scene-ray.wasm?url&no-inline";
import { bindGf3044SceneRay } from "./gf3044-scene-ray";

let pending: Promise<ReturnType<typeof bindGf3044SceneRay>> | null = null;

export function loadGf3044SceneRay() {
  pending ??= (async () => {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`GF3044 scene ray fetch failed: ${response.status}`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return bindGf3044SceneRay(instance.exports);
  })().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
