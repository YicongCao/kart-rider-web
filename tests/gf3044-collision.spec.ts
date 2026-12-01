import { expect, test } from "playwright/test";
import { loadTrack, loadTrackUncached } from "./support/drift-course";
import { KartVehicle } from "../src/game/vehicle";

import { probes, wallDepth, withoutNode } from "./support/gf3044-wall-probes";

for (const [name, track, node, x, y, z, yaw, solid] of probes) {
  test(`GF3044-COL-${name} checks #${node} at wheel height`, async () => {
    const full = await loadTrack(track);
    const depth = wallDepth(full.collision, x, y, z, yaw);
    if (solid) {
      expect(depth).toBeGreaterThan(0);
      const control = await loadTrackUncached(track, undefined, withoutNode(track, node));
      expect(wallDepth(control.collision, x, y, z, yaw)).toBeNull();
    } else {
      expect(depth).toBeNull();
    }
  });
}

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
