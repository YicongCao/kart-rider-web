#!/usr/bin/env node
/*
 * Read-only listing of near-horizontal faces in one published glTF mesh.
 * Usage: node experiments/gf3044-town-qa/mesh-faces.mjs village_I02 6
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Mesh, MeshBasicMaterial, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const [track = "village_I02", meshText = "6"] = process.argv.slice(2);
const meshId = Number(meshText);
const folder = join("public/assets/tracks", track);
const scene = readFileSync(join(folder, "track.gltf"), "utf8");
const binary = readFileSync(join(folder, "track.bin"));
const loader = new GLTFLoader().register((parser) => ({
  name: "localMeshFaceScan",
  loadBufferView: async (index) => {
    const view = parser.json.bufferViews[index];
    const start = view.byteOffset ?? 0;
    return Uint8Array.from(binary.subarray(start, start + view.byteLength)).buffer;
  },
  loadMaterial: async (index) =>
    new MeshBasicMaterial({ name: parser.json.materials[index].name }),
}));
const gltf = await loader.parseAsync(scene, "");
gltf.scene.updateMatrixWorld(true);
let target;
gltf.scene.traverse((object) => {
  if (object instanceof Mesh && gltf.parser.associations.get(object)?.meshes === meshId) {
    target = object;
  }
});
if (!target) throw new Error(`mesh ${meshId} not found in ${track}`);

const positions = target.geometry.getAttribute("position");
const indices = target.geometry.index;
const rows = [];
for (let first = 0; first < indices.count; first += 3) {
  const a = new Vector3().fromBufferAttribute(positions, indices.getX(first))
    .applyMatrix4(target.matrixWorld);
  const b = new Vector3().fromBufferAttribute(positions, indices.getX(first + 1))
    .applyMatrix4(target.matrixWorld);
  const c = new Vector3().fromBufferAttribute(positions, indices.getX(first + 2))
    .applyMatrix4(target.matrixWorld);
  const normal = b.clone().sub(a).cross(c.clone().sub(a));
  const length = normal.length();
  if (length <= 1e-6) continue;
  const ny = normal.y / length;
  if (Math.abs(ny) < 0.65) continue;
  rows.push({
    first,
    ny: +ny.toFixed(3),
    area: +(length / 2).toFixed(2),
    y: +((a.y + b.y + c.y) / 3).toFixed(3),
    x: [+Math.min(a.x, b.x, c.x).toFixed(2), +Math.max(a.x, b.x, c.x).toFixed(2)],
    z: [+Math.min(a.z, b.z, c.z).toFixed(2), +Math.max(a.z, b.z, c.z).toFixed(2)],
  });
}
console.log(JSON.stringify({
  track,
  mesh: meshId,
  material: target.material?.name ?? null,
  horizontal: rows.length,
  up: rows.filter((row) => row.ny > 0).length,
  down: rows.filter((row) => row.ny < 0).length,
  rows,
}, null, 1));
