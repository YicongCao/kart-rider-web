import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import { Mesh, Scene } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { ViteDevServer } from "vite";
import {
  bindGf3044RaceCore,
  validateGf3044RaceFrame,
  type Gf3044RaceCoreRuntime,
  type Gf3044RaceFrame,
  type Gf3044RaceOutputFault,
  type Gf3044RaceRoute,
  type Gf3044RaceTuning,
} from "../src/game/gf3044-race-core";
import type { CoreTrackGeometry } from "../src/game/track-collision";
import { PRACTICE_RECORDS_KEY } from "../src/game/practice-records";
import { extractTrackMechanics } from "../src/game/gf3044-track-mechanics-geometry";
import boostPadData from "../src/game/gf3044-boost-pad-ranges.json" with { type: "json" };
import directionJumpData from "../src/game/gf3044-direction-jump-ranges.json" with { type: "json" };
import type { RoutePoint, Vec3 } from "../src/types";
import { loadTrack, loadTrackGltfUncached, loadTrackUncached } from "./support/drift-course";
import { startIsolatedViteServer } from "./support/isolated-vite";

const racing = "?gf3044WasmRaceCore=1";
const wasmPath = join(process.cwd(), "experiments/gf3044-race-core/gf3044-race-core.wasm");
const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));
test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

const tuning: Gf3044RaceTuning = {
  mass: 100,
  forwardAccel: 2304,
  backwardAccel: 1775,
  gripBrake: 2070,
  slipBrake: 1415,
  dragFactor: 0.667,
  airFriction: 3,
  boostAccelFactor: 1.5,
  maxSteerDeg: 10,
  driftMaxGauge: 4300,
  driftGaugeScale: 3.7,
  driftStopSpeed: 5,
  driftTrigTime: 0.2,
  miniBoostDuration: 0.5,
  miniBoostWindow: 0.5,
  boostDuration: 3,
  startBoostDuration: 0.5,
  startBoostWindow: 0.1,
  wallRestitution: 0.5,
  vehicleHalfWidth: 0.80756,
  vehicleHalfLength: 0.85441,
};

function plane(halfSize = 120, y = 0): CoreTrackGeometry {
  const vertices = new Float32Array([
    -halfSize, y, -halfSize,
    halfSize, y, -halfSize,
    halfSize, y, halfSize,
    -halfSize, y, -halfSize,
    halfSize, y, halfSize,
    -halfSize, y, halfSize,
  ]);
  return {
    vertices,
    normals: new Float32Array([0, 1, 0, 0, 1, 0]),
    kinds: new Int32Array([0, 0]),
    surfaces: new Int32Array([-1, -1]),
    count: 2,
  };
}

function wall(z: number): CoreTrackGeometry {
  const ground = plane();
  const vertices = new Float32Array(ground.vertices.length + 9);
  vertices.set(ground.vertices);
  vertices.set([
    -7, 0, z,
    7, 0, z,
    -7, 2, z,
  ], ground.vertices.length);
  return {
    vertices,
    normals: new Float32Array([...ground.normals, 0, 0, 1]),
    kinds: new Int32Array([...ground.kinds, 1]),
    surfaces: new Int32Array([...ground.surfaces, -1]),
    count: ground.count + 1,
  };
}

function mergeGeometry(...parts: CoreTrackGeometry[]): CoreTrackGeometry {
  const vertices = new Float32Array(parts.reduce((sum, part) => sum + part.vertices.length, 0));
  const normals = new Float32Array(parts.reduce((sum, part) => sum + part.normals.length, 0));
  const kinds = new Int32Array(parts.reduce((sum, part) => sum + part.kinds.length, 0));
  const surfaces = new Int32Array(parts.reduce((sum, part) => sum + part.surfaces.length, 0));
  let vertexOffset = 0;
  let triangleOffset = 0;
  for (const part of parts) {
    vertices.set(part.vertices, vertexOffset);
    normals.set(part.normals, (vertexOffset / 9) * 3);
    kinds.set(part.kinds, triangleOffset);
    surfaces.set(part.surfaces, triangleOffset);
    vertexOffset += part.vertices.length;
    triangleOffset += part.count;
  }
  return { vertices, normals, kinds, surfaces, count: triangleOffset };
}

function circleRoute(radius = 60, count = 64): Gf3044RaceRoute {
  const points: RoutePoint[] = [];
  const circumference = 2 * Math.PI * radius;
  for (let i = 0; i < count; i++) {
    const angle = i * (2 * Math.PI / count);
    const p: Vec3 = [Math.sin(angle) * radius, 0, Math.cos(angle) * radius];
    const f: Vec3 = [Math.cos(angle), 0, -Math.sin(angle)];
    const u: Vec3 = [0, 1, 0];
    points.push({ p, f, u, s: i * (circumference / count), curvature: 1 / radius });
  }
  return { points, length: circumference, halfWidth: 12 };
}

async function core(): Promise<Gf3044RaceCoreRuntime> {
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  return bindGf3044RaceCore(instance.exports);
}

function triangleCentroid(vertices: Float32Array, index: number): [number, number, number] {
  const offset = index * 9;
  return [
    (vertices[offset] + vertices[offset + 3] + vertices[offset + 6]) / 3,
    (vertices[offset + 1] + vertices[offset + 4] + vertices[offset + 7]) / 3,
    (vertices[offset + 2] + vertices[offset + 5] + vertices[offset + 8]) / 3,
  ];
}

async function realMechanicPose(
  trackId: string,
  kind: number,
  directionJump: boolean,
  expectedParams?: [number, number, number],
) {
  const { route, collision } = await loadTrackUncached(trackId);
  const geometry = collision.mechanicGeometry(trackId, directionJump);
  const candidates: {
    index: number;
    x: number; y: number; z: number;
    yaw: number; ground: number; lateral: number; hint: number;
  }[] = [];
  for (let index = 0; index < geometry.count; index++) {
    if (geometry.kinds[index] !== kind) continue;
    if (expectedParams && expectedParams.some((value, axis) =>
      geometry.params[index * 3 + axis] !== value)) continue;
    const [x, y, z] = triangleCentroid(geometry.vertices, index);
    const sample = route.query(x, z, -1, y);
    const ground = collision.groundHeight(x, y, z, y + 1);
    if (ground === null) continue;
    candidates.push({
      index, x, y, z,
      yaw: Math.atan2(sample.forward[0], sample.forward[2]),
      ground,
      lateral: Math.abs(sample.lateral),
      hint: sample.index,
    });
  }
  candidates.sort((a, b) => a.lateral - b.lateral);
  if (!candidates.length) throw new Error(`${trackId} has no mechanic kind ${kind}`);
  return { route, collision, geometry, pose: candidates[0] };
}

function wrapAngle(value: number) {
  while (value > Math.PI) value -= 2 * Math.PI;
  while (value < -Math.PI) value += 2 * Math.PI;
  return value;
}

const RAD_TO_DEG = 180 / Math.PI;

type CoreState = ReturnType<Gf3044RaceCoreRuntime["readState"]>;
type CoreRaceState = ReturnType<Gf3044RaceCoreRuntime["readRace"]>;

interface TelemetryFrame {
  t: number;
  s: number;
  x: number;
  y: number;
  z: number;
  grounded: boolean;
  speed: number;
  verticalSpeed: number;
  yaw: number;
  yawRate: number;
  roll: number;
  pitch: number;
  upY: number;
  driftPose: boolean;
  drifting: boolean;
  camYaw: number;
  camPitch: number;
  camRoll: number;
  camTravelRel: number;
  camRouteRel: number;
  routeYaw: number;
  resets: number;
}

interface FlightRecord {
  takeoff: TelemetryFrame;
  landing: TelemetryFrame | null;
}

function readTelemetry(race: Gf3044RaceCoreRuntime): TelemetryFrame {
  const state: CoreState = race.readState();
  const raceState: CoreRaceState = race.readRace();
  const camera = race.readCamera();
  const forwardX = camera.targetX - camera.x;
  const forwardY = camera.targetY - camera.y;
  const forwardZ = camera.targetZ - camera.z;
  const horizontal = Math.hypot(forwardX, forwardZ) || 1e-6;
  const camYaw = Math.atan2(forwardX, forwardZ);
  const camPitch = Math.atan2(forwardY, horizontal);
  const rightX = forwardZ / horizontal;
  const rightZ = -forwardX / horizontal;
  const camRoll = Math.asin(Math.max(-1, Math.min(1,
    rightX * camera.upX + rightZ * camera.upZ)));
  const routeYaw = Math.atan2(raceState.forward[0], raceState.forward[2]);
  const travelYaw = state.planarSpeed > 4
    ? Math.atan2(state.vx, state.vz)
    : routeYaw;
  return {
    t: state.time,
    s: raceState.progress,
    x: state.x,
    y: state.y,
    z: state.z,
    grounded: state.grounded,
    speed: state.planarSpeed,
    verticalSpeed: state.verticalSpeed,
    yaw: state.yaw,
    yawRate: state.yawRate,
    roll: state.roll,
    pitch: state.pitch,
    upY: 1 - 2 * (state.quatX * state.quatX + state.quatZ * state.quatZ),
    driftPose: state.driftPose,
    drifting: state.drifting,
    camYaw,
    camPitch,
    camRoll,
    camTravelRel: wrapAngle(camYaw - travelYaw),
    camRouteRel: wrapAngle(camYaw - routeYaw),
    routeYaw,
    resets: raceState.respawnCount,
  };
}

