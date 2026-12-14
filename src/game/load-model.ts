import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export async function loadModel(loader: GLTFLoader, url: string) {
  if (!url.endsWith(".glb.gz")) return loader.loadAsync(url);

  loader.manager.itemStart(url);
  try {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`${url} (HTTP ${response.status})`);
    const compressed = await response.blob();
    const header = new Uint8Array(await compressed.slice(0, 2).arrayBuffer());
    const bytes = header[0] === 0x1f && header[1] === 0x8b
      ? await new Response(compressed.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
      : await compressed.arrayBuffer();
    return await loader.parseAsync(bytes, url.slice(0, url.lastIndexOf("/") + 1));
  } catch (error) {
    loader.manager.itemError(url);
    throw error;
  } finally {
    loader.manager.itemEnd(url);
  }
}
