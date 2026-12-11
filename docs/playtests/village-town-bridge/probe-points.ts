import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshBasicMaterial, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const track = process.argv[2] ?? "village_I02";
const points: [number, number, number][] = JSON.parse(process.argv[3] ?? "[]");
const sceneText = readFileSync(resolve(`public/assets/tracks/${track}/track.gltf`), "utf8");
const binary = readFileSync(resolve(`public/assets/tracks/${track}/track.bin`));
const loader = new GLTFLoader().register(parser => ({
  name: "local",
  loadBufferView: async (index: number) => {
    const view = parser.json.bufferViews[index];
    const start = view.byteOffset ?? 0;
    return Uint8Array.from(binary.subarray(start, start + view.byteLength)).buffer;
  },
  loadMaterial: async (index: number) => new MeshBasicMaterial({ name: parser.json.materials[index].name }),
}));
const gltf = await loader.parseAsync(sceneText, "");
gltf.scene.updateMatrixWorld(true);
const results = points.map(([x, y, z]) => ({ x, y, z, hits: [] as any[] }));
gltf.scene.traverse(node => {
  if (!(node instanceof Mesh)) return;
  const meshId = gltf.parser.associations.get(node)?.meshes;
  const name = gltf.parser.json.nodes[gltf.parser.associations.get(node)?.nodes ?? -1]?.name;
  const range = gltf.parser.json.meshes[meshId!]?.extras?.roadRanges;
  const pos = node.geometry.getAttribute("position"), idx = node.geometry.index;
  const count = idx?.count ?? pos.count;
  const v = (i: number) => new Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(node.matrixWorld);
  for (let i = 0; i < count; i += 3) {
    const a = v(i), b = v(i + 1), c = v(i + 2);
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    if (n.length() < 1e-8) continue;
    n.normalize();
    const den = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
    if (Math.abs(den) < 1e-12) continue;
    for (const r of results) {
      const w1 = ((b.z - c.z) * (r.x - c.x) + (c.x - b.x) * (r.z - c.z)) / den;
      const w2 = ((c.z - a.z) * (r.x - c.x) + (a.x - c.x) * (r.z - c.z)) / den;
      if (w1 >= -1e-6 && w2 >= -1e-6 && w1 + w2 <= 1 + 1e-6) {
        const hy = a.y + w1 * (b.y - a.y) + w2 * (c.y - a.y);
        if (Math.abs(hy - r.y) < 40) r.hits.push({ meshId, name, range, tri: i, hy: +hy.toFixed(3), n: n.toArray().map(v => +v.toFixed(2)) });
      }
    }
  }
});
for (const r of results) {
  r.hits.sort((a, b) => Math.abs(a.hy - r.y) - Math.abs(b.hy - r.y));
  console.log(JSON.stringify(r));
}
