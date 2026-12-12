import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import {
  bindGf3044RaceCore,
  type Gf3044RaceCoreRuntime,
  type Gf3044RaceRoute,
  type Gf3044RaceTuning,
} from "../src/game/gf3044-race-core";
import type { CoreTrackGeometry } from "../src/game/track-collision";
import type { RoutePoint, Vec3 } from "../src/types";
import { loadTrack } from "./support/drift-course";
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

async function launch(page: Page, query: string) {
  const wasm: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("gf3044-race-core") && request.url().endsWith(".wasm")) {
      wasm.push(request.url());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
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
  await page.goto(server.resolvedUrls!.local[0] + query);
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing", null, {
    timeout: 30_000,
  });
  return { wasm, errors };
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
