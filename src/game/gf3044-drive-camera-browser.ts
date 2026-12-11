import wasmUrl from "../../experiments/gf3044-drive-camera/gf3044-drive-camera.wasm?url&no-inline";
import { bindDriveCamera } from "./gf3044-drive-camera";

export async function loadDriveCamera() {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`GF3044 Drive camera fetch failed: ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return bindDriveCamera(instance.exports);
}
