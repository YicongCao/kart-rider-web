import { deepStrictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, expect } from "playwright/test";
import { buildScene } from "../scripts/duel-scene";
import { bindGf3044RaceCore, type Gf3044RaceFrame } from "../src/game/gf3044-race-core";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { Route } from "../src/game/route";
import { decodeScene, DuelSimulation } from "../src/online/simulation";
import { loadTrack } from "./support/drift-course";

const wasm = new WebAssembly.Module(readFileSync("experiments/gf3044-race-core/gf3044-race-core.wasm"));
let scene: ReturnType<typeof decodeScene>;
let route: Route;

test.beforeAll(async () => {
  const bytes = await buildScene();
  deepStrictEqual(await buildScene(), bytes);
  scene = decodeScene(bytes);
  route = (await loadTrack("village_I04", "public/assets")).route;
  console.log({ bytes: bytes.length, triangles: scene.triangles, points: scene.points,
    checkpoint: new DuelSimulation(wasm, scene, 0).checkpoint().length });
});

test("separate supported grid positions and identical acceleration", () => {
  const left = new DuelSimulation(wasm, scene, 0);
  const right = new DuelSimulation(wasm, scene, 1);
  const initial = right.frame();
  expect(initial.state.step).toBe(0);
  expect(initial.race.lapsTarget).toBe(3);
  expect(initial.race.lateralOffset).toBe(-left.frame().race.lateralOffset);
  expect(Math.abs(initial.race.lateralOffset)).toBeGreaterThan(1);
  for (let step = 0; step < 1000; step++) left.step(1);
  deepStrictEqual(right.frame(), initial);
  for (let step = 0; step < 1000; step++) right.step(1);
  for (const car of [left, right]) {
    const { state, race } = car.frame();
    expect(state).toMatchObject({ grounded: true, frontContact: 1, rearContact: 1,
      collisionCount: 0, resetCount: 0, step: 1000 });
    expect(race.onRoad).toBe(true);
    expect(race.progress).toBeCloseTo(left.frame().race.progress, 4);
    expect(state.forwardSpeed).toBe(left.frame().state.forwardSpeed);
  }
});

test("packed scene agrees with normal RaceCore during short taps, drift and nitro", async () => {
  const reference = bindGf3044RaceCore(new WebAssembly.Instance(wasm).exports);
  const { collision } = await loadTrack("village_I04", "public/assets");
  const meta = JSON.parse(readFileSync("public/assets/karts/cotton6/kart_meta.json", "utf8"));
  reference.configure(resolveKartTuning("cn-s7", "cotton6", meta).tuning, 3);
  reference.loadTrack(collision.coreGeometry());
  reference.loadMechanics(collision.mechanicGeometry("village_I04", false));
  reference.loadRoute(route);
  reference.setPose(...scene.starts[0]);
  const car = new DuelSimulation(wasm, scene, 0);
  const prediction = new DuelSimulation(wasm, scene, 0);
  for (let step = 0; step < 3500; step++) {
    if (step % 125 === 0 || step === 501 || step === 3101) {
      const saved = car.checkpoint();
      prediction.step(66);
      prediction.step(1);
      prediction.restore(saved);
      deepStrictEqual(prediction.frame(), car.frame());
    }
    const drift = step === 500 || (step >= 700 && step < 3100);
    const steer = drift ? (step % 10 < 5 ? 1 : -1) : 0;
    const boost = step === 3100;
    const brake = step === 600;
    reference.stepSubstep({ throttle: 1, brake: Number(brake), steer, drift, boost });
    const mask = 1 | (brake ? 2 : 0) | (steer > 0 ? 4 : steer < 0 ? 8 : 0) |
      (drift ? 16 : 0) | (boost ? 32 : 0);
    car.step(mask);
    prediction.step(mask);
    deepStrictEqual(car.frame(), reference.readFrame());
    deepStrictEqual(prediction.frame(), car.frame());
    if (step === 500 || step === 501) expect(car.frame().state.drifting).toBe(drift);
  }
  expect(car.frame().state.nitroCount).toBe(1);
});

test("wall impact, collision cooldown and held reset survive repeated rollback", () => {
  const car = new DuelSimulation(wasm, scene, 1);
  const prediction = new DuelSimulation(wasm, scene, 1);
  let beforeImpact = car.checkpoint();
  for (let step = 0; step < 4000 && !car.frame().state.collisionCount; step++) {
    if (step % 25 === 0) beforeImpact = car.checkpoint();
    car.step(1);
  }
  const impact = car.frame();
  expect(impact.state.impactSpeed).toBeGreaterThan(0);
  console.log({ impactStep: impact.state.step, impactSpeed: impact.state.impactSpeed });
  car.restore(beforeImpact);
  while (car.frame().state.step < impact.state.step) car.step(1);
  deepStrictEqual(car.frame(), impact);
  const advance = (mask: number, count: number) => {
    const saved = car.checkpoint();
    prediction.step(2);
    prediction.restore(saved);
    deepStrictEqual(prediction.frame(), car.frame());
    for (let step = 0; step < count; step++) {
      car.step(mask);
      prediction.step(mask);
      deepStrictEqual(prediction.frame(), car.frame());
    }
    deepStrictEqual(prediction.checkpoint(), car.checkpoint());
  };
  advance(1, 10);
  advance(65, 1);
  expect(car.frame().state.planarSpeed).toBeLessThan(1);
  expect(Math.abs(car.frame().race.progress - impact.race.progress)).toBeLessThan(3);
  advance(65, 400);
  expect(car.frame().state.planarSpeed).toBeGreaterThan(10);
  advance(1, 1);
  advance(64, 1);
  expect(car.frame().state.planarSpeed).toBeLessThan(1);
});