function nearestRoutePointByS(route: { points: readonly RoutePoint[] }, s: number) {
  let best = route.points[0];
  for (const point of route.points) {
    if (Math.abs(point.s - s) < Math.abs(best.s - s)) best = point;
  }
  return best;
}

function maxAbs(rows: readonly TelemetryFrame[],
  value: (row: TelemetryFrame) => number) {
  return rows.reduce((max, row) => Math.max(max, Math.abs(value(row))), 0);
}

function settleTime(
  rows: readonly TelemetryFrame[],
  landing: TelemetryFrame,
  predicate: (row: TelemetryFrame) => boolean,
  hold = 0.2,
) {
  let runStart: number | null = null;
  for (const row of rows) {
    if (predicate(row)) {
      if (runStart === null) runStart = row.t;
      if (row.t - runStart >= hold - 1e-6) return runStart - landing.t;
    } else {
      runStart = null;
    }
  }
  return null;
}

interface RampScenario {
  track: "village" | "desert";
  speed: number;
  exact?: { x: number; y: number; z: number; yaw: number };
  startS?: number;
  driftStart?: number;
  steer?: number;
  expectedFlights: number;
  maxSteps: number;
  brakeAfterLanding?: boolean;
}

async function runRampScenario(config: RampScenario) {
  const { route, collision } = await loadTrack(config.track);
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(collision.coreGeometry());
  race.loadRoute({
    points: route.points,
    length: route.length,
    halfWidth: route.halfWidth,
  });
  if (config.exact) {
    const ground = collision.groundHeight(
      config.exact.x,
      config.exact.y + 2,
      config.exact.z,
    );
    if (ground === null) throw new Error(`no ground at ${config.track} exact pose`);
    race.setPose(
      config.exact.x,
      ground + 0.05,
      config.exact.z,
      config.exact.yaw,
      config.speed,
    );
  } else {
    const point = nearestRoutePointByS(route, config.startS ?? 0);
    const ground = collision.groundHeight(point.p[0], point.p[1] + 2, point.p[2]);
    if (ground === null) throw new Error(`no ground at ${config.track} s=${config.startS}`);
    race.setPose(
      point.p[0],
      ground + 0.05,
      point.p[2],
      Math.atan2(point.f[0], point.f[2]),
      config.speed,
    );
  }

  const frames: TelemetryFrame[] = [];
  const flights: FlightRecord[] = [];
  let current: FlightRecord | null = null;
  let wasGrounded = true;
  let sawTakeoff = false;
  let lastLandingAt: number | null = null;
  for (let step = 0; step < config.maxSteps; step++) {
    const frame = readTelemetry(race);
    frames.push(frame);
    if (wasGrounded && !frame.grounded) {
      current = { takeoff: frame, landing: null };
      flights.push(current);
      sawTakeoff = true;
    } else if (!wasGrounded && frame.grounded && current && !current.landing) {
      current.landing = frame;
      lastLandingAt = frame.t;
    }
    wasGrounded = frame.grounded;
    if (flights.length >= config.expectedFlights &&
        lastLandingAt !== null && frame.t - lastLandingAt >= 2.0 - 1e-6) {
      break;
    }
    if (flights.length > config.expectedFlights) break;
    const braking = config.brakeAfterLanding === true && flights.length > 0 &&
      flights[0].landing !== null;
    if (braking) {
      race.stepSubstep({
        throttle: 0,
        brake: 1,
        steer: Math.max(-1, Math.min(1,
          wrapAngle(frame.routeYaw - frame.yaw) * 2.5 - frame.yawRate * 0.12)),
      });
    } else {
      const drift = !sawTakeoff && config.driftStart !== undefined &&
        frame.s >= config.driftStart;
      race.stepSubstep({
        throttle: 1,
        steer: drift ? config.steer ?? 0 : 0,
        drift,
      });
    }
  }
  return { race, route, frames, flights };
}

function airFrames(frames: readonly TelemetryFrame[], flight: FlightRecord) {
  if (!flight.landing) return [];
  return frames.filter((frame) =>
    frame.t >= flight.takeoff.t && frame.t <= flight.landing!.t && !frame.grounded);
}

function postLandingFrames(frames: readonly TelemetryFrame[], flight: FlightRecord) {
  if (!flight.landing) return [];
  return frames.filter((frame) =>
    frame.t >= flight.landing!.t - 1e-6 && frame.t <= flight.landing!.t + 2.0 + 1e-6);
}

test("WASM core owns substeps, camera, route progress and deterministic state", async () => {
  const run = async () => {
    const race = await core();
    race.configure(tuning, 1);
    race.loadTrack(plane());
    race.loadRoute(circleRoute());
    race.setPose(0, 0, 60, Math.PI / 2);
    const hashes: number[] = [];
    let boostSample = null as ReturnType<Gf3044RaceCoreRuntime["readState"]> | null;
    for (let step = 0; step < 500; step++) {
      race.stepSubstep({ throttle: 1, steer: 0.08 });
      if (step % 50 === 0) hashes.push(race.hash());
      if (step === 50) boostSample = race.readState();
    }
    return {
      state: race.readState(),
      boostSample,
      race: race.readRace(),
      camera: race.readCamera(),
      stats: race.stats(),
      hashes,
    };
  };
  const first = await run();
  const second = await run();
  expect(first.state.step).toBe(500);
  expect(first.state.planarSpeed).toBeGreaterThan(5);
  expect(first.state.grounded).toBe(true);
  expect(first.boostSample?.boostKind).toBe(1);
  expect(first.boostSample?.boostElapsed).toBeGreaterThan(0);
  expect(first.race.progress).toBeGreaterThan(0);
  expect(first.race.routeIndex).toBeGreaterThanOrEqual(0);
  expect(first.camera.initialized).toBe(true);
  expect(first.camera.owner).toBe(1);
  expect(first.camera.fov).toBeGreaterThan(60);
  expect(first.camera.upY).toBeGreaterThan(0.8);
  expect(first.stats).toMatchObject({
    abiVersion: 1,
    substeps: 500,
    trackTriangles: 2,
    routePoints: 64,
  });
  expect(first.stats.gridEntries).toBeGreaterThan(0);
  expect(second.state).toEqual(first.state);
  expect(second.race).toEqual(first.race);
  expect(second.hashes).toEqual(first.hashes);
});

test("host commit gate rejects invalid owner, camera pose, basis and vehicle quaternions", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(plane());
  race.loadRoute(circleRoute());
  race.setPose(0, 0, 60, Math.PI / 2, 20);
  for (let step = 0; step < 8; step++) race.stepSubstep({ throttle: 1 });
  const frame = race.readFrame();
  expect(validateGf3044RaceFrame(frame)).toBeNull();
  const mutate = (change: (copy: Gf3044RaceFrame) => void) => {
    const copy = structuredClone(frame) as Gf3044RaceFrame;
    change(copy);
    return validateGf3044RaceFrame(copy);
  };
  const expected: Array<[Gf3044RaceOutputFault, (copy: Gf3044RaceFrame) => void]> = [
    ["state-version", (copy) => { copy.state.version = 0; }],
    ["state-step", (copy) => { copy.state.step = -1; }],
    ["race-timing", (copy) => { copy.race.lapStart = copy.state.time + 1; }],
    ["race-timing", (copy) => { copy.race.finishTime = -1; }],
    ["race-timing", (copy) => { copy.race.finished = true; }],
    ["state-finite", (copy) => { copy.state.quatX = Infinity; }],
    ["state-finite", (copy) => { copy.state.quatZ = NaN; }],
    ["state-quaternion", (copy) => {
      copy.state.quatX = 0;
      copy.state.quatY = 0;
      copy.state.quatZ = 0;
      copy.state.quatW = 0;
    }],
    ["camera-owner", (copy) => { copy.camera.owner = 0; }],
    ["camera-finite", (copy) => { copy.camera.x = NaN; }],
    ["camera-finite", (copy) => { copy.camera.targetX = Infinity; }],
    ["camera-basis", (copy) => { copy.camera.upX = 0; copy.camera.upY = 0; copy.camera.upZ = 0; }],
    ["camera-fov", (copy) => { copy.camera.fov = 200; }],
    ["camera-uninitialized", (copy) => { copy.camera.initialized = false; }],
  ];
  for (const [fault, change] of expected) expect(mutate(change)).toBe(fault);
});

test("WASM core performs wall response and records collision events", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(wall(8));
  race.loadRoute({
    points: [
      { p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], s: 0, curvature: 0 },
      { p: [0, 0, 40], f: [0, 0, 1], u: [0, 1, 0], s: 40, curvature: 0 },
    ],
    length: 40,
    halfWidth: 12,
  });
  race.setPose(0, 0, 0, 0);
  for (let step = 0; step < 1200; step++) {
    race.stepSubstep({ throttle: 1 });
  }
  const state = race.readState();
  const events = race.drainEvents();
  expect(state.collisionCount).toBeGreaterThan(0);
  expect(state.z).toBeLessThan(8);
  expect(events.some((event) => event.type === 1)).toBe(true);
});

