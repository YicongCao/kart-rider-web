import { expect, test } from "playwright/test";
import { bodyAxes, quatFromYawRoll } from "../src/game/original-kinematics";
import { FIXED_STEP_SECONDS, KartVehicle, type VehicleOptions } from "../src/game/vehicle";

function approachDrop(wallContactAt?: VehicleOptions["wallContactAt"]) {
  const kart = new KartVehicle({
    position: { y: 20 },
    speed: 42,
    groundHeightAt: (_x, z) => z < 5 ? 20 : 0,
    wallContactAt,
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
    expect(state.driftPose).toBe(true);
    expect(state.cameraTravel).toBeDefined();
    expect(bodyAxes(kart.physicsSnapshot.orientation).up.y).toBeGreaterThan(0.65);
  }
  expect(kart.state.time - takeoff).toBeGreaterThan(0.5);
  expect(kart.state.suspension!.grounded).toBe(true);
  expect(kart.state.driftPose).toBe(true);
  for (let step = 0; step < 200; step++) {
    const state = kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
    expect(state.drifting).toBe(false);
    if (step > 40) expect(state.driftPose).toBe(false);
  }
  expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1, drift: true }).drifting).toBe(true);
});

test("holding drift through touchdown preserves deliberate drift input", () => {
  const kart = approachDrop();
  while (!kart.state.suspension!.grounded && kart.state.time < 3) {
    const state = kart.step(FIXED_STEP_SECONDS, { throttle: 1, drift: true });
    expect(state.drifting).toBe(false);
    expect(state.driftPose).toBe(true);
  }
  expect(kart.state.suspension!.grounded).toBe(true);
  expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 1, drift: true }).drifting).toBe(true);
});

test("a broadside wall rebound after a drift landing needs a new drift input", () => {
  let wall = false;
  const kart = approachDrop((_x, _y, _z, yaw) => {
    if (!wall) return null;
    wall = false;
    const side = 0.45;
    const back = Math.sqrt(1 - side * side);
    return {
      normalX: side * Math.cos(yaw) - back * Math.sin(yaw),
      normalZ: -side * Math.sin(yaw) - back * Math.cos(yaw),
      depth: 0.1,
    };
  });
  while ((!kart.state.suspension!.grounded || kart.state.cameraTravel) && kart.state.time < 3) {
    kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
  }
  expect(kart.state.suspension!.grounded).toBe(true);
  expect(kart.state.cameraTravel).toBeUndefined();
  wall = true;
  const impact = kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
  expect(impact.collisionCount).toBe(1);
  expect(Math.abs(impact.lateralSpeed)).toBeGreaterThan(1.2 * Math.abs(impact.speed));
  expect(Math.hypot(impact.lateralSpeed, impact.speed)).toBeGreaterThan(15);
  for (let step = 0; step < 80; step++) {
    expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1 }).drifting).toBe(false);
  }
  expect(kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 1, drift: true }).drifting).toBe(true);
});