function canalInput({ state, race }: Gf3044RaceFrame) {
  const speed = state.planarSpeed;
  const lookAhead = Math.min(22, 7 + speed * 0.55);
  const braking = 17;
  const range = Math.max(32, speed ** 2 / (2 * braking) + speed * 0.08);
  const cap = (curvature: number) => 114 / Math.max(0.02, Math.abs(curvature));
  const distance = (progress: number) => (progress - race.progress + route.length) % route.length;
  let target = route.pointAt(race.routeIndex + 1);
  let bound = Math.min(42 ** 2, cap(route.pointAt(race.routeIndex).curvature));
  for (let offset = 1; offset < route.points.length; offset++) {
    const point = route.pointAt(race.routeIndex + offset);
    if (distance(target.s) < lookAhead) target = point;
    if (distance(point.s) > range) break;
    bound = Math.min(bound, cap(point.curvature) + 2 * braking * distance(point.s));
  }
  const heading = Math.atan2(target.p[0] - state.x, target.p[2] - state.z) - state.yaw;
  const error = Math.atan2(Math.sin(heading), Math.cos(heading));
  let steer = Math.abs(error) > 0.032 ? Math.sign(error) : 0;
  if (state.grounded && Math.abs(state.forwardSpeed) > 5 &&
      Math.abs(state.lateralSpeed / state.forwardSpeed) >= 0.21 && steer * state.lateralSpeed < 0) steer = 0;
  return (speed < Math.sqrt(bound) - 2.5 ? 1 : speed > Math.sqrt(bound) ? 2 : 0) |
    (steer > 0 ? 4 : steer < 0 ? 8 : 0);
}

for (const seat of [0, 1]) {
  test(`canal seat ${seat} finishes three laps and cannot reset across the finish`, () => {
    const car = new DuelSimulation(wasm, scene, seat);
    const replay = new DuelSimulation(wasm, scene, seat);
    const laps: number[] = [];
    let reconnected: DuelSimulation | undefined;
    let mask = 0;
    let resetChecks = 0;
    for (let step = 0; step < 120000; step++) {
      const frame = car.frame();
      if (step % 8 === 0) mask = canalInput(frame);
      if (frame.race.lapArmed && frame.race.lapProgress > 0.999 && resetChecks === laps.length) {
        const saved = car.checkpoint();
        reconnected = new DuelSimulation(wasm, scene, seat);
        reconnected.restore(saved);
        replay.restore(saved);
        for (const input of [64, 0, 64, 0, 64]) replay.step(input);
        expect(replay.frame().race).toMatchObject({ lap: laps.length, lapArmed: true, finished: false });
        expect(replay.frame().race.progress).toBeLessThanOrEqual(frame.race.progress);
        resetChecks++;
      }
      car.step(mask);
      reconnected?.step(mask);
      const after = car.frame();
      if (after.race.lap !== laps.length) {
        const lapSteps = after.state.step - (laps.at(-1) ?? 0);
        expect(Math.round(after.race.lastLap * 1000)).toBe(lapSteps * 2);
        deepStrictEqual(reconnected?.frame(), after);
        reconnected = undefined;
        laps.push(after.state.step);
        replay.restore(car.checkpoint());
        replay.step(64);
        expect(replay.frame().race).toMatchObject({ lap: laps.length, lapArmed: false });
        if (after.race.finished) break;
      }
    }
    console.log({ seat, laps, resetChecks });
    expect(resetChecks).toBe(3);
    expect(laps).toHaveLength(3);
    expect(car.frame().race).toMatchObject({ finished: true, lap: 3, finishCount: 1 });
    expect(car.frame().state).toMatchObject({ collisionCount: 0, resetCount: 0 });
  });
}

test("rejects invalid seats, inputs, scene, and incompatible checkpoints", () => {
  const car = new DuelSimulation(wasm, scene, 0);
  const saved = car.checkpoint();
  expect(saved.length).toBeLessThan(600);
  expect(() => new DuelSimulation(wasm, scene, 2)).toThrow();
  expect(() => car.step(128)).toThrow();
  expect(() => decodeScene(saved)).toThrow();
  expect(() => car.restore(saved.subarray(1))).toThrow();
  expect(() => new DuelSimulation(wasm, scene, 1).restore(saved)).toThrow();
  const previousVersion = saved.slice();
  previousVersion[1] = 1;
  expect(() => car.restore(previousVersion)).toThrow("Invalid duel checkpoint");
  saved[4]++;
  expect(() => car.restore(saved)).toThrow();
  saved.fill(255);
  expect(car.frame().state.step).toBe(0);
  const corrupt = car.checkpoint();
  corrupt.fill(255, 24, 28);
  expect(() => car.restore(corrupt)).toThrow("state-finite");
});