test("village start straight ignores distant wall planes", async () => {
  const { route, collision } = await loadTrack("village");
  const race = await core();
  race.configure(tuning, 2);
  race.loadTrack(collision.coreGeometry());
  race.loadRoute({
    points: route.points,
    length: route.length,
    halfWidth: route.halfWidth,
  });
  const start = route.points[0];
  const yaw = Math.atan2(start.f[0], start.f[2]);
  const height =
    collision.groundHeight(start.p[0], start.p[1], start.p[2]) ?? start.p[1];
  race.setPose(start.p[0], height, start.p[2], yaw);

  let progress = 0;
  for (let step = 0; step < 6_000 && progress < 210; step++) {
    race.stepSubstep({ throttle: 1 });
    progress = race.readRace().progress;
  }
  const state = race.readState();
  expect(progress).toBeGreaterThan(200);
  expect(state.collisionCount).toBe(0);
});

test("WASM core advances lap and finish state on a closed route", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(plane(100));
  race.loadRoute(circleRoute());
  race.setPose(0, 0, 60, Math.PI / 2);
  let completed = false;
  for (let step = 0; step < 10_000; step++) {
    const state = race.readState();
    const angle = Math.atan2(state.x, state.z);
    const desiredYaw = angle + Math.PI / 2;
    const error = wrapAngle(desiredYaw - state.yaw);
    const steer = Math.max(-1, Math.min(1, error * 3 - state.yawRate * 0.25));
    race.stepSubstep({ throttle: 1, steer });
    const snapshot = race.readRace();
    if (snapshot.finished) {
      completed = true;
      break;
    }
  }
  const snapshot = race.readRace();
  expect(completed).toBe(true);
  expect(snapshot.lap).toBe(1);
  expect(snapshot.finishCount).toBe(1);
  expect(snapshot.bestLap).toBeGreaterThan(1);
  expect(snapshot.lastLap).toBeGreaterThan(1);
  const crossingStep = race.readState().step;
  race.stepFrame(0.5, { throttle: 1 });
  expect(race.readRace().finishTime).toBe(Math.fround(crossingStep / 500));
  expect(race.readRace().finishCount).toBe(1);
  expect(race.drainEvents().filter(({ type }) => type === 6 || type === 9)
    .map(({ type, step }) => [type, step])).toEqual([[6, crossingStep], [9, crossingStep]]);
  expect(race.drainEvents()).toEqual([]);
});

test("WASM core drops paused time, owns finish coast and parks deterministically", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(plane());
  race.setPose(0, 0, 0, 0);
  expect(race.stepFrame(0.0015, { throttle: 1 })).toBe(0);
  expect(race.stepFrame(0.0015, { throttle: 1 })).toBe(1);
  race.resetFrameAccumulator();
  expect(race.stepFrame(0.001, { throttle: 1 })).toBe(0);

  race.stepFrame(0.1, { throttle: 1 });
  race.beginFinishCoast();
  expect(race.readState().boostRemaining).toBe(0);
  race.stepFrame(0.1, {});
  race.park();
  const parked = race.readState();
  expect(parked.planarSpeed).toBe(0);
  expect(parked.forwardSpeed).toBe(0);
  expect(parked.lateralSpeed).toBe(0);
  expect(parked.yawRate).toBe(0);
  expect(parked.step).toBe(race.readState().step);
});

test("500 ms of reset events drain in order even across ring wrap", async () => {
  const race = await core();
  const reset = plane();
  reset.kinds.fill(2);
  race.configure(tuning, 1);
  race.loadTrack(reset);
  race.loadRoute(circleRoute());
  race.setPose(0, 0, 60, Math.PI / 2);
  for (let frame = 0; frame < 10; frame++) {
    expect(race.stepFrame(0.5, {})).toBe(250);
    const resets = race.drainEvents().filter(({ type }) => type === 10);
    expect(resets.map(({ step }) => step)).toEqual(
      Array.from({ length: 250 }, (_, index) => frame * 250 + index + 1),
    );
    expect(race.drainEvents()).toEqual([]);
  }
});

test("WASM core carries drift pose through flight and clears it after landing", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(mergeGeometry(plane(8, 0), plane(40, -8)));
  race.loadRoute({
    points: [
      { p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], s: 0, curvature: 0 },
      { p: [0, 0, 60], f: [0, 0, 1], u: [0, 1, 0], s: 60, curvature: 0 },
    ],
    length: 60,
    halfWidth: 20,
  });
  race.setPose(0, 0, 0, 0, 20);

  let airborne = null as ReturnType<Gf3044RaceCoreRuntime["readState"]> | null;
  for (let step = 0; step < 1_000; step++) {
    race.stepSubstep({ throttle: 1, steer: 0.2, drift: true });
    const state = race.readState();
    if (!state.grounded) {
      airborne = state;
      break;
    }
  }
  expect(airborne).not.toBeNull();
  expect(airborne!.driftPose).toBe(true);

  let landed = null as ReturnType<Gf3044RaceCoreRuntime["readState"]> | null;
  for (let step = 0; step < 1_000; step++) {
    race.stepSubstep({ throttle: 0.4, steer: -0.1 });
    const state = race.readState();
    if (state.grounded) {
      landed = state;
      break;
    }
  }
  expect(landed).not.toBeNull();
  expect(landed!.drifting).toBe(false);
  expect(landed!.driftPose).toBe(true);

  for (let step = 0; step < 260; step++) race.stepSubstep({ throttle: 0.4 });
  expect(race.readState().driftPose).toBe(false);

  race.setPose(0, 0, 0, 0);
  expect(race.readState().driftPose).toBe(false);
});

test("WASM core rejects malformed mechanic records before committing", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(plane());
  race.loadRoute(circleRoute());
  expect(() => race.loadMechanics({
    vertices: new Float32Array([-5, 0, -5, 5, 0, -5, 5, 0, 5]),
    normals: new Float32Array([0, 1, 0]),
    kinds: new Int32Array([99]),
    params: new Float32Array([0, 0, 0]),
    count: 1,
    skipped: 0,
  })).toThrow("赛道机关提交失败");
  expect(race.mechanicState().triangles).toBe(0);
});

test("mechanic extraction rejects a published range whose mesh is absent", () => {
  const gltf = {
    scene: new Scene(),
    parser: { associations: new Map() },
  } as unknown as GLTF;
  expect(() => extractTrackMechanics(gltf, "village_R14"))
    .toThrow("Mechanic mesh missing village_R14/");
});

test("mechanic extraction rejects a lost boost range instead of uploading the remainder", async () => {
  const gltf = await loadTrackGltfUncached("village_R14");
  expect(extractTrackMechanics(gltf, "village_R14").count).toBe(35);
  let boostMesh: Mesh | undefined;
  gltf.scene.traverse((object) => {
    if (object instanceof Mesh &&
        gltf.parser.associations.get(object)?.meshes === 105) {
      boostMesh = object;
    }
  });
  const indices = boostMesh?.geometry.getIndex();
  expect(indices).not.toBeNull();
  for (let index = 0; index < indices!.count; index++) indices!.setX(index, 0);
  expect(() => extractTrackMechanics(gltf, "village_R14"))
    .toThrow("Incomplete mechanic range village_R14/105/0: 0/23 triangles");
});

test("mechanic extraction rejects a degenerate direction-jump range instead of uploading the remainder", async () => {
  const gltf = await loadTrackGltfUncached("world_I03");
  const geometry = extractTrackMechanics(gltf, "world_I03", { directionJump: true });
  expect(geometry.count).toBe(6);
  expect(geometry.skipped).toBe(0);
  let jumpMesh: Mesh | undefined;
  gltf.scene.traverse((object) => {
    if (object instanceof Mesh &&
        gltf.parser.associations.get(object)?.meshes === 141) {
      jumpMesh = object;
    }
  });
  const indices = jumpMesh?.geometry.getIndex();
  expect(indices).not.toBeNull();
  for (let index = 0; index < 6; index++) indices!.setX(index, 0);
  expect(() => extractTrackMechanics(gltf, "world_I03", { directionJump: true }))
    .toThrow("Incomplete direction-jump range world_I03/141/0: 0/2 non-degenerate triangles");
});

for (const trackId of ["beach_I03", "beach_R01", "beach_R02", "beach_R03", "village_R14"]) {
  test(`real ${trackId} bcharge ranges bind to published scene meshes`, async () => {
    const gltf = await loadTrackGltfUncached(trackId);
    const geometry = extractTrackMechanics(gltf, trackId);
    expect(geometry.count).toBeGreaterThan(0);
    expect(geometry.skipped).toBe(0);
    expect(Array.from(geometry.kinds).every((kind) => kind === 1)).toBe(true);
    expect(Array.from(geometry.params).every((value) => value === 0)).toBe(true);
  });
}

test("WASM direction-jump cooldown holds in flight and drains after landing", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(plane(400));
  race.loadRoute({
    points: [
      { p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], s: 0, curvature: 0 },
      { p: [0, 0, 1000], f: [0, 0, 1], u: [0, 1, 0], s: 1000, curvature: 0 },
    ],
    length: 1000,
    halfWidth: 100,
  });
  race.loadMechanics({
    vertices: new Float32Array([-5, 0, -5, 5, 0, -5, 5, 0, 5]),
    normals: new Float32Array([0, 1, 0]),
    kinds: new Int32Array([2]),
    params: new Float32Array([0, 80, 82]),
    count: 1,
    skipped: 0,
  });
  race.setPose(0, 0, 0, 0);
  race.stepSubstep({ throttle: 1 });
  expect(race.readState().grounded).toBe(false);
  expect(race.readState().verticalSpeed).toBeCloseTo(82, 4);
  expect(race.mechanicState().directionJumpCooldown).toBeCloseTo(0.3, 5);
  for (let step = 0; step < 100; step++) race.stepSubstep({ throttle: 0 });
  expect(race.readState().grounded).toBe(false);
  expect(race.mechanicState().directionJumpCooldown).toBeCloseTo(0.3, 5);
  let landed = false;
  for (let step = 0; step < 2_000; step++) {
    race.stepSubstep({ throttle: 0 });
    if (race.readState().grounded) {
      landed = true;
      break;
    }
  }
  expect(landed).toBe(true);
  expect(race.mechanicState().directionJumpCooldown).toBeGreaterThan(0);
  for (let step = 0; step < 160; step++) race.stepSubstep({ throttle: 0 });
  expect(race.mechanicState().directionJumpCooldown).toBe(0);
  expect(race.readState().collisionCount).toBe(0);
  expect(race.readState().resetCount).toBe(0);
});

