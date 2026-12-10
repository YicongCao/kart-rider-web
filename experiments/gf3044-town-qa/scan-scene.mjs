#!/usr/bin/env node
/*
 * Read-only scene proximity scan for the town QA handoff.
 * Usage: node experiments/gf3044-town-qa/scan-scene.mjs village_I01 x y z radius
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Box3,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const [track = "village_I01", xText = "285.3", yText = "20", zText = "-565",
  radiusText = "18"] = process.argv.slice(2);
const target = new Vector3(Number(xText), Number(yText), Number(zText));
const radius = Number(radiusText);
const folder = join(repo, "public", "assets", "tracks", track);
const scene = readFileSync(join(folder, "track.gltf"), "utf8");
const binary = readFileSync(join(folder, "track.bin"));
const loader = new GLTFLoader().register((parser) => ({
  name: "localSceneScanGeometry",
  loadBufferView: async (index) => {
    const view = parser.json.bufferViews[index];
    const start = view.byteOffset ?? 0;
    return Uint8Array.from(
      binary.subarray(start, start + view.byteLength),
    ).buffer;
  },
  loadMaterial: async (index) =>
    new MeshBasicMaterial({ name: parser.json.materials[index].name }),
}));
const gltf = await loader.parseAsync(scene, "");
gltf.scene.updateMatrixWorld(true);
const rows = [];
gltf.scene.traverse((object) => {
  if (!(object instanceof Mesh)) return;
  const box = new Box3().setFromObject(object);
  const near = box.distanceToPoint(target);
  if (near > radius) return;
  const associations = gltf.parser.associations.get(object);
  rows.push({
    distance: +near.toFixed(3),
    name: object.name,
    mesh: associations?.meshes ?? null,
    material: object.material?.name ?? null,
    min: box.min.toArray().map((value) => +value.toFixed(2)),
    max: box.max.toArray().map((value) => +value.toFixed(2)),
    triangles: object.geometry.index
      ? object.geometry.index.count / 3
      : object.geometry.getAttribute("position").count / 3,
  });
});
rows.sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
console.log(JSON.stringify({
  track, target: target.toArray(), radius, count: rows.length, rows,
}, null, 2));
