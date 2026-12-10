import { readFileSync } from "node:fs";
import { expect, test } from "playwright/test";
import { MeshBasicMaterial } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  TrackCollision,
  type CourseCollisionRanges,
} from "../src/game/track-collision";

async function loadCollision(track: string) {
  const folder = new URL(`../public/assets/tracks/${track}/`, import.meta.url);
  const scene = readFileSync(new URL("track.gltf", folder), "utf8");
  const binary = readFileSync(new URL("track.bin", folder));
  const loader = new GLTFLoader().register(parser => ({
    name: "localCollisionGeometry",
    loadBufferView: async (index: number) => {
      const view = parser.json.bufferViews[index];
      const start = view.byteOffset ?? 0;
      return Uint8Array.from(binary.subarray(start, start + view.byteLength)).buffer;
    },
    loadMaterial: async (index: number) =>
      new MeshBasicMaterial({ name: parser.json.materials[index].name }),
  }));
  return loader.parseAsync(scene, "");
}

test("mechanic_R01 uses the authored bridge deck at the former support gap", async () => {
  const collision = new TrackCollision(await loadCollision("mechanic_R01"), "mechanic_R01");
  const gap = [
    [284.43, 96.371, -814.36, 96.3848],
    [284.53, 94.947, -820.17, 96.3884],
    [284.8, 95.657, -817.21, 96.3866],
    [281.04, 96.105, -815.84, 96.3858],
  ] as const;
  for (const [x, y, z, deck] of gap) {
    expect(collision.groundHeight(x, y, z)).toBeCloseTo(deck, 3);
    expect(collision.sweepGround(x, deck + 1, z, x, deck - 1, z)?.y).toBeCloseTo(deck, 3);
  }
  expect(collision.groundHeight(281.05, 96.387, -811.63)).toBeCloseTo(96.3869, 3);
});

test("nemo_I02 uses the authored plateau deck at the former support gap", async () => {
  const collision = new TrackCollision(await loadCollision("nemo_I02"), "nemo_I02");
  const gap = [
    [736.61, 69.365, -707.13],
    [736.67, 67.221, -715.51],
    [736.73, 62.724, -723.83],
    [736.85, 69.544, -704.28],
  ] as const;
  for (const [x, y, z] of gap) {
    expect(collision.sweepGround(x, 70.565, z, x, 68.565, z)?.y).toBeCloseTo(69.565, 3);
    if (y > 66) expect(collision.groundHeight(x, y, z)).toBeCloseTo(69.565, 3);
  }
  expect(collision.groundHeight(736.55, 69.565, -698.73)).toBeCloseTo(69.565, 3);
});

test("china_I05 six authored Object24 faces are an isolated wall A/B", async () => {
  const gltf = await loadCollision("china_I05");
  const reset = {
    first: 0,
    count: 6,
    kind: "reset" as const,
    node: 2329,
    source: "road:1262",
  };
  const baselineSupplement: CourseCollisionRanges = { 101: [reset] };
  const wall = {
    first: 2316,
    count: 18,
    kind: "wall" as const,
    node: 1854,
    source: "property:1042",
  };
  const candidateSupplement: CourseCollisionRanges = {
    59: [wall],
    101: [reset],
  };
  const baseline = new TrackCollision(gltf, "china_I05", baselineSupplement);
  const candidate = new TrackCollision(gltf, "china_I05", candidateSupplement);

  const pose = [1029, 43.673, -1156.6, Math.PI / 2] as const;
  expect(baseline.queryWall(...pose, 0.80756, 0.85441)).toBeNull();
  const contact = candidate.queryWall(...pose, 0.80756, 0.85441);
  expect(contact).not.toBeNull();
  expect(contact!.depth).toBeGreaterThan(0);
  expect(contact!.normalX).toBeCloseTo(-1, 3);
  expect(contact!.normalZ).toBeCloseTo(0, 3);

  for (const collision of [baseline, candidate]) {
    expect(collision.groundHeight(1050, 63.95, -1156.61)).toBeCloseTo(63.903984, 3);
    expect(collision.groundHeight(1050, 43.673, -1156.61)).toBeCloseTo(43.672516, 3);
  }
  for (const [x, y, z] of [
    [1029.5, 43.673, -1150],
    [1040, 63.95, -1160],
    [1090, 63.95, -1160],
  ] as const) {
    expect(candidate.groundHeight(x, y, z)).toBe(baseline.groundHeight(x, y, z));
  }
});