test("real village_R14 bcharge pad triggers WASM boost and a measured speed delta", async () => {
  const { route, collision, geometry, pose } = await realMechanicPose(
    "village_R14",
    1,
    false,
  );
  expect(geometry.count).toBeGreaterThan(0);

  async function run(useMechanics: boolean) {
    const race = await core();
    race.configure(tuning, 1);
    race.loadTrack(collision.coreGeometry());
    race.loadRoute({
      points: route.points,
      length: route.length,
      halfWidth: route.halfWidth,
    });
    if (useMechanics) race.loadMechanics(geometry);
    race.setRouteHint(pose.hint);
    race.setPose(pose.x, pose.ground, pose.z, pose.yaw);
    race.primeThrottleHeld(true);
    let activeState = null as ReturnType<Gf3044RaceCoreRuntime["readState"]> | null;
    for (let step = 0; step < 1_000; step++) {
      race.stepSubstep({ throttle: 1 });
      if (step === 499) activeState = race.readState();
    }
    return {
      state: race.readState(),
      activeState,
      stats: race.stats(),
      events: race.drainEvents(),
    };
  }

  const baseline = await run(false);
  const boosted = await run(true);
  expect(baseline.stats.mechanicTriangles).toBe(0);
  expect(baseline.state.boostCount).toBe(0);
  expect(boosted.stats.mechanicTriangles).toBe(geometry.count);
  expect(boosted.stats.mechanicStatus & 0x1).toBe(0x1);
  expect(boosted.stats.mechanicBoostTriggers).toBeGreaterThan(0);
  expect(boosted.activeState?.boostKind).toBe(4);
  expect(boosted.state.boostKind).toBe(0);
  expect(boosted.state.boostRemaining).toBe(0);
  expect(boosted.state.boostCount).toBe(1);
  expect(boosted.state.forwardSpeed).toBeGreaterThan(baseline.state.forwardSpeed + 1);
  expect(boosted.events.filter((event) => event.type === 14)).toHaveLength(1);
  expect(baseline.state.collisionCount).toBe(0);
  expect(boosted.state.collisionCount).toBe(0);
});

test("real world_I03 direction jump assigns WASM velocity and leaves the ground", async () => {
  const { route, collision, geometry, pose } = await realMechanicPose(
    "world_I03",
    2,
    true,
    [0, 128, 110],
  );
  expect(geometry.count).toBe(6);

  async function run(useMechanics: boolean) {
    const race = await core();
    race.configure(tuning, 1);
    race.loadTrack(collision.coreGeometry());
    race.loadRoute({
      points: route.points,
      length: route.length,
      halfWidth: route.halfWidth,
    });
    if (useMechanics) race.loadMechanics(geometry);
    race.setRouteHint(pose.hint);
    race.setPose(pose.x, pose.ground, pose.z, pose.yaw);
    race.stepSubstep({ throttle: 0 });
    const state = race.readState();
    if (useMechanics) {
      for (let step = 0; step < 300; step++) race.stepSubstep({ throttle: 0 });
    }
    const exitState = race.readState();
    return {
      state,
      exitState,
      stats: race.stats(),
      events: race.drainEvents(),
    };
  }

  const baseline = await run(false);
  const jumped = await run(true);
  expect(baseline.state.grounded).toBe(true);
  expect(Math.abs(baseline.state.verticalSpeed)).toBeLessThan(1);
  expect(jumped.state.grounded).toBe(false);
  expect(jumped.state.verticalSpeed).toBeGreaterThan(50);
  expect(jumped.exitState.grounded).toBe(false);
  expect(jumped.exitState.verticalSpeed).toBeLessThan(jumped.state.verticalSpeed);
  expect(jumped.stats.mechanicDirectionJumpTriggers).toBe(1);
  expect(jumped.stats.mechanicDirectionJumpCooldown).toBeCloseTo(0.3, 5);
  expect(jumped.events.some((event) => event.type === 15)).toBe(true);
  expect(jumped.exitState.collisionCount).toBe(0);
  expect(jumped.exitState.resetCount).toBe(0);
  expect(baseline.state.collisionCount).toBe(0);
  expect(jumped.state.collisionCount).toBe(0);
});

test("setPose reacquires a distant route point and maps pure yaw to the body Y axis", async () => {
  const race = await core();
  const route = circleRoute();
  race.configure(tuning, 1);
  race.loadTrack(plane(200));
  race.loadRoute(route);
  const yaw = -1.56506017;
  race.setPose(0, 0, 60, yaw, 20);
  const start = race.readState();
  expect(race.readRace().routeIndex).toBe(0);
  expect(Math.abs(start.quatX)).toBeLessThan(1e-6);
  expect(Math.abs(start.quatZ)).toBeLessThan(1e-6);
  expect(start.quatY).toBeCloseTo(Math.sin(yaw / 2), 4);
  expect(start.quatW).toBeCloseTo(Math.cos(yaw / 2), 4);
  expect(1 - 2 * (start.quatX * start.quatX + start.quatZ * start.quatZ))
    .toBeGreaterThan(0.9999);

  // Leave the old hint at index 0. Index 60 is farther than the ±48 local
  // window, so only a global reacquisition can report the correct progress.
  const far = route.points[60];
  race.setPose(
    far.p[0],
    0,
    far.p[2],
    Math.atan2(far.f[0], far.f[2]),
    20,
  );
  const reacquired = race.readRace();
  expect(reacquired.routeIndex).toBeGreaterThanOrEqual(58);
  expect(reacquired.routeIndex).toBeLessThanOrEqual(62);
  for (let step = 0; step < 20; step++) {
    race.stepSubstep({ throttle: 1 });
  }
  const advanced = race.readRace();
  expect(advanced.respawnCount).toBe(0);
  expect(advanced.routeIndex).toBeGreaterThanOrEqual(58);
  expect(advanced.progress).toBeGreaterThan(340);
  expect(advanced.progress).toBeLessThan(370);
});

test("setPose clears stale support history after a high deck", async () => {
  const race = await core();
  race.configure(tuning, 1);
  race.loadTrack(mergeGeometry(plane(200, 0), plane(5, 10)));
  race.setPose(0, 10, 0, 0, 20);
  for (let step = 0; step < 20; step++) {
    race.stepSubstep({});
  }
  expect(race.readState().y).toBeGreaterThan(9.5);

  // Far from the high deck the stale support surface would look like a huge
  // negative road step and produce a false crest launch on the next substep.
  race.setPose(100, 0, 100, 2.4, 30);
  const reset = race.readState();
  expect(reset.grounded).toBe(true);
  expect(Math.abs(reset.y)).toBeLessThan(0.05);
  expect(reset.roll).toBe(0);
  expect(reset.pitch).toBe(0);
  expect(1 - 2 * (reset.quatX * reset.quatX + reset.quatZ * reset.quatZ))
    .toBeGreaterThan(0.9999);
  expect(race.readRace().respawnCount).toBe(0);
  for (let step = 0; step < 50; step++) {
    race.stepSubstep({ throttle: 1 });
  }
  const settled = race.readState();
  expect(settled.grounded).toBe(true);
  expect(settled.y).toBeGreaterThan(-0.05);
  expect(settled.y).toBeLessThan(0.2);
  expect(settled.resetCount).toBe(0);
});

