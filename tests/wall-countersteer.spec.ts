import { expect, test } from "playwright/test";
import { FIXED_STEP_SECONDS, KartVehicle } from "../src/game/vehicle";

const NORMAL = { x: -Math.SQRT1_2, z: -Math.SQRT1_2 };

/**
 * A 45-degree wall with the kart approaching mostly along its face. The old
 * response chose the wall tangent (normalRight > 0) instead of the player's
 * opposite lock, so the nose kept rotating into the hit.
 */
function obliqueWallKart() {
  const halfWidth = 0.80756;
  return new KartVehicle({
    wallCountersteerTrial: true,
    position: {
      x: -NORMAL.x * 0.5,
      y: 0,
      z: -NORMAL.z * 0.5,
    },
    yaw: Math.atan2(0.85, -0.527),
    speed: 30,
    groundHeightAt: () => 0,
    wallContactAt: (x, _y, z) => {
      const distance = x * NORMAL.x + z * NORMAL.z;
      if (distance >= halfWidth) return null;
      return {
        normalX: NORMAL.x,
        normalZ: NORMAL.z,
        depth: halfWidth - distance,
      };
    },
  });
}

function wrappedDelta(value: number) {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

test("a glancing hit hands countersteer back to the player", () => {
  const kart = obliqueWallKart();
  for (let step = 0; step < 150; step++) {
    kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
  }
  expect(kart.state.collisionCount).toBeGreaterThan(0);

  const before = kart.state;
  for (let step = 0; step < 100; step++) {
    kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1 });
  }
  const after = kart.state;
  const turn = wrappedDelta(after.yaw - before.yaw);
  expect(turn).toBeLessThan(-0.08);
  expect(after.planarSpeed).toBeGreaterThan(10);
});

test("a glancing hit without steering does not spin the kart", () => {
  const kart = obliqueWallKart();
  for (let step = 0; step < 250; step++) {
    kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
  }
  expect(kart.state.collisionCount).toBeGreaterThan(0);
  expect(Math.abs(kart.state.yawRate)).toBeLessThan(1.5);
});
