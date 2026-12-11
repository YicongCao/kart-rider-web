import wasmUrl from "../../experiments/gf3044-native-attitude/gf3044-native-attitude.wasm?url&no-inline";
import { bindNativeAttitude } from "./gf3044-native-attitude";

let pending: Promise<ReturnType<typeof bindNativeAttitude>> | null = null;

export function loadNativeAttitude() {
  pending ??= (async () => {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`GF3044 native attitude fetch failed: ${response.status}`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return bindNativeAttitude(instance.exports);
  })().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