test("village double descent flies twice and keeps the chase camera level", async () => {
  const { race, frames, flights } = await runRampScenario({
    track: "village",
    speed: 56.5,
    exact: { x: 363.760894, y: 68.564201, z: -338.390374, yaw: -1.56506017 },
    expectedFlights: 2,
    maxSteps: 2600,
  });
  expect(flights).toHaveLength(2);
  expect(flights.every((flight) => flight.landing !== null)).toBe(true);
  const first = flights[0];
  const second = flights[1];
  const firstDuration = first.landing!.t - first.takeoff.t;
  const secondDuration = second.landing!.t - second.takeoff.t;
  expect(firstDuration).toBeGreaterThan(0.65);
  expect(firstDuration).toBeLessThan(0.85);
  expect(secondDuration).toBeGreaterThan(0.30);
  expect(secondDuration).toBeLessThan(0.45);
  expect(first.takeoff.y - first.landing!.y).toBeGreaterThan(12);
  expect(second.takeoff.y - second.landing!.y).toBeGreaterThan(3);
  expect(first.takeoff.s).toBeGreaterThan(3300);
  expect(first.landing!.s).toBeGreaterThan(3350);
  expect(second.takeoff.s).toBeGreaterThan(3420);
  expect(second.landing!.s).toBeGreaterThan(3440);

  for (const flight of flights) {
    const air = airFrames(frames, flight);
    expect(air.length).toBeGreaterThan(100);
    expect(maxAbs(air, (row) => row.roll)).toBeLessThan(2 / RAD_TO_DEG);
    expect(maxAbs(air, (row) => row.pitch)).toBeLessThan(35 / RAD_TO_DEG);
    expect(Math.min(...air.map((row) => row.upY))).toBeGreaterThan(0.85);
    expect(air.every((row) => !row.driftPose)).toBe(true);

    const landing = flight.landing!;
    const post = postLandingFrames(frames, flight);
    const first200 = post.filter((row) => row.t - landing.t <= 0.2 + 1e-6);
    expect(first200.length).toBeGreaterThan(80);
    expect(maxAbs(first200, (row) => row.camTravelRel)).toBeLessThan(2 / RAD_TO_DEG);
    expect(maxAbs(first200, (row) => row.camRoll)).toBeLessThan(1 / RAD_TO_DEG);
    expect(landing.camPitch).toBeLessThan(-5 / RAD_TO_DEG);
    expect(landing.camPitch).toBeGreaterThan(-40 / RAD_TO_DEG);
    expect(settleTime(post, landing, (row) =>
      Math.abs(row.camTravelRel) < 2 / RAD_TO_DEG &&
      Math.abs(row.camRoll) < 1 / RAD_TO_DEG)).toBe(0);
  }
  expect(race.readRace().respawnCount).toBe(0);
});

test("desert drift flight holds bank, lands without spin and settles the camera", async () => {
  const { race, frames, flights } = await runRampScenario({
    track: "desert",
    speed: 60,
    startS: 1730,
    driftStart: 1772,
    steer: -0.22,
    expectedFlights: 1,
    maxSteps: 3000,
    brakeAfterLanding: true,
  });
  expect(flights).toHaveLength(1);
  const flight = flights[0];
  expect(flight.landing).not.toBeNull();
  const duration = flight.landing!.t - flight.takeoff.t;
  expect(duration).toBeGreaterThan(1.1);
  expect(duration).toBeLessThan(1.4);
  expect(flight.takeoff.y - flight.landing!.y).toBeGreaterThan(20);
  expect(flight.takeoff.s).toBeGreaterThan(1780);
  expect(flight.landing!.s).toBeGreaterThan(1880);
  expect(flight.takeoff.driftPose).toBe(true);
  expect(flight.landing!.driftPose).toBe(true);

  const air = airFrames(frames, flight);
  expect(air.length).toBeGreaterThan(500);
  expect(maxAbs(air, (row) => row.roll)).toBeGreaterThan(2 / RAD_TO_DEG);
  expect(maxAbs(air, (row) => row.roll)).toBeLessThan(8 / RAD_TO_DEG);
  expect(maxAbs(air, (row) => row.pitch)).toBeLessThan(35 / RAD_TO_DEG);
  expect(maxAbs(air, (row) => row.yawRate)).toBeGreaterThan(60 / RAD_TO_DEG);
  expect(maxAbs(air, (row) => row.yawRate)).toBeLessThan(150 / RAD_TO_DEG);
  expect(Math.min(...air.map((row) => row.upY))).toBeGreaterThan(0.82);
  expect(Math.abs(flight.landing!.roll)).toBeLessThan(2 / RAD_TO_DEG);
  expect(Math.abs(flight.landing!.yawRate)).toBeLessThan(5 / RAD_TO_DEG);

  const landing = flight.landing!;
  const post = postLandingFrames(frames, flight);
  expect(post.every((row) => !row.drifting)).toBe(true);
  const poseClear = post.find((row) => row.t > landing.t && !row.driftPose);
  expect(poseClear).toBeDefined();
  const poseClearTime = poseClear!.t - landing.t;
  expect(poseClearTime).toBeGreaterThan(0.40);
  expect(poseClearTime).toBeLessThan(0.50);

  const first200 = post.filter((row) => row.t - landing.t <= 0.2 + 1e-6);
  expect(first200.length).toBeGreaterThan(80);
  expect(maxAbs(first200, (row) => row.camTravelRel)).toBeLessThan(2 / RAD_TO_DEG);
  expect(maxAbs(first200, (row) => row.camRoll)).toBeLessThan(1 / RAD_TO_DEG);
  expect(landing.camPitch).toBeLessThan(-5 / RAD_TO_DEG);
  expect(landing.camPitch).toBeGreaterThan(-40 / RAD_TO_DEG);
  expect(post.length).toBeGreaterThan(900);
  expect(post.at(-1)!.t - landing.t).toBeGreaterThan(1.99);
  expect(maxAbs(post, (row) => row.camTravelRel)).toBeLessThan(5 / RAD_TO_DEG);
  expect(maxAbs(post, (row) => row.camRoll)).toBeLessThan(1 / RAD_TO_DEG);
  expect(settleTime(post, landing, (row) =>
    Math.abs(row.camTravelRel) < 2 / RAD_TO_DEG &&
    Math.abs(row.camRoll) < 1 / RAD_TO_DEG)).toBe(0);
  expect(race.readState().collisionCount).toBe(0);
  expect(race.readRace().respawnCount).toBe(0);
});

let server: ViteDevServer;

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-race-core", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  console.log(`[gf3044-race-core] Vite listening at ${server.resolvedUrls!.local[0]}`);
});

test.afterAll(async () => {
  await server?.close();
});

async function launch(page: Page, query: string, trackId?: string) {
  const wasm: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("gf3044-race-core") && request.url().endsWith(".wasm")) {
      wasm.push(request.url());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
    if (message.type() === "warning") warnings.push(message.text());
  });
  await page.addInitScript((counter) => {
    const target = window as any;
    target.__raceCoreInstantiations = counter;
    const instantiate = WebAssembly.instantiate.bind(WebAssembly);
    WebAssembly.instantiate = async (...args: Parameters<typeof WebAssembly.instantiate>) => {
      const result = await instantiate(...args);
      const exports = result.instance?.exports ?? (result as WebAssembly.Instance).exports;
      if (exports?.gf3044RaceAbiVersion) counter.count++;
      return result;
    };
  }, { count: 0 });
  if (trackId) {
    await page.addInitScript((id) => {
      localStorage.setItem("kart-rider-remake.menu-track.v1", id);
    }, trackId);
  }
  await page.goto(server.resolvedUrls!.local[0] + query);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing", null, {
    timeout: 30_000,
  });
  return { wasm, errors, warnings };
}

type RaceCoreFaultKind =
  | "owner"
  | "camera-position-nan"
  | "quat-infinity"
  | "quat-nan"
  | "camera-basis-zero"
  | "camera-fov-invalid"
  | "step-throw";

const faultExpectedReason: Record<RaceCoreFaultKind, string> = {
  owner: "camera-owner",
  "camera-position-nan": "camera-finite",
  "quat-infinity": "state-finite",
  "quat-nan": "state-finite",
  "camera-basis-zero": "camera-basis",
  "camera-fov-invalid": "camera-fov",
  "step-throw": "step-exception",
};

async function installRaceCoreFaultProbe(page: Page) {
  await page.addInitScript(() => {
    const probe = (window as any).__raceCoreFaultProbe = {
      pending: null as string | null,
      injections: [] as Array<{ fault: string; at: number; serial: number }>,
    };
    const instantiate = WebAssembly.instantiate.bind(WebAssembly);
    WebAssembly.instantiate = async (...args: Parameters<typeof WebAssembly.instantiate>) => {
      const result = await instantiate(...args);
      const real = result.instance?.exports ?? (result as WebAssembly.Instance).exports;
      if (!real?.gf3044RaceAbiVersion) return result;
      const exports = { ...real };
      exports.gf3044RaceStepFrame = (...stepArgs: number[]) => {
        const fault = probe.pending as string | null;
        if (fault === "step-throw") {
          probe.pending = null;
          probe.injections.push({
            fault,
            at: performance.now(),
            serial: (window as any).kartGame?.cameraTrace?.().at(-1)?.serial ?? -1,
          });
          throw new Error("runtime race-core module failure");
        }
        const count = real.gf3044RaceStepFrame(...stepArgs);
        if (fault) {
          const view = new DataView(real.memory.buffer);
          const stateOffset = real.gf3044RaceStateOffset();
          const cameraOffset = real.gf3044RaceCameraOffset();
          if (fault === "owner") view.setInt32(cameraOffset + 44, 0, true);
          if (fault === "bad-gate") {
            const raceOffset = real.gf3044RaceRaceStateOffset();
            view.setInt32(raceOffset + 8, 0, true);
            view.setFloat32(raceOffset + 24, 0, true);
            view.setFloat32(raceOffset + 36, 0, true);
            view.setFloat32(raceOffset + 44, NaN, true);
          }
          if (fault === "camera-position-nan") {
            view.setFloat32(cameraOffset, NaN, true);
          }
          if (fault === "quat-infinity") {
            view.setFloat32(stateOffset + 68, Infinity, true);
          }
          if (fault === "quat-nan") {
            view.setFloat32(stateOffset + 72, NaN, true);
          }
          if (fault === "camera-basis-zero") {
            view.setFloat32(cameraOffset + 24, 0, true);
            view.setFloat32(cameraOffset + 28, 0, true);
            view.setFloat32(cameraOffset + 32, 0, true);
          }
          if (fault === "camera-fov-invalid") {
            view.setFloat32(cameraOffset + 36, 200, true);
          }
          probe.pending = null;
          probe.injections.push({
            fault,
            at: performance.now(),
            serial: (window as any).kartGame?.cameraTrace?.().at(-1)?.serial ?? -1,
          });
        }
        return count;
      };
      return { module: result.module, instance: { exports } };
    };
  });
}

