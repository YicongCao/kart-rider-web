import { expect, test } from "playwright/test";
import { readFileSync } from "node:fs";
import { FIXED_STEP_SECONDS, KartVehicle, type VehicleState, type VehicleTuning } from "../src/game/vehicle";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { loadTrack } from "./support/drift-course";

// Centreline at s=3297 (approach to the double descent) and s=3417 (flat
// between crests). Keep the reset speed independent of the actual lip speed.
const doubleDescent = { x: 363.760894, y: 68.564201, z: -338.390374, yaw: -1.56506017 };
const secondApproach = { x: 246.9102, y: 51.8498, z: -338.346802, yaw: -1.57144132 };

async function flightsFrom(start: typeof doubleDescent, speed: number, tuning?: VehicleTuning) {
  const { collision } = await loadTrack("village");
  const groundY = collision.groundHeight(start.x, start.y, start.z);
  if (groundY === null) throw new Error("Missing approach deck");
  const kart = new KartVehicle({
    position: { x: start.x, y: groundY, z: start.z }, yaw: start.yaw, speed, tuning,
    wallContactAt: collision.queryWall.bind(collision),
    groundHeightAt: (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
    sweepGround: collision.sweepGround.bind(collision),
  });
  let launch: VehicleState | null = null;
  const flights = [];
  for (let step = 0; step < 4000 && kart.state.x > 128; step++) {
    const previousY = kart.state.y;
    const state = kart.step(FIXED_STEP_SECONDS, { throttle: 1 });
    const ride = state.suspension!;
    if (!ride.grounded && !launch) {
      launch = state;
      expect(state.y - previousY).toBeCloseTo(ride.verticalSpeed * FIXED_STEP_SECONDS, 5);
    } else if (ride.grounded && launch) {
      flights.push({
        takeoff: launch.time, touchdown: state.time,
        launchX: launch.x, landingX: state.x, duration: state.time - launch.time,
        distance: Math.hypot(state.x - launch.x, state.z - launch.z),
        hudKmh: Math.hypot(launch.speed, launch.lateralSpeed) * 3.6,
      });
      launch = null;
    }
  }
  expect(kart.state.x).toBeLessThanOrEqual(128);
  expect(kart.state.collisionCount).toBe(0);
  expect(launch).toBeNull();
  return flights;
}

test("Town Highway lands on the first descent and clears the second crest separately", async () => {
  const flights = await flightsFrom(doubleDescent, 56.5);
  expect(flights).toHaveLength(2);
  const [first, second] = flights;
  expect(first.hudKmh).toBeCloseTo(200, -1);
  // Broad bands bracket the recorded practice kart's approximately 0.8 s
  // and 0.4 s flights. The Web kart can enter the second crest slower.
  expect(first.duration).toBeGreaterThan(0.60);
  expect(first.duration).toBeLessThan(1.00);
  expect(first.distance).toBeGreaterThan(30);
  expect(first.distance).toBeLessThan(55);
  expect(first.landingX - second.launchX).toBeGreaterThan(40);
  expect(second.duration).toBeGreaterThan(0.25);
  expect(second.duration).toBeLessThan(0.60);
});

test("the second Town Highway descent stays short at a 240 km/h entry", async () => {
  const flights = await flightsFrom(secondApproach, 68);
  expect(flights).toHaveLength(1);
  expect(flights[0].hudKmh).toBeCloseTo(240, -1);
  expect(flights[0].duration).toBeGreaterThan(0.25);
  expect(flights[0].duration).toBeLessThan(0.60);
  expect(flights[0].distance).toBeLessThan(40);
});

test("Cotton SR regains road contact between the two Town Highway crests", async () => {
  const meta = JSON.parse(readFileSync("public/assets/karts/cotton6/kart_meta.json", "utf8"));
  for (const channel of ["cn-s7", "kr-retro-l3"] as const) {
    const { tuning } = resolveKartTuning(channel, "cotton6", meta);
    const consecutive = await flightsFrom(doubleDescent, 56.5, tuning);
    const secondOnly = await flightsFrom(secondApproach, 68, tuning);
    expect(consecutive).toHaveLength(2);
    expect(secondOnly).toHaveLength(1);
    expect(Math.abs(consecutive[0].hudKmh - 200)).toBeLessThan(5);
    expect(Math.abs(secondOnly[0].hudKmh - 240)).toBeLessThan(5);
    expect(consecutive[1].takeoff).toBeGreaterThan(consecutive[0].touchdown);
    expect(consecutive[0].landingX - consecutive[1].launchX).toBeGreaterThan(40);
    console.log("SR_CRESTS", JSON.stringify({ channel, consecutive, secondOnly }));
  }
});

test("nearby entry speeds give continuous airtime and range across the first lip", async () => {
  const flights = [];
  for (const speed of [36.75, 37, 37.25]) {
    const [first] = await flightsFrom(doubleDescent, speed);
    expect(first.launchX).toBeCloseTo(345, -1);
    flights.push(first);
  }
  const times = flights.map(f => f.duration);
  const ranges = flights.map(f => f.distance);
  expect(Math.max(...times) - Math.min(...times)).toBeLessThan(0.05);
  expect(Math.max(...ranges) - Math.min(...ranges)).toBeLessThan(3);
});
