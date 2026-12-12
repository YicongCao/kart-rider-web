import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import { Mesh, Scene } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { ViteDevServer } from "vite";
import {
  bindGf3044RaceCore,
  type Gf3044RaceCoreRuntime,
  type Gf3044RaceRoute,
  type Gf3044RaceTuning,
} from "../src/game/gf3044-race-core";
import type { CoreTrackGeometry } from "../src/game/track-collision";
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
  expect(race.drainEvents().some((event) => event.type === 9)).toBe(true);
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
  expect(airborne!.drifting).toBe(false);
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

let server: ViteDevServer;

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-race-core", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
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
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing", null, {
    timeout: 30_000,
  });
  return { wasm, errors, warnings };
}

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

test("default F5 performs no race-core request or instantiation", async ({ page }) => {
  test.setTimeout(90_000);
  const { wasm, errors } = await launch(page, "");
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