async function injectRaceCoreFaultDuringDrift(
  page: Page,
  fault: RaceCoreFaultKind,
) {
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 90, null, {
    timeout: 15_000,
  });
  await page.keyboard.down("KeyA");
  await page.keyboard.down("ShiftLeft");
  await page.waitForFunction(() =>
    (window as any).kartGame.gf3044RaceCoreSnapshot()?.vehicle.drifting === true,
  null, { timeout: 5_000 });
  await page.evaluate((kind) => {
    (window as any).__raceCoreFaultProbe.pending = kind;
  }, fault);
  await page.waitForFunction(() =>
    (window as any).__raceCoreFaultProbe.injections.length > 0,
  null, { timeout: 5_000 });
  const injectionSerial = await page.evaluate(() =>
    (window as any).__raceCoreFaultProbe.injections.at(-1).serial as number);
  await page.waitForFunction((serial) =>
    (window as any).kartGame.cameraTrace().at(-1)?.serial > serial,
  injectionSerial, { timeout: 5_000 });
  await page.waitForTimeout(250);
  const result = await page.evaluate((serial) => {
    const game = (window as any).kartGame;
    return {
      fault: game.gf3044RaceCoreFault(),
      stats: game.gf3044RaceCoreStats(),
      core: game.gf3044RaceCoreSnapshot(),
      snapshot: game.snapshot(),
      internalVehicle: (window as any).__kartDebug?.game?.vehicle?.state ?? null,
      rows: game.cameraTrace().filter((row: any) => row.serial > serial),
      injections: (window as any).__raceCoreFaultProbe.injections,
    };
  }, injectionSerial);
  return { ...result, beforeSerial: injectionSerial };
}

function expectFiniteCameraRows(rows: any[]) {
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.position.every(Number.isFinite)).toBe(true);
    expect(row.quaternion.every(Number.isFinite)).toBe(true);
    expect(Number.isFinite(row.fov)).toBe(true);
  }
}

const faultCases: RaceCoreFaultKind[] = [
  "owner",
  "camera-position-nan",
  "quat-infinity",
  "quat-nan",
  "camera-basis-zero",
  "camera-fov-invalid",
];

for (const fault of faultCases) {
  test(`F5 commits a finite TS frame when the race core emits ${fault}`, async ({ page }) => {
    test.setTimeout(90_000);
    await installRaceCoreFaultProbe(page);
    const { errors } = await launch(page, racing);
    const result = await injectRaceCoreFaultDuringDrift(page, fault);
    const first = result.rows[0];
    expect(result.fault).toBe(faultExpectedReason[fault]);
    expect(first.owner).not.toBe("race-core-wasm");
    expect(["chase-ts", "chase-ts-fallback"]).toContain(first.owner);
    expect(result.rows.every((row: any) => row.owner !== "race-core-wasm")).toBe(true);
    expectFiniteCameraRows(result.rows);
    expect(result.stats).toBeNull();
    expect(result.core).toBeNull();
    expect(result.snapshot.cameraOwner).not.toBe("race-core-wasm");
    for (const issue of [result.snapshot.x, result.snapshot.y, result.snapshot.z,
      result.snapshot.yaw, result.snapshot.lateralSpeed, result.snapshot.lapProgress]) {
      expect(Number.isFinite(issue)).toBe(true);
    }
    expect(["none", "trigger", "active", "decay"]).toContain(result.snapshot.driftPhase);
    expect(result.internalVehicle).not.toBeNull();
    expect(typeof result.internalVehicle.driftPose).toBe("boolean");
    expect(typeof result.internalVehicle.drifting).toBe("boolean");
    expect(errors).toEqual([]);

    await page.keyboard.up("ShiftLeft");
    await page.keyboard.up("KeyA");
    await page.keyboard.up("KeyW");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().drifting === false, null, {
      timeout: 5_000,
    });
  });
}

test("a runtime bad race-core step falls back immediately and a later race re-enables WASM", async ({ page }) => {
  test.setTimeout(120_000);
  await installRaceCoreFaultProbe(page);
  const { errors } = await launch(page, racing);
  const first = await injectRaceCoreFaultDuringDrift(page, "step-throw");
  expect(first.fault).toBe("step-exception");
  expect(first.rows[0].owner).not.toBe("race-core-wasm");
  expectFiniteCameraRows(first.rows);
  expect(first.stats).toBeNull();
  expect(first.core).toBeNull();
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.up("KeyA");
  await page.keyboard.up("KeyW");

  await page.evaluate(() => (window as any).kartGame.quit());
  await page.waitForFunction(() =>
    (window as any).kartGame.snapshot().phase === "menu");
  await page.keyboard.press("F5");
  await page.waitForFunction(() =>
    (window as any).kartGame.snapshot().phase === "racing", null,
  { timeout: 30_000 });
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => {
    const game = (window as any).kartGame;
    return game.gf3044RaceCoreStats()?.substeps > 20 &&
      game.cameraTrace().at(-1)?.owner === "race-core-wasm";
  }, null, { timeout: 30_000 });
  const recovered = await page.evaluate(() => {
    const game = (window as any).kartGame;
    return {
      fault: game.gf3044RaceCoreFault(),
      stats: game.gf3044RaceCoreStats(),
      camera: game.cameraTrace().at(-1),
    };
  });
  expect(recovered.fault).toBeNull();
  expect(recovered.stats?.substeps).toBeGreaterThan(20);
  expect(recovered.camera?.owner).toBe("race-core-wasm");
  expect(errors).toEqual([]);
  await page.keyboard.up("KeyW");
});

test("browser F5 installs the race core and moves the vehicle through WASM", async ({ page }) => {
  test.setTimeout(90_000);
  const { wasm, errors } = await launch(page, racing);
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => {
    const stats = (window as any).kartGame.gf3044RaceCoreStats();
    return stats && stats.substeps > 20 && (window as any).kartGame.snapshot().speedKmh > 1;
  }, null, { timeout: 30_000 });
  const result = await page.evaluate(() => {
    const debug = (window as any).kartGame;
    return {
      stats: debug.gf3044RaceCoreStats(),
      snapshot: debug.gf3044RaceCoreSnapshot(),
      camera: debug.cameraTrace().at(-1),
      phase: debug.snapshot().phase,
      speed: debug.snapshot().speedKmh,
      instantiations: (window as any).__raceCoreInstantiations.count,
    };
  });
  expect(errors).toEqual([]);
  expect(wasm).toHaveLength(1);
  expect(result.instantiations).toBe(1);
  expect(result.phase).toBe("racing");
  expect(result.speed).toBeGreaterThan(1);
  expect(result.stats).toMatchObject({
    abiVersion: 1,
    trackTriangles: expect.any(Number),
    routePoints: expect.any(Number),
  });
  expect(result.stats.trackTriangles).toBeGreaterThan(100);
  expect(result.stats.routePoints).toBeGreaterThan(100);
  expect(result.snapshot.vehicle.step).toBeGreaterThan(20);
  expect(result.snapshot.vehicle.grounded).toBe(true);
  expect(result.snapshot.camera.initialized).toBe(true);
  expect(result.snapshot.camera.owner).toBe(1);
  expect(result.camera.owner).toBe("race-core-wasm");
});

test("F5 preserves a tap inside a stalled frame and caps the whole frame once", async ({ page }) => {
  const { errors } = await launch(page, racing, "village");
  await page.evaluate(() => {
    const { game } = (window as any).__kartDebug;
    cancelAnimationFrame(game.animationFrame);
    game.resetRacingClock(false, true);
  });
  await page.keyboard.press("ArrowUp");
  const result = await page.evaluate(() => {
    const { game } = (window as any).__kartDebug;
    const core = game.vehicle.raceCore;
    const [down, up] = game.input.changes;
    const start = down.at - 151;
    const before = core.readState().step;
    const tick = (ms: number) => {
      game.frame(start + ms);
      cancelAnimationFrame(game.animationFrame);
      const { step, throttle } = core.readState();
      return { steps: step - before, throttle };
    };
    game.lastFrame = start;
    const beforeTap = tick(152);
    const tap = tick(154);
    const released = tick(800);
    const after = tick(802);
    return {
      beforeTap, tap, released, after, duration: up.at - down.at,
      instances: (window as any).__raceCoreInstantiations.count,
      active: game.vehicle.raceCoreActive,
    };
  });
  console.log("F5_CLOCK", JSON.stringify(result));
  expect(errors).toEqual([]);
  expect(result).toMatchObject({
    instances: 1, active: true,
    beforeTap: { steps: 76, throttle: 0 },
    tap: { steps: 77, throttle: 1 },
    released: { steps: 327, throttle: 0 },
    after: { steps: 328, throttle: 0 },
  });
});

