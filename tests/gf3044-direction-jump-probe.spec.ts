import { readFileSync } from "node:fs";
import { expect, test } from "playwright/test";
import { MeshBasicMaterial } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { directionJumpProbe } from "../src/game/gf3044-direction-jump-surfaces";
import { KartVehicle } from "../src/game/vehicle";
import { loadTrack } from "./support/drift-course";

async function loadScene(track: string) {
  const folder = new URL(`../public/assets/tracks/${track}/`, import.meta.url);
  const scene = readFileSync(new URL("track.gltf", folder), "utf8");
  const binary = readFileSync(new URL("track.bin", folder));
  const loader = new GLTFLoader().register(parser => ({
    name: "localDirectionJumpGeometry",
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

test("world_I03 direction jump plate resolves above the road", async () => {
  const scene = await loadScene("world_I03");
  const probe = directionJumpProbe(scene, "world_I03");
  expect(probe).not.toBeNull();
  expect(probe!(580, 32, -272, 32.5)).toMatchObject({
    mesh: 141,
    surface: "DJ0/128/110",
  });
});

test("world_I03 jump-zone plate triggers after the supporting road ends", async () => {
  const { collision } = await loadTrack("world_I03");
  const scene = await loadScene("world_I03");
  const probe = directionJumpProbe(scene, "world_I03");
  expect(probe).not.toBeNull();
  expect(collision.groundHeight(580, 32.2, -272)).toBeCloseTo(32.001, 3);
  const kart = new KartVehicle({
    position: { x: 580, y: 32.05, z: -261 },
    yaw: Math.PI,
    speed: 23,
    groundHeightAt: (x, z, _progress, height, ceiling) =>
      collision.groundHeight(x, height, z, ceiling),
    directionJumpAt: probe,
  });
  for (let step = 0; step < 2000; step++) {
    kart.step(0.002, { throttle: 1 });
    if (kart.directionJumpExecution.tsAssignments > 0) break;
  }
  expect(kart.directionJumpExecution.tsAssignments).toBe(1);
});

test("world_I03 transparent bridge keeps the live approach on the jump plate", async () => {
  const { collision } = await loadTrack("world_I03");
  const scene = await loadScene("world_I03");
  const probe = directionJumpProbe(scene, "world_I03");
  expect(probe).not.toBeNull();
  // The authored "transparency" mesh bridges the road edge to the plate.
  for (const z of [-268.6, -269.0, -269.3, -269.7]) {
    expect(collision.groundHeight(580, 32.2, z), `${z}`).toBeCloseTo(32.001, 3);
  }
  const kart = new KartVehicle({
    position: { x: 580, y: 32.001, z: -261 },
    yaw: Math.PI,
    speed: 37,
    groundHeightAt: (x, z, _progress, height, ceiling) =>
      collision.groundHeight(x, height, z, ceiling),
    directionJumpAt: probe,
  });
  for (let step = 0; step < 3000; step++) {
    kart.step(0.002, { throttle: 1 });
    if (kart.directionJumpExecution.tsAssignments > 0) break;
  }
  expect(kart.directionJumpExecution.tsAssignments).toBe(1);
});
