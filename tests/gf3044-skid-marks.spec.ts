import { existsSync, readFileSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import { type BufferAttribute, Group, Vector3 } from "three";
import type { ViteDevServer } from "vite";
import {
  SkidMarks,
  SKID_MARK_TUNING,
  skidMarkEmissionWanted,
} from "../src/game/skid-marks";
import { startIsolatedViteServer } from "./support/isolated-vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

let server: ViteDevServer;
function baseUrl() { return server.resolvedUrls!.local[0]; }

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction((phase) => (window as any).kartGame.snapshot().phase === phase, phase);
}

async function chooseTrack(page: Page, track: string) {
  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill(track);
  await page.locator(`[data-track-id="${track}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
}

async function startPractice(page: Page, track: string, touch = false, reload = true) {
  if (reload) await page.goto(baseUrl() + "?trial=1");
  await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "menu");
  if (track !== "village") await chooseTrack(page, track);
  const start = page.locator('[data-menu-action="start"]');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (touch) await start.tap();
    else await page.keyboard.press("F5");
    try {
      await waitForPhase(page, "racing");
      return;
    } catch {
      // The launch may have been swallowed before the room was interactive.
    }
  }
  throw new Error(`practice race on ${track} never reached the racing phase`);
}

async function snapshot(page: Page) {
  return page.evaluate(() => (window as any).kartGame.snapshot());
}

interface CornerPlan {
  track: string;
  cornerIndex: number;
  cornerS: number;
  cornerX: number;
  cornerZ: number;
  progress: number;
  entryIndex: number;
  entrySpeed: number;
  /** 1 = turn left (ArrowLeft), -1 = turn right (ArrowRight). */
  direction: 1 | -1;
}

function wrapAngle(angle: number) {
  let value = angle % (Math.PI * 2);
  if (value > Math.PI) value -= Math.PI * 2;
  if (value < -Math.PI) value += Math.PI * 2;
  return value;
}

function cornerPlan(track: string): CornerPlan {
  const route = JSON.parse(
    readFileSync(new URL(`../public/assets/tracks/${track}/route.json`, import.meta.url), "utf8"),
  ) as { points: { s: number; p: [number, number, number]; f: [number, number, number]; curvature?: number }[] };
  const points = route.points;
  let best: { i: number; c: number; deg: number } | null = null;
  for (let i = 30; i < points.length - 60; i++) {
    const c = Math.abs(points[i].curvature ?? 0);
    if (c < 0.012 || c > 0.03) continue;
    const yaw0 = Math.atan2(points[i - 30].f[0], points[i - 30].f[2]);
    const yaw1 = Math.atan2(points[i + 25].f[0], points[i + 25].f[2]);
    const deg = wrapAngle(yaw1 - yaw0) * 180 / Math.PI;
    if (Math.abs(deg) < 20) continue;
    if (!best || i < best.i) best = { i, c, deg };
  }
  if (!best) throw new Error(`no drift corner on ${track}`);
  const point = points[best.i];
  const entry = points[best.i - 24];
  const length = points[points.length - 1].s;
  const radius = 1 / best.c;
  return {
    track,
    cornerIndex: best.i,
    cornerS: point.s,
    cornerX: point.p[0],
    cornerZ: point.p[2],
    progress: point.s / length,
    entryIndex: best.i - 24,
    entrySpeed: Math.min(16, Math.max(11, Math.sqrt(4.5 * radius))),
    direction: best.deg > 0 ? 1 : -1,
  };
}

async function teleportEntry(page: Page, plan: CornerPlan) {
  await page.evaluate(({ entryIndex, entrySpeed }) => {
    const { game, world } = (window as any).__kartDebug;
    const point = world.route.points[entryIndex];
    const y = world.collision.groundHeight(point.p[0], point.p[1], point.p[2]);
    if (y === null) throw new Error("no ground at corner entry");
    game.routeHint = entryIndex;
    game.previousProgress = point.s;
    game.vehicle.resetPose(point.p[0], y, point.p[2], Math.atan2(point.f[0], point.f[2]), entrySpeed);
  }, { entryIndex: plan.entryIndex, entrySpeed: plan.entrySpeed });
}

interface Keys {
  throttle: boolean;
  steer: -1 | 0 | 1;
  drift: boolean;
}

async function applyKeys(page: Page, target: Keys, held: Keys) {
  if (target.throttle !== held.throttle) {
    if (target.throttle) await page.keyboard.down("ArrowUp");
    else await page.keyboard.up("ArrowUp");
    held.throttle = target.throttle;
  }
  if (target.drift !== held.drift) {
    if (target.drift) await page.keyboard.down("ShiftLeft");
    else await page.keyboard.up("ShiftLeft");
    held.drift = target.drift;
  }
  if (target.steer !== held.steer) {
    if (held.steer === 1) await page.keyboard.up("ArrowLeft");
    if (held.steer === -1) await page.keyboard.up("ArrowRight");
    if (target.steer === 1) await page.keyboard.down("ArrowLeft");
    if (target.steer === -1) await page.keyboard.down("ArrowRight");
    held.steer = target.steer;
  }
}

interface CornerDriveResult {
  seenDrift: boolean;
  maxSlipDeg: number;
  segments: number;
  emitted: number;
  firstMark: { x: number; z: number } | null;
}

async function driveCorner(
  page: Page,
  plan: CornerPlan,
  options: { stopAtFirstSegment?: boolean; maxMs?: number; attempts?: number } = {},
): Promise<CornerDriveResult> {
  const stopAtFirstSegment = options.stopAtFirstSegment ?? true;
  const attempts = options.attempts ?? 3;
  const maxMs = options.maxMs ?? 45_000;
  let result: CornerDriveResult | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    result = await driveCornerOnce(page, plan, {
      stopAtFirstSegment,
      maxMs: Math.max(8_000, Math.floor(maxMs / attempts)),
    });
    if (result.seenDrift && result.segments > 0) {
      return result;
    }
  }
  return result!;
}

async function driveCornerOnce(
  page: Page,
  plan: CornerPlan,
  options: { stopAtFirstSegment: boolean; maxMs: number },
): Promise<CornerDriveResult> {
  const { stopAtFirstSegment, maxMs } = options;
  await teleportEntry(page, plan);
  const held: Keys = { throttle: false, steer: 0, drift: false };
  await applyKeys(page, { throttle: true, steer: 0, drift: false }, held);
  const result: CornerDriveResult = { seenDrift: false, maxSlipDeg: 0, segments: 0, emitted: 0, firstMark: null };
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const frame = await page.evaluate(() => {
      const debug = (window as any).__kartDebug;
      const state = debug.game.vehicle.state;
      const sample = debug.world.route.query(state.x, state.z, debug.game.routeHint ?? 0, state.y);
      const marks = debug.world.skidMarks ? debug.world.skidMarks.inspect() : null;
      return {
        phase: (window as any).kartGame.snapshot().phase,
        s: sample.s as number,
        drifting: state.drifting as boolean,
        slipDeg: (Math.abs(Math.atan2(state.lateralSpeed, Math.max(0.5, Math.abs(state.speed)))) * 180 / Math.PI) as number,
        x: state.x as number,
        z: state.z as number,
        segments: (marks ? marks.segments : 0) as number,
        emitted: (marks ? marks.emitted : 0) as number,
      };
    });
    if (frame.phase !== "racing") break;
    if (frame.drifting) result.seenDrift = true;
    result.maxSlipDeg = Math.max(result.maxSlipDeg, frame.slipDeg);
    if (frame.segments > result.segments && result.firstMark === null) {
      result.firstMark = { x: frame.x, z: frame.z };
    }
    result.segments = frame.segments;
    result.emitted = frame.emitted;
    const relative = frame.s - plan.cornerS;
    const target: Keys = { throttle: true, steer: 0, drift: false };
    if (relative >= -15 && relative < 20) {
      target.steer = plan.direction;
      target.drift = true;
    } else if (relative >= 20 && relative < 65) {
      target.steer = (plan.direction * -1) as -1 | 1;
      target.drift = true;
    } else if (relative >= 65 && relative < 85) {
      target.steer = (plan.direction * -1) as -1 | 1;
    }
    await applyKeys(page, target, held);
    if (stopAtFirstSegment && result.segments >= 12) break;
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
  await applyKeys(page, { throttle: false, steer: 0, drift: false }, held);
  return result;
}

async function positionOnLap(page: Page, progress: number, time?: number) {
  await page.evaluate(({ progress, time }) => {
    const { game, world: { route, collision } } = (window as any).__kartDebug;
    const index = route.points.findIndex((point: { s: number }) => point.s >= progress * route.length);
    const { p: [x, height, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, height, z);
    if (y === null) throw new Error(`Missing road at ${progress}`);
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]));
    if (time !== undefined) game.vehicle.elapsedSeconds = time;
  }, { progress, time });
  await page.waitForFunction((progress) => {
    const { game, world: { route } } = (window as any).__kartDebug;
    return Math.abs(game.previousProgress / route.length - progress) < 0.012;
  }, progress);
}

async function crossLine(page: Page, seconds: number) {
  await positionOnLap(page, 0.48);
  await positionOnLap(page, 0.96);
  await positionOnLap(page, 0.02, seconds);
}

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-skid-marks", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const address = server.httpServer.address();
  expect(address).not.toBeNull();
  expect((address as { port: number }).port).toBeGreaterThanOrEqual(1024);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await server?.close();
});

test("skid mark geometry appends ground-clamped quads, ages and clears", () => {
  const ground = new Map<string, number>();
  const marks = new SkidMarks(
    new Group(),
    (x, _y, z) => ground.get(`${x.toFixed(2)},${z.toFixed(2)}`) ?? null,
    null,
  );
  const row = (z: number) => [
    { x: -0.76, y: 0, z },
    { x: -0.48, y: 0, z },
    { x: 0.48, y: 0, z },
    { x: 0.76, y: 0, z },
  ].map((p) => new Vector3(p.x, p.y, p.z));
  for (const z of [-0.76, -0.48, 0.48, 0.76]) {
    ground.set(`${z.toFixed(2)},0.00`, 0.5);
  }
  const first = row(0);
  const second = row(0.5);
  marks.tick(0, true, first);
  expect(marks.inspect().segments).toBe(0);
  marks.tick(0, true, second);
  expect(marks.inspect().segments).toBe(2);
  expect(marks.inspect().emitted).toBe(2);
  expect(marks.minGroundClearance()).toBeCloseTo(SKID_MARK_TUNING.groundOffset, 5);
  expect(marks.hasSegmentNear(0.62, 0.25, 0.05)).toBe(true);
  expect(marks.hasSegmentNear(0, 5, 1)).toBe(false);
  marks.tick(5, false, null);
  expect(marks.inspect().maxAge).toBeCloseTo(5, 5);
  expect(marks.inspect().minAlpha).toBeCloseTo(
    1 - (1 - SKID_MARK_TUNING.retainedAlpha) * 5 / SKID_MARK_TUNING.fadeSeconds,
    5,
  );
  expect(marks.inspect().minVisibleAlpha).toBe(0);
  const attributes = Object.values(marks.mesh.geometry.attributes) as BufferAttribute[];
  const versions = attributes.map(attribute => attribute.version);
  marks.tick(180, false, null);
  expect(marks.inspect().minAlpha).toBeGreaterThan(0.7);
  expect(attributes.map(attribute => attribute.version)).toEqual(versions);
  for (let index = 0; index <= 14_000; index++) marks.tick(1 / 60, true, row(1 + index * 0.5));
  expect(marks.hasSegmentNear(0.62, 0.25, 0.05)).toBe(true);
  for (let index = 14_001; index <= 17_000; index++) marks.tick(1 / 60, true, row(1 + index * 0.5));
  expect(marks.inspect().segments).toBe(SKID_MARK_TUNING.maxSegments);
  expect(marks.hasSegmentNear(0.62, 0.25, 0.05)).toBe(false);
  expect(marks.hasSegmentNear(0.62, 8500.75, 0.05)).toBe(true);
  marks.clear();
  expect(marks.inspect().segments).toBe(0);
  marks.dispose();
});

test("skid emission gate rejects straight, airborne, slow, low-slip and non-asphalt states", () => {
  const base = {
    drifting: true,
    grounded: true,
    planarSpeed: 10,
    lateralSpeed: 2,
    forwardSpeed: 10,
    allowOnSurface: true,
  };
  expect(skidMarkEmissionWanted(base)).toBe(true);
  expect(skidMarkEmissionWanted({ ...base, drifting: false })).toBe(false);
  expect(skidMarkEmissionWanted({ ...base, grounded: false })).toBe(false);
  expect(skidMarkEmissionWanted({ ...base, planarSpeed: 3 })).toBe(false);
  expect(skidMarkEmissionWanted({ ...base, lateralSpeed: 0.1 })).toBe(false);
  expect(skidMarkEmissionWanted({ ...base, allowOnSurface: false })).toBe(false);
});

test("village lap-one drift leaves marks that survive the line, lap two and resets", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await startPractice(page, "village");
    const layersAtStart = await page.evaluate(() => {
      const debug = (window as any).__kartDebug;
      return {
        legacyVisible: debug.kartView.trailMesh.visible,
        legacyVertices: debug.kartView.trailGeometry.drawRange.count,
        skidVisible: debug.world.skidMarks.mesh.visible,
      };
    });
    expect(layersAtStart).toEqual({
      legacyVisible: false,
      legacyVertices: 0,
      skidVisible: true,
    });
    const plan = cornerPlan("village");
    const run = await driveCorner(page, plan);
    expect(run.seenDrift).toBe(true);
    expect(run.segments).toBeGreaterThan(0);
    expect(run.emitted).toBe(run.segments);
    const layersAfterDrift = await page.evaluate(() => {
      const debug = (window as any).__kartDebug;
      return {
        legacyVisible: debug.kartView.trailMesh.visible,
        legacyVertices: debug.kartView.trailGeometry.drawRange.count,
        skidVisible: debug.world.skidMarks.mesh.visible,
      };
    });
    expect(layersAfterDrift).toEqual({
      legacyVisible: false,
      legacyVertices: 0,
      skidVisible: true,
    });
    await page.waitForFunction(
      () => (window as any).kartGame.snapshot().skidMarks?.maxAge > 0,
    );
    const afterDrift = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());

    // Wall/reset recovery keeps existing marks; racing frames may append a
    // few more segments between reads, so assert preservation, not equality.
    expect(run.firstMark).not.toBeNull();
    const resetProbe = await page.evaluate(
      ({ x, z, before }) => {
        const game = (window as any).__kartDebug.game;
        const marks = (window as any).__kartDebug.world.skidMarks;
        game.resetVehicle();
        const after = marks.inspect();
        return {
          segments: after.segments,
          emitted: after.emitted,
          near: marks.hasSegmentNear(x, z, 8),
          before,
        };
      },
      { x: run.firstMark!.x, z: run.firstMark!.z, before: afterDrift.segments },
    );
    expect(resetProbe.segments).toBeGreaterThanOrEqual(afterDrift.segments);
    expect(resetProbe.emitted).toBeGreaterThanOrEqual(afterDrift.emitted);
    expect(resetProbe.near).toBe(true);

    // Cross the line into lap two; the same corner keeps lap-one marks.
    await crossLine(page, 30);
    expect((await snapshot(page)).lap).toBe(1);
    await positionOnLap(page, plan.progress);
    const lapTwo = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());
    expect(lapTwo.segments).toBeGreaterThanOrEqual(afterDrift.segments);
    expect(run.firstMark).not.toBeNull();
    const stillThere = await page.evaluate(
      ({ x, z }) => (window as any).__kartDebug.world.skidMarks.hasSegmentNear(x, z, 8),
      run.firstMark ?? { x: plan.cornerX, z: plan.cornerZ },
    );
    expect(stillThere).toBe(true);
    await testInfo.attach("lap-two-marks", { body: await page.screenshot(), contentType: "image/png" });
    const visible = await page.evaluate(() => {
      const { world } = (window as any).__kartDebug;
      const marks = world.skidMarks;
      marks.tick(180, false, null);
      const positions = marks.mesh.geometry.getAttribute("position");
      const camera = world.camera.clone();
      camera.position.fromBufferAttribute(positions, 8);
      camera.position.y += 3;
      camera.rotation.set(-Math.PI / 2, 0, 0);
      const renderer = world.renderer;
      const gl = renderer.getContext();
      const capture = (show: boolean) => {
        marks.mesh.visible = show;
        renderer.render(world.scene, camera);
        const pixels = new Uint8Array(256 * 256 * 4);
        gl.readPixels(gl.drawingBufferWidth / 2 - 128, gl.drawingBufferHeight / 2 - 128,
          256, 256, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      const bare = capture(false);
      const marked = capture(true);
      let darker = 0;
      for (let offset = 0; offset < bare.length; offset += 4) {
        if (bare[offset + 1] - marked[offset + 1] > 8) darker++;
      }
      return { darker, age: marks.inspect().maxAge };
    });
    expect(visible.age).toBeGreaterThanOrEqual(180);
    expect(visible.darker).toBeGreaterThan(200);
    expect(pageErrors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("straight driving and an airborne frame add no marks", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await startPractice(page, "village");
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(2_500);
    await page.keyboard.up("ArrowUp");
    const straight = await page.evaluate(() => {
      const debug = (window as any).__kartDebug;
      return {
        marks: debug.world.skidMarks.inspect(),
        drifting: debug.game.vehicle.state.drifting,
      };
    });
    expect(straight.drifting).toBe(false);
    expect(straight.marks.emitted).toBe(0);

    const run = await driveCorner(page, cornerPlan("village"));
    expect(run.segments).toBeGreaterThan(0);
    const airborne = await page.evaluate(() => {
      const { game, world } = (window as any).__kartDebug;
      const before = world.skidMarks.inspect();
      const state = {
        ...game.vehicle.state,
        drifting: true,
        planarSpeed: 10,
        lateralSpeed: 3,
        speed: 10,
        suspension: { ...game.vehicle.state.suspension, grounded: false },
      };
      game.updateSkidMarks(state, 1 / 60);
      game.updateSkidMarks(state, 1 / 60);
      return { before, after: world.skidMarks.inspect() };
    });
    expect(airborne.after.emitted).toBe(airborne.before.emitted);
    expect(airborne.after.segments).toBe(airborne.before.segments);
    expect(airborne.after.minAlpha).toBeLessThan(airborne.before.minAlpha);
  } finally {
    await page.close();
  }
});

test("paused frames neither write nor fade marks, restart clears them", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await startPractice(page, "village");
    const plan = cornerPlan("village");
    const run = await driveCorner(page, plan);
    expect(run.segments).toBeGreaterThan(0);

    const beforeWait = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());
    await page.waitForTimeout(1_200);
    const afterWait = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());
    expect(afterWait.maxAge).toBeGreaterThan(beforeWait.maxAge + 0.5);
    expect(afterWait.minAlpha).toBeLessThan(beforeWait.minAlpha);

    await page.keyboard.press("Escape");
    await waitForPhase(page, "paused");
    const paused = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());
    await page.waitForTimeout(1_200);
    const stillPaused = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());
    expect(stillPaused.segments).toBe(paused.segments);
    expect(stillPaused.maxAge).toBe(paused.maxAge);

    await page.keyboard.press("Escape");
    await waitForPhase(page, "racing");
    await page.waitForTimeout(600);
    const resumed = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.inspect());
    expect(resumed.maxAge).toBeGreaterThan(stillPaused.maxAge + 0.2);

    await page.keyboard.press("Escape");
    await waitForPhase(page, "paused");
    await page.evaluate(() => (window as any).__kartDebug.game.restart());
    await waitForPhase(page, "racing");
    expect((await snapshot(page)).skidMarks?.segments).toBe(0);
  } finally {
    await page.close();
  }
});

test("track switch clears marks and sand/grass surfaces never lay them", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await startPractice(page, "village");
    const villageRun = await driveCorner(page, cornerPlan("village"));
    expect(villageRun.segments).toBeGreaterThan(0);

    await page.evaluate(() => (window as any).kartGame.quit());
    await startPractice(page, "desert", false, false);
    expect((await snapshot(page)).skidMarks?.segments).toBe(0);
    const desertRun = await driveCorner(page, cornerPlan("desert"), { stopAtFirstSegment: false, attempts: 2, maxMs: 50_000 });
    expect(desertRun.seenDrift).toBe(true);
    expect(desertRun.emitted).toBe(0);

    await page.evaluate(() => (window as any).kartGame.quit());
    await startPractice(page, "forest", false, false);
    const forestRun = await driveCorner(page, cornerPlan("forest"), { stopAtFirstSegment: false, attempts: 2, maxMs: 50_000 });
    expect(forestRun.seenDrift).toBe(true);
    expect(forestRun.emitted).toBe(0);
  } finally {
    await page.close();
  }
});

test("844x390 landscape touch drive lays marks above the road without errors", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await startPractice(page, "village", true);
    const plan = cornerPlan("village");
    const run = await driveCorner(page, plan);
    expect(run.seenDrift).toBe(true);
    expect(run.segments).toBeGreaterThan(0);
    const clearance = await page.evaluate(() => (window as any).__kartDebug.world.skidMarks.minGroundClearance());
    expect(clearance).not.toBeNull();
    expect(clearance as number).toBeGreaterThanOrEqual(-0.001);
    await testInfo.attach("landscape-marks", { body: await page.screenshot(), contentType: "image/png" });
    expect(pageErrors).toEqual([]);
  } finally {
    await page.close();
  }
});
