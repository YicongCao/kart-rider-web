import { expect, test } from "playwright/test";
import { bodyAxes, quatFromYawRoll } from "../src/game/original-kinematics";
import { FIXED_STEP_SECONDS, KartVehicle } from "../src/game/vehicle";

function approachDrop() {
  const kart = new KartVehicle({
    position: { y: 20 },
    speed: 42,
    groundHeightAt: (_x, z) => z < 5 ? 20 : 0,
  });
  kart.restorePhysicsSnapshot({
    ...kart.physicsSnapshot,
    orientation: quatFromYawRoll(0.35, 0.25),
    angularVelocity: { x: 1.1, y: 0.8, z: 1.1 },
  });
  let drifted = false;
  while (kart.state.suspension!.grounded && kart.state.time < 0.5) {
    const state = kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 1, drift: true });
    drifted ||= state.drifting;
  }
  expect(drifted).toBe(true);
  expect(kart.state.suspension!.grounded).toBe(false);
  return kart;
}

test("a released drift returns from a sustained drop in grip", () => {
  const kart = approachDrop();
  const takeoff = kart.state.time;
  while (!kart.state.suspension!.grounded && kart.state.time < 3) {
    const state = kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
    expect(state.drifting).toBe(false);
    expect(state.cameraTravel).toBeDefined();
    expect(bodyAxes(kart.physicsSnapshot.orientation).up.y).toBeGreaterThan(0.65);
  }
  expect(kart.state.time - takeoff).toBeGreaterThan(0.5);
  expect(kart.state.suspension!.grounded).toBe(true);
  for (let step = 0; step < 200; step++) {
    expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1 }).drifting).toBe(false);
  }
  expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1, drift: true }).drifting).toBe(true);
});

test("holding drift through touchdown preserves deliberate drift input", () => {
  const kart = approachDrop();
  while (!kart.state.suspension!.grounded && kart.state.time < 3) {
    kart.step(FIXED_STEP_SECONDS, { throttle: 1, drift: true });
  }
  expect(kart.state.suspension!.grounded).toBe(true);
  expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 1, drift: true }).drifting).toBe(true);
});
