import { expect, test } from "playwright/test";
import { automaticRecoveryIndex, courseRecoveryDelay } from "../src/game/course-recovery";
import { trackSurface } from "../src/game/track-surface";
import { KartVehicle } from "../src/game/vehicle";
import { loadTrack, type TrackAssets } from "./support/drift-course";

function vehicle(track: TrackAssets, x: number, y: number, z: number, yaw: number, speed: number) {
  const { collision } = track;
  return new KartVehicle({
    position: { x, y, z }, yaw, speed, startAtSeconds: -10,
    wallContactAt: collision.queryWall.bind(collision),
    groundHeightAt: (x, z, _progress, y, ceiling) => collision.groundHeight(x, y, z, ceiling),
    sweepGround: collision.sweepGround.bind(collision),
    surfaceAt: () => trackSurface(track.track),
  });
}

test("the ice cliff can descend over the landing without counting as out of bounds", async () => {
  const track = await loadTrack("ice");
  const { route } = track;
  const kart = vehicle(track, 920.3155, 335.574, -773.842, 0.849475, 25);
  let hint = route.query(kart.state.x, kart.state.z, -1, kart.state.y).index;
  let flight = 0;
  for (let i = 0; i < 260; i++) {
    const state = kart.step(0.01, { throttle: 1 });
    const sample = route.query(state.x, state.z, hint, state.y);
    hint = sample.index;
    expect(courseRecoveryDelay(route, sample, state)).toBe(Infinity);
    if (!state.suspension!.grounded) flight += 0.01;
    else if (flight) break;
  }
  expect(flight).toBeGreaterThan(1.2);
  expect(kart.state.suspension!.grounded).toBe(true);
  expect(kart.state.y).toBeLessThan(275);
  // Recorded pre-calibration flight. The nearest 3D point is behind the car
  // near the upper lip. In plan view it is still inside the landing corridor.
  const high = { ...kart.state, x: 976.91, y: 320.16, z: -724.15,
    suspension: { ...kart.state.suspension!, grounded: false, surfaceHeight: null } };
  const sample = route.query(high.x, high.z, -1, high.y);
  expect(Math.hypot(high.x - sample.x, high.z - sample.z)).toBeGreaterThan(route.halfWidth + 2);
  expect(courseRecoveryDelay(route, sample, high)).toBe(Infinity);
});

test("missing the ice ravine recovers to a supported full-throttle run-up", async () => {
  const track = await loadTrack("ice");
  const { route, collision } = track;
  const kart = vehicle(track, 602.88, 382.45, -1260.01, 1.496, 8);
  let hint = route.query(kart.state.x, kart.state.z, -1, kart.state.y).index;
  let lastGround = hint;
  let elapsedOutside = 0;
  for (let i = 0; i < 300; i++) {
    const state = kart.step(0.01, { throttle: 0 });
    const sample = route.query(state.x, state.z, hint, state.y);
    hint = sample.index;
    const delay = courseRecoveryDelay(route, sample, state);
    elapsedOutside = Number.isFinite(delay) ? elapsedOutside + 0.01 : 0;
    if (state.suspension!.grounded) lastGround = hint;
    if (elapsedOutside > delay) break;
  }
  expect(elapsedOutside).toBeGreaterThan(0);
  expect(kart.state.y).toBeGreaterThan(367);
  expect(kart.state.suspension!.grounded).toBe(false);

  const start = route.pointAt(automaticRecoveryIndex(route, collision, lastGround));
  const floor = collision.groundHeight(...start.p);
  expect(floor).not.toBeNull();
  kart.resetPose(start.p[0], floor!, start.p[2], Math.atan2(start.f[0], start.f[2]));
  let airborne = false;
  let landed = false;
  for (let i = 0; i < 500; i++) {
    const state = kart.step(0.01, { throttle: 1 });
    if (!state.suspension!.grounded) airborne = true;
    if (airborne && state.suspension!.grounded && state.x > 617) {
      landed = true;
      break;
    }
  }
  expect(landed).toBe(true);
  expect(kart.state.y).toBeGreaterThan(380);
});

test("world_I03 recovery avoids straddling the 1.4 m stair before the jump plate", async () => {
  const track = await loadTrack("world_I03");
  const { route, collision } = track;
  const departure = route.points.findIndex(point => point.s >= 408);
  const start = route.points[automaticRecoveryIndex(route, collision, departure)];
  const [x, , z] = start.p;
  const floor = collision.groundHeight(...start.p)!;
  expect(z).toBeCloseTo(-217.134, 2);
  const kart = vehicle(track, x, floor, z, Math.atan2(start.f[0], start.f[2]), 0);
  for (let step = 0; step < 200; step++) {
    const state = kart.step(0.01, { throttle: 1 });
    expect([state.x, state.y, state.z, state.speed, state.suspension!.verticalSpeed].every(Number.isFinite)).toBe(true);
  }
  expect(kart.state.z).toBeLessThan(-220);
});

test("the forest riverbed cannot cancel an out-of-course fall", async () => {
  const track = await loadTrack("forest");
  const kart = vehicle(track, 290.7946, 56.3343, -872.5397, -1.91663, 25);
  let hint = -1;
  let elapsedOutside = 0, recovered = false;
  for (let i = 0; i < 240; i++) {
    const state = kart.step(0.01, { throttle: 1 });
    const sample = track.route.query(state.x, state.z, hint, state.y);
    hint = sample.index;
    const delay = courseRecoveryDelay(track.route, sample, state);
    elapsedOutside = Number.isFinite(delay) ? elapsedOutside + 0.01 : 0;
    if (elapsedOutside > delay) { recovered = true; break; }
  }
  expect(recovered).toBe(true);
  expect(kart.state.y).toBeGreaterThan(42);
});

test("supported village sidewalks and the lower crossing remain legal", async () => {
  const track = await loadTrack("village");
  const { route, collision } = track;
  for (const [x, y, z, hintY] of [
    [854.5761, 46.85, -1270.8476, 66.85],
    [331.6, 66, -322.9, 66],
  ]) {
    const floor = collision.groundHeight(x, y, z);
    expect(floor).not.toBeNull();
    const hint = route.query(x, z, -1, hintY).index;
    const state = vehicle(track, x, floor!, z, 0, 0).state;
    const sample = route.query(x, z, hint, state.y);
    expect(courseRecoveryDelay(route, sample, state)).toBe(Infinity);
  }
});
