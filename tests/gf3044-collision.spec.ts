import { expect, test } from "playwright/test";
import { loadTrack } from "./support/drift-course";
import { DEFAULT_TUNING, KartVehicle } from "../src/game/vehicle";

// Wheel-contact coordinates from the audit traces. Additional samples isolate the
// second container, bridge pier and the trunk below the forest canopy.
const walls: [string, string, number, number, number, number][] = [
  ["001 container", "factory_R02", 172.24, 102.829, -347.83, Math.PI / 2],
  ["002 front crates", "factory_R03", 692.118, 102.63, -916.12, Math.PI],
  ["002 second container", "factory_R03", 692.118, 102.63, -928.1, Math.PI],
  ["003 crate", "factory_I01", 433.545, 50, -825.49, 0],
  ["004 numbered blocks", "castle_I02", 576.515, 69.222, -903.89, Math.PI],
  ["005 trunk cross-section", "forest_I01", 377.8, 48.096, -174.5, 1.5872],
  ["006 first shrub", "moonhill_I02", 509.028, 50.306, -831.49, 0],
  ["006 second shrub", "moonhill_I02", 509.033, 50.306, -816.6, 0],
  ["007 bridge pier side", "wkc_R01", 275.22, 25.281, -189.7, Math.PI / 2],
  ["007 tree", "wkc_R01", 276.058, 25.281, -187.71, 0],
  ["008 railing", "castle_I02", 727.98, 69.47, -846.85, Math.PI / 2],
  ["009 fence", "gold_I04", 429.402, 411.773, -873.184, Math.PI / 2],
];

for (const [name, track, x, y, z, yaw] of walls) {
  test(`GF3044-COL-${name} contacts its source triangles`, async () => {
    const { collision } = await loadTrack(track);
    expect(collision.queryWall(x, y, z, yaw, DEFAULT_TUNING.vehicleHalfWidth,
      DEFAULT_TUNING.vehicleHalfLength)?.depth).toBeGreaterThan(0);
  });
}

test("005 canopy AABB does not fill the space next to the trunk", async () => {
  const { collision } = await loadTrack("forest_I01");
  expect(collision.queryWall(376.247, 48.047, -171.531, 1.5872,
    DEFAULT_TUNING.vehicleHalfWidth, DEFAULT_TUNING.vehicleHalfLength)).toBeNull();
});

test("a reset-tagged triangle inside RoadObj01 cannot support a landing", async () => {
  const { collision } = await loadTrack("village_I01");
  // Mesh 10, first index 216, source #552 (tilegrass_128_03, road.surface=리셋).
  expect(collision.groundHeight(313.5, 14.24, -309.11)).toBeNull();
  expect(collision.sweepGround(313.5, 14.3, -309.11, 313.5, 14.18, -309.11)).toBeNull();
});

test("010 the projected menu grid supports an idle kart through the recovery interval", async () => {
  const { route, collision } = await loadTrack("castle_I02");
  const [x, hint, z] = route.pointAt(0).p;
  const height = collision.groundHeight(x, hint, z);
  expect(height).toBeCloseTo(30.557, 2);
  const kart = new KartVehicle({ position: { x, y: height!, z },
    groundHeightAt: (px, pz, _s, py, ceiling) => collision.groundHeight(px, py, pz, ceiling),
    sweepGround: collision.sweepGround.bind(collision) });
  for (let step = 0; step < 750; step++) kart.step(.002, {});
  expect(kart.state.suspension?.grounded).toBe(true);
  expect(kart.state.y).toBeCloseTo(height!, 2);
});
