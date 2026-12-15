import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const chromeExecutable = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

let vite: ViteDevServer;
let url: string;

test.use({ launchOptions: { executablePath: chromeExecutable, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  vite = await startIsolatedViteServer("gf3044-camera-ownership", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = vite.resolvedUrls!.local[0];
  console.log(`[gf3044-camera-ownership] Vite listening at ${url}`);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

interface ReplayFrame {
  label: string;
  owner: string;
  phase: string;
  chasePath: string;
  traceLength: number;
}

async function startRace(page: Page, query: string, track = "village", kart = "cotton6") {
  await page.goto(`${url}${query}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.waitForFunction(() => Boolean((window as any).kartGame));
  await page.evaluate(
    ({ track, kart }) => (window as any).kartGame.startTrack(track, kart),
    { track, kart },
  );
  await page.waitForFunction(
    () => (window as any).kartGame.snapshot().phase === "countdown",
    undefined,
    { timeout: 120_000 },
  );
}

async function replayOwnership(page: Page): Promise<ReplayFrame[]> {
  return page.evaluate(() => {
    const { game } = (window as any).__kartDebug;
    cancelAnimationFrame(game.animationFrame);
    const frames: ReplayFrame[] = [];
    const push = (label: string) => {
      const snapshot = (window as any).kartGame.snapshot();
      frames.push({
        label,
        owner: snapshot.cameraOwner,
        phase: snapshot.phase,
        chasePath: snapshot.wasmCameraPath,
        traceLength: (window as any).kartGame.cameraTrace().length,
      });
    };

    game.gridElapsed = 0;
    game.updateGrid(0.016);
    push("countdown-grid");

    game.gridElapsed = 3.7;
    game.updateGrid(0.016);
    push("countdown-chase");

    game.gridElapsed = 6.61;
    game.updateGrid(0.016);
    push("racing-handoff");

    game.updateRace(game.vehicle.state, 0.016);
    push("racing");

    game.pause();
    push("paused");
    game.resume();
    game.updateRace(game.vehicle.state, 0.016);
    push("resumed");

    game.resetVehicle();
    push("reset-hold");
    game.updateRace(game.vehicle.state, 0.002);
    push("reset-next");

    game.finishRace(123456);
    push("finished");
    for (let step = 0; step < 90; step += 1) {
      game.updateFinish(0.002, 0.002);
    }
    push("finish-callout");

    const trace = (window as any).kartGame.cameraTrace();
    for (const frame of frames) {
      frame.traceLength = trace.length;
    }
    return frames;
  });
}

test("frame replay names the actual camera writer across countdown, reset and finish", async ({ browser }) => {
  test.setTimeout(180_000);
  const results: Record<string, ReplayFrame[]> = {};
  for (const mode of [
    { name: "off", query: "" },
    { name: "on", query: "?gf3044WasmCamera=1" },
  ]) {
    const page = await browser.newPage({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await startRace(page, mode.query);
      results[mode.name] = await replayOwnership(page);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }

  const off = results.off;
  const on = results.on;
  expect(off.map((frame) => frame.owner)).toEqual([
    "countdown-grid-ts",
    "chase-ts",
    "chase-ts",
    "chase-ts",
    "frozen",
    "chase-ts",
    "reset-hold",
    "chase-ts",
    "finish-ts",
    "finish-ts",
  ]);
  expect(on.map((frame) => frame.owner)).toEqual([
    "countdown-grid-ts",
    "chase-wasm",
    "chase-wasm",
    "chase-wasm",
    "frozen",
    "chase-wasm",
    "reset-hold",
    "chase-wasm",
    "finish-ts",
    "finish-ts",
  ]);
  expect(on.find((frame) => frame.label === "finished")!.chasePath).toBe("wasm");
  expect(on.every((frame) => frame.traceLength > 0)).toBe(true);
});

test("missing camera WASM remains on ts fallback through the same boundaries", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/gf3044-camera.*\.wasm/, (route) => route.abort());
  try {
    await startRace(page, "?gf3044WasmCamera=1");
    const frames = await replayOwnership(page);
    expect(frames.map((frame) => frame.owner)).toEqual([
      "countdown-grid-ts",
      "chase-ts-fallback",
      "chase-ts-fallback",
      "chase-ts-fallback",
      "frozen",
      "chase-ts-fallback",
      "reset-hold",
      "chase-ts-fallback",
      "finish-ts",
      "finish-ts",
    ]);
    expect(frames.every((frame) => frame.chasePath !== "wasm")).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("driving and chase camera fall back to TS when all WASM fetches fail", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const blocked = new Set<string>();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/\.wasm(?:\?|$)/, (route) => {
    const request = route.request();
    if (request.resourceType() !== "fetch") return route.continue();
    blocked.add(new URL(request.url()).pathname.split("/").pop()!);
    return route.abort();
  });

  await startRace(page, "?gf3044Wasm=1&gf3044WasmPhysics=1&gf3044WasmCamera=1&gf3044WasmRaceCore=1");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 5);
  const result = await page.evaluate(() => {
    const { kartGame } = window as any;
    return { owner: kartGame.cameraTrace().at(-1)?.owner, stats: kartGame.gf3044RaceCoreStats() };
  });
  expect([...blocked]).toEqual(expect.arrayContaining(["gf3044-camera.wasm", "gf3044-race-core.wasm"]));
  expect(["chase-ts", "chase-ts-fallback"]).toContain(result.owner);
  expect(result.stats).toBeNull();
  expect(errors).toEqual([]);
});

test("wall contact keeps the chase writer and reset only introduces a hold frame", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
  });
  try {
    await startRace(page, "?gf3044WasmCamera=1", "ice_I03");
    const report = await page.evaluate(() => {
      const { game, world } = (window as any).__kartDebug;
      cancelAnimationFrame(game.animationFrame);
      game.gridElapsed = 6.61;
      game.updateGrid(0.016);
      const { collision } = world;
      const { vehicle } = game;
      const tuning = game.currentTuning.tuning;
      // AUDIT-013 ice wall: [149.618,-286.852] -> [167.731,-308.174] at y=20.
      const begin = [149.618, -286.852];
      const end = [167.731, -308.174];
      const yaw = Math.atan2(end[0] - begin[0], end[1] - begin[1]);
      let contact: [number, number] | null = null;
      for (let step = 0; step <= 100; step += 1) {
        const x = begin[0] + (end[0] - begin[0]) * step / 100;
        const z = begin[1] + (end[1] - begin[1]) * step / 100;
        const hit = collision.queryWall(
          x, 20, z, yaw,
          tuning.vehicleHalfWidth, tuning.vehicleHalfLength,
        );
        if (hit) {
          contact = [x, z];
          break;
        }
      }
      if (!contact) throw new Error("AUDIT-013 wall contact missing");
      const [x, z] = contact;
      vehicle.resetPose(x, 20, z, yaw, 22);
      game.lastRacePosition = [x, 20, z];
      const before = vehicle.state.collisionCount;
      const owners = new Set<string>();
      let maxCollision = before;
      for (let step = 0; step < 500; step += 1) {
        vehicle.step(0.002, { throttle: 1, brake: 0, steer: 0, drift: false, boost: false });
        game.updateChaseCamera(0.002, vehicle.state);
        owners.add((window as any).kartGame.snapshot().cameraOwner);
        maxCollision = Math.max(maxCollision, vehicle.state.collisionCount);
      }
      const afterCollision = (window as any).kartGame.snapshot();
      game.resetVehicle();
      const resetOwner = (window as any).kartGame.snapshot().cameraOwner;
      game.updateChaseCamera(0.002, vehicle.state);
      const resetNextOwner = (window as any).kartGame.snapshot().cameraOwner;
      return {
        before,
        maxCollision,
        owners: [...owners],
        phase: afterCollision.phase,
        cameraOwner: afterCollision.cameraOwner,
        resetOwner,
        resetNextOwner,
      };
    });
    console.log("WALL_CAMERA_OWNERSHIP", JSON.stringify(report));
    expect(report.maxCollision).toBeGreaterThan(report.before);
    expect(report.owners).toEqual(["chase-wasm"]);
    expect(report.cameraOwner).toBe("chase-wasm");
    expect(report.resetOwner).toBe("reset-hold");
    expect(report.resetNextOwner).toBe("chase-wasm");
  } finally {
    await page.close();
  }
});