for (const fault of ["step-throw", "bad-gate"] as const) {
  test(`F5 hands the committed village gate to TS at 96% after ${fault}`, async ({ page }) => {
    await installRaceCoreFaultProbe(page);
    const { errors } = await launch(page, racing, "village");
    const result = await page.evaluate(({ fault, storageKey }) => {
      const { game } = (window as any).__kartDebug;
      const { vehicle, world: { route } } = game;
      cancelAnimationFrame(game.animationFrame);
      game.resetRacingClock(false, true);
      const tick = (ms = 16) => {
        game.frame(game.lastFrame + ms);
        cancelAnimationFrame(game.animationFrame);
        return {
          lap: game.currentLap, armed: game.lapArmed, progress: game.previousProgress / route.length,
          start: game.lapStartTime, best: game.bestLap, time: vehicle.state.time, phase: game.phase,
        };
      };
      const visit = (fraction: number) => {
        const index = route.points.findIndex((point: RoutePoint) => point.s >= route.length * fraction);
        const point = route.points[index];
        game.routeHint = index;
        vehicle.raceCore?.setRouteHint(index);
        vehicle.resetPose(...point.p, Math.atan2(point.f[0], point.f[2]));
        return tick();
      };
      tick(250);
      const approach = () => [0.25, 0.48, 0.7, 0.96].map(visit);
      if (fault === "bad-gate") {
        approach();
        visit(0.02);
      }
      const checkpoints = approach();
      const lastGood = vehicle.raceCore.readRace();
      (window as any).__raceCoreFaultProbe.pending = fault;
      const fallback = tick();
      const crossing = visit(0.02);
      const reverse = fault === "step-throw" ? [0.25, 0.02, 0.96, 0.02].map(visit) : [];
      return {
        checkpoints, fallback, crossing, reverse,
        active: vehicle.raceCoreActive, reason: vehicle.raceCoreFaultReason,
        armed: lastGood.lapArmed, progress: lastGood.progress / route.length,
        start: lastGood.lapStart, best: lastGood.bestLap,
        records: Object.values(JSON.parse(localStorage.getItem(storageKey) ?? "{}")),
      };
    }, { fault, storageKey: PRACTICE_RECORDS_KEY });
    console.log("F5_GATE_HANDOFF", JSON.stringify({ fault, ...result }));
    expect(errors).toEqual([]);
    expect(result.active).toBe(false);
    expect(result.reason).toBe(fault === "step-throw" ? "step-exception" : "race-finite");
    expect(result.armed).toBe(true);
    expect(result.progress).toBeCloseTo(0.96, 2);
    expect(result.checkpoints.every((checkpoint) => checkpoint.armed)).toBe(true);
    expect(result.checkpoints.at(-1)!.progress).toBe(result.progress);
    expect(result.fallback).toMatchObject({ armed: true, start: result.start, phase: "racing" });
    expect(result.fallback.progress).toBeCloseTo(result.progress, 5);
    if (fault === "step-throw") {
      expect(result.crossing).toMatchObject({ lap: 1, armed: false, phase: "racing" });
      expect(result.reverse.map(({ armed }) => armed)).toEqual([true, true, false, false]);
      expect(result.reverse.every(({ lap }) => lap === 1)).toBe(true);
      expect(result.records).toEqual([]);
    } else {
      expect(result.start).toBeGreaterThan(0.25);
      expect(result.fallback.best).toBeCloseTo(result.best, 6);
      expect(result.crossing).toMatchObject({ lap: 2, armed: false, phase: "finished" });
      const secondLap = result.crossing.time - result.start;
      expect(secondLap).toBeLessThan(result.best);
      expect(result.records).toEqual([expect.objectContaining({
        runs: 1, bestLap: Math.round(secondLap * 1000),
        bestTime: Math.round(result.crossing.time * 1000),
      })]);
    }
  });
}

test("F5 saves the WASM crossing time even when the render frame continues", async ({ page }) => {
  const { errors } = await launch(page, racing, "village");
  const result = await page.evaluate((storageKey) => {
    const { game } = (window as any).__kartDebug;
    const core = game.vehicle.raceCore;
    const frame = { ...game.vehicle.state, time: Math.fround(273.922) };
    const crossing = {
      ...core.readRace(), lap: game.lapRule.laps, finished: true, finishCount: 1,
      lastLap: Math.fround(209.916), bestLap: Math.fround(64.002),
      lapStart: Math.fround(273.918), finishTime: Math.fround(273.918),
    };
    const readFrame = core.readFrame;
    const sample = readFrame.call(core);
    core.readFrame = () => ({
      ...sample, state: { ...sample.state, step: 136961, time: frame.time }, race: crossing,
    });
    try {
      game.updateRace(frame, 0.016);
    } finally {
      core.readFrame = readFrame;
    }
    return {
      snapshot: (window as any).kartGame.snapshot(),
      records: Object.values(JSON.parse(localStorage.getItem(storageKey) ?? "{}")),
    };
  }, PRACTICE_RECORDS_KEY);
  expect(errors).toEqual([]);
  expect(result.snapshot).toMatchObject({ phase: "finished", time: 273.918 });
  expect(result.records).toEqual([expect.objectContaining({ bestTime: 273918, bestLap: 64002 })]);
});

test("F5 records the first crossing substep on a controlled village route and returns to the room", async ({ page }) => {
  test.setTimeout(60_000);
  const { errors } = await launch(page, racing, "village");
  const result = await page.evaluate((storageKey) => {
    const { game } = (window as any).__kartDebug;
    const { route } = game.world;
    const core = game.vehicle.raceCore;
    game.resetRacingClock(false, true);
    const crossings: number[] = [];
    for (let lap = 0; lap < game.lapRule.laps; lap++) {
      for (const fraction of [0.3, 0.6, 0.85, 0.01]) {
        const index = route.points.findIndex((point: RoutePoint) => point.s >= route.length * fraction);
        const point = route.points[index];
        core.setRouteHint(index);
        core.setPose(...point.p, Math.atan2(point.f[0], point.f[2]));
        if (fraction === 0.01) crossings.push((core.readState().step + 1) * 2);
        cancelAnimationFrame(game.animationFrame);
        game.frame(game.lastFrame + 50);
      }
    }
    return {
      crossings, finishCount: core.readRace().finishCount,
      endMs: core.readState().step * 2,
      resultMs: game.finishPlayback?.result.totalTime,
      records: Object.values(JSON.parse(localStorage.getItem(storageKey) ?? "{}")),
    };
  }, PRACTICE_RECORDS_KEY);
  console.log("F5_CROSSING", JSON.stringify(result));
  const finish = result.crossings.at(-1)!;
  const laps = result.crossings.map((ms, index) => ms - (result.crossings[index - 1] ?? 0));
  expect(result.finishCount).toBe(1);
  expect(result.endMs - finish).toBe(48);
  expect(result.resultMs).toBe(finish);
  expect(result.records).toEqual([expect.objectContaining({
    runs: 1, bestTime: finish, bestLap: Math.min(...laps),
  })]);
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "menu");
  await expect(page.locator('[data-screen="room"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test("browser F5 uploads authored village_R14 boost pads into the race core", async ({ page }) => {
  test.setTimeout(90_000);
  const { errors } = await launch(page, racing, "village_R14");
  await page.waitForFunction(() => {
    const mechanics = (window as any).kartGame.gf3044RaceCoreMechanics();
    return mechanics && mechanics.triangles > 0;
  }, null, { timeout: 30_000 });
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => {
    const debug = (window as any).kartGame;
    return {
      track: debug.snapshot().track,
      mechanics: debug.gf3044RaceCoreMechanics(),
      stats: debug.gf3044RaceCoreStats(),
      state: debug.gf3044RaceCoreSnapshot().vehicle,
    };
  });
  expect(errors).toEqual([]);
  expect(result.track).toBe("village_R14");
  expect(result.mechanics.triangles).toBeGreaterThan(0);
  expect(result.mechanics.status & 0x1).toBe(0x1);
  expect(result.stats.mechanicTriangles).toBe(result.mechanics.triangles);
  expect(result.state.collisionCount).toBe(0);
});

const directionJumpRacing = "?gf3044WasmRaceCore=1&gf3044DirectionJump=1";

async function launchWorldDirectionJump(page: Page, trackId = "world_I03") {
  const { wasm, errors, warnings } = await launch(page, directionJumpRacing, trackId);
  await page.waitForFunction(() => {
    const stats = (window as any).kartGame.gf3044RaceCoreStats();
    const mechanics = (window as any).kartGame.gf3044RaceCoreMechanics();
    return stats && mechanics && mechanics.triangles > 0;
  }, null, { timeout: 30_000 });
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => {
    const debug = (window as any).kartGame;
    return {
      track: debug.snapshot().track,
      mechanics: debug.gf3044RaceCoreMechanics(),
      stats: debug.gf3044RaceCoreStats(),
      camera: debug.cameraTrace().at(-1),
      speed: debug.snapshot().speedKmh,
    };
  });
  return { wasm, errors, warnings, result };
}

