import wasmUrl from "../../experiments/gf3044-support/gf3044-native-support.wasm?url&no-inline";
import { bindNativeSupport } from "./gf3044-native-support";

let pending: Promise<ReturnType<typeof bindNativeSupport>> | null = null;

export function loadNativeSupport() {
  pending ??= (async () => {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`GF3044 support fetch failed: ${response.status}`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    return bindNativeSupport(instance.exports);
  })().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