test("browser F5 uploads all six authored world_I03 direction-jump triangles", async ({ page }) => {
  test.setTimeout(90_000);
  const { wasm, errors, result } = await launchWorldDirectionJump(page);
  expect(errors).toEqual([]);
  expect(wasm).toHaveLength(1);
  expect(result.track).toBe("world_I03");
  expect(result.mechanics.triangles).toBe(6);
  expect(result.mechanics.status & 0x2).toBe(0x2);
  expect(result.stats.mechanicTriangles).toBe(6);
  expect(result.camera.owner).toBe("race-core-wasm");
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when world_I03 direction-jump indices are degenerate", async ({ page }) => {
  test.setTimeout(90_000);
  const gltfPath = join(process.cwd(), "public/assets/tracks/world_I03/track.gltf");
  const document = JSON.parse(readFileSync(gltfPath, "utf8"));
  const accessor = document.accessors[document.meshes[141].primitives[0].indices];
  const view = document.bufferViews[accessor.bufferView];
  const bytesPerIndex: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4 };
  const byteLength = bytesPerIndex[accessor.componentType] ?? 0;
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  expect(byteLength).toBeGreaterThan(0);
  let injections = 0;
  await page.route("**/world_I03/track.bin", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    expect(offset).toBeGreaterThan(0);
    expect(offset + 6 * byteLength).toBeLessThanOrEqual(body.length);
    body.fill(0, offset, offset + 6 * byteLength);
    injections += 1;
    await route.fulfill({ response, body });
  });
  const { wasm, errors, warnings } = await launch(page, directionJumpRacing, "world_I03");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    camera: (window as any).kartGame.cameraTrace().at(-1),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(injections).toBe(1);
  expect(errors).toEqual([]);
  expect(warnings.join("\n"))
    .toContain("Incomplete direction-jump range world_I03/141/0: 0/2 non-degenerate triangles");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.camera.owner).toBe("chase-ts");
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when an authored direction-jump range is shortened", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(directionJumpData) as any;
  payload.tracks.world_I03.ranges[0].count = 3;
  await page.route(/gf3044-direction-jump-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, directionJumpRacing, "world_I03");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    camera: (window as any).kartGame.cameraTrace().at(-1),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n"))
    .toContain("Incomplete direction-jump range group world_I03: 5/6 triangles");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.camera.owner).toBe("chase-ts");
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when an authored direction-jump range is missing", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(directionJumpData) as any;
  payload.tracks.world_I03.ranges.splice(0, 1);
  await page.route(/gf3044-direction-jump-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, directionJumpRacing, "world_I03");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    camera: (window as any).kartGame.cameraTrace().at(-1),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n"))
    .toContain("Incomplete direction-jump range group world_I03: 2/3 ranges");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.camera.owner).toBe("chase-ts");
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when a direction-jump source node is unconfirmed", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(directionJumpData) as any;
  payload.tracks.world_I03.ranges[0].gltfNode = 143;
  await page.route(/gf3044-direction-jump-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, directionJumpRacing, "world_I03");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    camera: (window as any).kartGame.cameraTrace().at(-1),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n"))
    .toContain("Unconfirmed direction-jump source node world_I03/141/0");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.camera.owner).toBe("chase-ts");
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when a mechanic range targets a missing mesh", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(boostPadData) as any;
  payload.tracks.village_R14.ranges = [
    {
      mesh: 999_999, first: 0, count: 3, surface: "bcharge",
      texture: "cement_00_Tinner_bcharge",
    },
  ];
  payload.tracks.village_R14.rangeCount = 1;
  payload.tracks.village_R14.triangleCount = 1;
  await page.route(/gf3044-boost-pad-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, racing, "village_R14");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n")).toContain("Mechanic mesh missing village_R14/999999");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when a boost range targets another published mesh", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(boostPadData) as any;
  const boostRange = payload.tracks.village_R14.ranges
    .find((range: { mesh: number }) => range.mesh === 105);
  boostRange.mesh = 106;
  await page.route(/gf3044-boost-pad-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, racing, "village_R14");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n")).toContain("Mechanic source mismatch village_R14/106/0");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when part of a boost range group is out of bounds", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(boostPadData) as any;
  payload.tracks.village_R14.ranges
    .find((range: { mesh: number; first: number }) => range.mesh === 112 && range.first === 12)
    .first = 30;
  await page.route(/gf3044-boost-pad-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, racing, "village_R14");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n")).toContain("Invalid mechanic range village_R14/112/30/24");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.speed).toBeGreaterThan(1);
});

test("browser F5 falls back to TS when an authored boost range is shortened", async ({ page }) => {
  test.setTimeout(90_000);
  const payload = structuredClone(boostPadData) as any;
  payload.tracks.village_R14.ranges
    .find((range: { mesh: number }) => range.mesh === 105)
    .count = 66;
  await page.route(/gf3044-boost-pad-ranges\.json/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `export default ${JSON.stringify(payload)};`,
  }));
  const { wasm, errors, warnings } = await launch(page, racing, "village_R14");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
    mechanics: (window as any).kartGame.gf3044RaceCoreMechanics(),
    speed: (window as any).kartGame.snapshot().speedKmh,
  }));
  expect(errors).toEqual([]);
  expect(warnings.join("\n"))
    .toContain("Incomplete boost range group village_R14: 34/35 triangles");
  expect(wasm).toHaveLength(1);
  expect(result.stats).toBeNull();
  expect(result.mechanics).toBeNull();
  expect(result.speed).toBeGreaterThan(1);
});

test("F5 entry keeps the WASM race core on village and desert", async ({ page }) => {
  test.setTimeout(120_000);
  const { errors } = await launch(page, racing);
  const checkTrack = async (track: string) => {
    await page.keyboard.down("KeyW");
    await page.waitForFunction(() => {
      const game = (window as any).kartGame;
      const stats = game.gf3044RaceCoreStats();
      return stats && stats.substeps > 20 && game.snapshot().speedKmh > 1;
    }, null, { timeout: 30_000 });
    const result = await page.evaluate(() => ({
      stats: (window as any).kartGame.gf3044RaceCoreStats(),
      camera: (window as any).kartGame.cameraTrace().at(-1),
      phase: (window as any).kartGame.snapshot().phase,
      track: (window as any).kartGame.snapshot().track,
    }));
    expect(result.phase).toBe("racing");
    expect(result.stats?.substeps).toBeGreaterThan(20);
    expect(result.camera?.owner).toBe("race-core-wasm");
    expect(result.track).toBe(track);
    await page.keyboard.up("KeyW");
  };

  await checkTrack("village");
  await page.evaluate(() => (window as any).kartGame.quit());
  await page.waitForFunction(() =>
    (window as any).kartGame.snapshot().phase === "menu");
  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill("desert");
  await page.locator('[data-track-id="desert"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.keyboard.press("F5");
  await page.waitForFunction(() =>
    (window as any).kartGame.snapshot().phase === "racing", null,
  { timeout: 30_000 });
  await checkTrack("desert");
  expect(errors).toEqual([]);
});

for (const query of ["", "?gf3044WasmRaceCore=0", "?gf3044WasmRaceCore=1&gf3044WasmPhysics=0"]) {
  test(`${query || "default"} F5 performs no race-core request or instantiation`, async ({ page }) => {
    test.setTimeout(90_000);
    const { wasm, errors } = await launch(page, query);
    await page.keyboard.down("KeyW");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
    const { stats, instantiations } = await page.evaluate(() => ({
      stats: (window as any).kartGame.gf3044RaceCoreStats(),
      instantiations: (window as any).__raceCoreInstantiations.count,
    }));
    expect(errors).toEqual([]);
    expect(stats).toBeNull();
    expect(wasm).toEqual([]);
    expect(instantiations).toBe(0);
  });
}

test("a corrupt race-core module leaves the TypeScript kernel in charge", async ({ page }) => {
  test.setTimeout(90_000);
  let raceCoreRequests = 0;
  await page.route(
    (url) => url.pathname.includes("gf3044-race-core") &&
      url.pathname.endsWith(".wasm") && url.search === "",
    async (route) => {
      if (route.request().resourceType() !== "fetch") {
        await route.fallback();
        return;
      }
      raceCoreRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/wasm",
        body: Buffer.from("not a wasm module"),
      });
    },
  );
  const { errors } = await launch(page, racing);
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const result = await page.evaluate(() => {
    const game = (window as any).kartGame;
    return {
      stats: game.gf3044RaceCoreStats(),
      snapshot: game.gf3044RaceCoreSnapshot(),
      camera: game.cameraTrace().at(-1),
      speed: game.snapshot().speedKmh,
      instantiations: (window as any).__raceCoreInstantiations.count,
    };
  });
  expect(errors).toEqual([]);
  expect(raceCoreRequests).toBeGreaterThanOrEqual(1);
  expect(result.instantiations).toBe(0);
  expect(result.stats).toBeNull();
  expect(result.snapshot).toBeNull();
  expect(result.speed).toBeGreaterThan(1);
  expect(result.camera?.owner).not.toBe("race-core-wasm");
});

test("the unified WASM kill switch disables the race core", async ({ page }) => {
  test.setTimeout(90_000);
  const { wasm, errors } = await launch(page, "?gf3044WasmRaceCore=1&gf3044Wasm=0");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
  const { stats } = await page.evaluate(() => ({
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
  }));
  expect(errors).toEqual([]);
  expect(stats).toBeNull();
  expect(wasm).toEqual([]);
});

test("the unified core owns the clock when the legacy frame-clock flag is also present", async ({ page }) => {
  test.setTimeout(90_000);
  const { errors } = await launch(
    page,
    "?gf3044WasmRaceCore=1&gf3044WasmFrameClock=1",
  );
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => {
    const stats = (window as any).kartGame.gf3044RaceCoreStats();
    return stats && stats.substeps > 20;
  });
  const { clock, stats } = await page.evaluate(() => ({
    clock: (window as any).kartGame.frameClock(),
    stats: (window as any).kartGame.gf3044RaceCoreStats(),
  }));
  expect(errors).toEqual([]);
  expect(clock.active).toBe(false);
  expect(clock.stats.frames).toBe(0);
  expect(stats.substeps).toBeGreaterThan(20);
});
