import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "playwright/test";
import type { Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

let vite: ViteDevServer;
let url: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  mkdirSync("/tmp/town-qa", { recursive: true });
  vite = await createServer({
    logLevel: "silent",
    cacheDir: process.env.QA_CACHE_DIR ?? "/tmp/town-qa/vite-cache-r2",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: "127.0.0.1",
      port: Number(process.env.QA_PORT ?? "5397"),
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  await vite.listen();
  url = vite.resolvedUrls!.local[0];
  console.log("QA_URL", url);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

const trackKey = "kart-rider-remake.menu-track.v1";
const kartKey = "kart-rider-remake.menu-kart.v1";

function action(page: Page, name: string) {
  return page.locator(`[data-menu-action="${name}"]`);
}

async function openRoom(page: Page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function selectTrack(page: Page, id: string) {
  await action(page, "tracks").click();
  const picker = page.getByRole("dialog", { name: "选择赛道" });
  await picker.getByRole("searchbox").fill(id.toUpperCase());
  const card = picker.locator(`[data-track-id=${id}]`);
  await expect(card).toBeVisible();
  await card.click();
  await picker.getByRole("button", { name: "确认" }).click();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), trackKey)).toBe(id);
}

async function selectKart(page: Page, id: string) {
  await action(page, "karts").click();
  const dialog = page.getByRole("dialog", { name: "我的物品" });
  await dialog.getByRole("searchbox", { name: "搜索车辆" }).fill(id);
  const card = dialog.locator(`[data-kart-id=${id}]`);
  await expect(card).toBeVisible();
  await card.click();
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "确定" }).click();
}

async function installAutopilot(page: Page, cruise = 34) {
  await page.evaluate((cruiseSpeed) => {
    const w = window as any;
    w.__qa = { samples: [] as any[], running: true, started: performance.now() };
    const qa = w.__qa;
    let hint = 0;
    let lastThrottle = false, lastBrake = false, lastSteer = 0, lastTick = performance.now(), lastSample = 0, steerAccum = 0;
    const key = (code: string, down: boolean) => {
      const event = new KeyboardEvent(down ? "keydown" : "keyup", { code, key: code, bubbles: true, cancelable: true });
      window.dispatchEvent(event);
    };
    const setKey = (code: string, want: boolean, current: boolean) => {
      if (want !== current) { key(code, want); return want; }
      return current;
    };
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const tick = () => {
      if (!qa.running) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTick) / 1000); lastTick = now;
      const game = w.__kartDebug?.game; const route = w.__kartDebug?.world?.route;
      const snap = w.kartGame?.snapshot?.();
      if (!game || !route || !snap || (snap.phase !== "racing" && snap.phase !== "countdown")) {
        requestAnimationFrame(tick); return;
      }
      const state = game.vehicle?.state;
      if (!state) { requestAnimationFrame(tick); return; }
      const sample = route.query(state.x, state.z, hint, state.y); hint = sample.index;
      const speed = Math.hypot(state.speed, state.lateralSpeed);
      const lookahead = Math.min(16, 7 + speed * 0.35);
      let target = sample.index, travelled = 0;
      while (travelled < lookahead) {
        const a = route.points[target % route.points.length], b = route.points[(target + 1) % route.points.length];
        travelled += (b.s - a.s + route.length) % route.length; target++;
      }
      const point = route.points[target % route.points.length];
      const desired = Math.atan2(point.p[0] - state.x, point.p[2] - state.z);
      const error = wrap(desired - state.yaw);
      const magnitude = Math.min(1, Math.abs(error) * 4);
      let steer = 0;
      if (magnitude > 0) {
        steerAccum += magnitude * dt / 0.016;
        if (steerAccum >= 1) { steer = error > 0 ? -1 : 1; steerAccum -= 1; }
        if (steerAccum > 2) steerAccum = 2;
      } else steerAccum = 0;
      const targetSpeed = cruiseSpeed;
      const throttle = speed < targetSpeed;
      const brake = speed > targetSpeed + 4;
      lastThrottle = setKey("ArrowUp", throttle, lastThrottle);
      lastBrake = setKey("ArrowDown", brake, lastBrake);
      if (steer !== lastSteer) {
        if (lastSteer === -1) setKey("ArrowLeft", false, true);
        if (lastSteer === 1) setKey("ArrowRight", false, true);
        if (steer === -1) setKey("ArrowLeft", true, false);
        if (steer === 1) setKey("ArrowRight", true, false);
        lastSteer = steer;
      }
      const ride = state.suspension;
      if (now - lastSample > 100) {
        lastSample = now;
        const deck = game.world.collision.groundHeight(state.x, state.y + 0.3, state.z, state.y + 4);
        qa.samples.push({
          t: +state.time.toFixed(2), s: +sample.s.toFixed(2), x: +state.x.toFixed(2),
          y: +state.y.toFixed(2), z: +state.z.toFixed(2), speed: +speed.toFixed(1),
          lateral: +sample.lateral.toFixed(2), grounded: ride?.grounded ?? null,
          surfaceHeight: ride?.surfaceHeight ?? null, vy: ride ? +ride.verticalSpeed.toFixed(2) : null,
          deck: deck === null ? null : +deck.toFixed(2), collisions: state.collisionCount,
          lap: snap.lap, phase: snap.phase,
        });
        if (qa.samples.length > 6000) qa.samples.shift();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, cruise);
}

async function stopAutopilot(page: Page) {
  await page.evaluate(() => {
    const w = window as any; if (w.__qa) w.__qa.running = false;
    for (const code of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      window.dispatchEvent(new KeyboardEvent("keyup", { code, key: code, bubbles: true }));
    }
  });
}

async function installResetCounter(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    const game = w.__kartDebug.game;
    w.__qaResets = [];
    const original = game.resetVehicle.bind(game);
    game.resetVehicle = (automatic = false) => {
      const state = game.vehicle.state;
      w.__qaResets.push({
        automatic, at: +performance.now().toFixed(0),
        s: +state.progress.toFixed(2), x: +state.x.toFixed(2),
        y: +state.y.toFixed(2), z: +state.z.toFixed(2),
      });
      return original(automatic);
    };
  });
}

async function teleportToRoute(page: Page, s: number, speed: number, lateral = 0) {
  return page.evaluate(({ targetS, initialSpeed, lateralOffset }) => {
    const w = window as any;
    const route = w.__kartDebug.world.route;
    let index = 0;
    for (let i = 0; i < route.points.length; i++) {
      if (Math.abs(route.points[i].s - targetS) < Math.abs(route.points[index].s - targetS)) index = i;
    }
    const p = route.points[index];
    const yaw = Math.atan2(p.f[0], p.f[2]);
    const right = [p.f[2], 0, -p.f[0]];
    const x = p.p[0] + right[0] * lateralOffset;
    const z = p.p[2] + right[2] * lateralOffset;
    const collision = w.__kartDebug.world.collision;
    const y = collision.groundHeight(x, p.p[1] + 1, z, p.p[1] + 6) ?? p.p[1];
    const game = w.__kartDebug.game;
    game.vehicle.restorePhysicsSnapshot({
      position: { x, y, z },
      velocity: { x: Math.sin(yaw) * initialSpeed, y: 0, z: Math.cos(yaw) * initialSpeed },
      angularVelocity: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
      forwardSpeed: initialSpeed, lateralSpeed: 0, yawRate: 0, roll: 0,
    });
    game.routeHint = index; game.previousProgress = p.s; game.lastGroundedRouteIndex = index;
    game.offCourseSeconds = 0; game.wrongWay = false; game.lapArmed = false;
    return { index, s: p.s, x, y, z, yaw, lateralOffset, routeY: p.p[1] };
  }, { targetS: s, initialSpeed: speed, lateralOffset: lateral });
}

async function sampleState(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    const snap = w.kartGame.snapshot();
    const state = w.__kartDebug.game.vehicle.state;
    const route = w.__kartDebug.world.route;
    const sample = route.query(state.x, state.z, w.__kartDebug.game.routeHint ?? 0, state.y);
    const deck = w.__kartDebug.world.collision.groundHeight(state.x, state.y + 0.3, state.z, state.y + 4);
    return {
      t: +state.time.toFixed(2), s: +sample.s.toFixed(2), x: +state.x.toFixed(2),
      y: +state.y.toFixed(2), z: +state.z.toFixed(2), speed: +Math.hypot(state.speed, state.lateralSpeed).toFixed(1),
      lateral: +sample.lateral.toFixed(2), grounded: state.suspension?.grounded ?? null,
      surfaceHeight: state.suspension?.surfaceHeight ?? null,
      vy: state.suspension ? +state.suspension.verticalSpeed.toFixed(2) : null,
      deck: deck === null ? null : +deck.toFixed(2), collisions: state.collisionCount,
      lap: snap.lap, phase: snap.phase, routeY: +sample.y.toFixed(2), onRoad: sample.onRoad,
    };
  });
}

async function recordDrive(page: Page, ms: number) {
  const started = Date.now();
  const samples: any[] = [];
  await page.keyboard.down("ArrowUp");
  while (Date.now() - started < ms) {
    await page.waitForTimeout(100);
    samples.push(await sampleState(page));
  }
  await page.keyboard.up("ArrowUp");
  return samples;
}

async function teleportRun(browser: any, track: string, kart: string, s: number, speed: number, ms: number, prefix: string, lateral = 0) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  try {
    await openRoom(page);
    await selectTrack(page, track);
    await selectKart(page, kart);
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await expect.poll(() => page.evaluate(() => (window as any).kartGame.snapshot().kart)).toBe(kart);
    await installResetCounter(page);
    const placed = await teleportToRoute(page, s, speed, lateral);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `/tmp/town-qa/${prefix}-before.png` });
    const samples = await recordDrive(page, ms);
    await page.screenshot({ path: `/tmp/town-qa/${prefix}-after.png` });
    const resets = await page.evaluate(() => (window as any).__qaResets ?? []);
    const summary = {
      track, kart, placed, samples, resets,
      firstAir: samples.find((row) => row.grounded === false) ?? null,
      minY: Math.min(...samples.map((row) => row.y)),
      maxY: Math.max(...samples.map((row) => row.y)),
      maxSpeed: Math.max(...samples.map((row) => row.speed)),
      last: samples.at(-1) ?? null,
      errors: errors.slice(0, 10),
    };
    writeFileSync(`/tmp/town-qa/${prefix}-r2.json`, JSON.stringify(summary, null, 1));
    console.log(`${prefix}_R2`, JSON.stringify({
      placed, firstAir: summary.firstAir, minY: summary.minY, maxY: summary.maxY,
      maxSpeed: summary.maxSpeed, last: summary.last, resets, errors: summary.errors,
    }));
    return summary;
  } finally {
    await page.close();
  }
}

test("village_I02 cotton6 identical teleport route", async ({ browser }) => {
  test.setTimeout(150_000);
  await teleportRun(browser, "village_I02", "cotton6", 1935, 32, 8000, "I02-cotton6");
});

test("village_I02 cotton1 identical teleport route", async ({ browser }) => {
  test.setTimeout(150_000);
  await teleportRun(browser, "village_I02", "cotton1", 1935, 32, 9000, "I02-cotton1");
});

test("village_I02 right-lane teleport edge", async ({ browser }) => {
  test.setTimeout(150_000);
  await teleportRun(browser, "village_I02", "cotton6", 1935, 28, 8000, "I02-cotton6-right7", 7);
});

test("village_I02 far-right teleport edge", async ({ browser }) => {
  test.setTimeout(150_000);
  await teleportRun(browser, "village_I02", "cotton6", 1935, 28, 8000, "I02-cotton6-right75", 7.5);
});

test("village_I01 cotton1 bridge-end teleport", async ({ browser }) => {
  test.setTimeout(150_000);
  await teleportRun(browser, "village_I01", "cotton1", 1450, 24, 9000, "I01-cotton1");
});

test("village_I01 cotton6 bridge-end teleport", async ({ browser }) => {
  test.setTimeout(150_000);
  await teleportRun(browser, "village_I01", "cotton6", 1450, 24, 9000, "I01-cotton6");
});

test("steering sign probe", async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I02");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await teleportToRoute(page, 50, 8);
    await page.waitForTimeout(400);
    const before = await page.evaluate(() => {
      const state = (window as any).__kartDebug.game.vehicle.state;
      return { x: state.x, z: state.z, yaw: state.yaw, speed: state.speed };
    });
    await page.keyboard.down("ArrowUp");
    await page.keyboard.down("ArrowLeft");
    await page.waitForTimeout(700);
    await page.keyboard.up("ArrowLeft");
    await page.keyboard.up("ArrowUp");
    const after = await page.evaluate(() => {
      const state = (window as any).__kartDebug.game.vehicle.state;
      return { x: state.x, z: state.z, yaw: state.yaw, speed: state.speed };
    });
    console.log("STEER_LEFT_PROBE", JSON.stringify({
      before, after, deltaYaw: after.yaw - before.yaw, deltaX: after.x - before.x,
    }));
  } finally {
    await page.close();
  }
});

test("village_I02 normal-menu continuous drive", async ({ browser }) => {
  test.setTimeout(400_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I02");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await installResetCounter(page);
    await installAutopilot(page, 20);
    await page.screenshot({ path: "/tmp/town-qa/I02-normal-start-r2.png" });
    const started = Date.now();
    let bridgeCaptured = false, fallCaptured = false, lastProgressS = -1, lastProgressAt = Date.now();
    let last: any = null;
    let lastTick = 0;
    while (Date.now() - started < 330_000) {
      await page.waitForTimeout(400);
      const status = await page.evaluate(() => {
        const w = window as any;
        const s = w.__qa?.samples ?? [];
        const snap = w.kartGame.snapshot();
        return { last: s.at(-1), lap: snap.lap, phase: snap.phase, count: s.length };
      });
      if (!status.last) continue;
      last = status.last;
      if (Date.now() - lastTick > 20_000) {
        lastTick = Date.now();
        console.log("I02_NORMAL_TICK", JSON.stringify({ elapsed: Math.round((Date.now() - started) / 1000), last, lap: status.lap, phase: status.phase }));
      }
      if (last.s >= 1960 && last.s <= 2000 && !bridgeCaptured) {
        bridgeCaptured = true;
        await page.screenshot({ path: "/tmp/town-qa/I02-normal-bridge-r2.png" });
      }
      if (last.grounded === false && last.deck === null && !fallCaptured) {
        fallCaptured = true;
        await page.screenshot({ path: "/tmp/town-qa/I02-normal-fall-r2.png" });
      }
      if (Math.abs(last.s - lastProgressS) > 3) { lastProgressS = last.s; lastProgressAt = Date.now(); }
      if (status.lap >= 1) {
        await page.screenshot({ path: "/tmp/town-qa/I02-normal-lap1-r2.png" });
        break;
      }
      if (status.phase === "finished" || status.phase === "results") break;
      if (Date.now() - lastProgressAt > 15_000 && (last.speed ?? 0) < 1.5) break;
    }
    await stopAutopilot(page);
    const result = await page.evaluate(() => {
      const w = window as any;
      return {
        samples: w.__qa?.samples ?? [],
        snapshot: w.kartGame.snapshot(),
        resets: w.__qaResets ?? [],
      };
    });
    await page.screenshot({ path: "/tmp/town-qa/I02-normal-end-r2.png" });
    writeFileSync("/tmp/town-qa/I02-normal-r2.json", JSON.stringify({ ...result, errors: errors.slice(0, 10) }, null, 1));
    console.log("I02_NORMAL_R2", JSON.stringify({
      count: result.samples.length, last: result.samples.at(-1), phase: result.snapshot.phase,
      lap: result.snapshot.lap, resets: result.resets, bridgeCaptured, fallCaptured,
      errors: errors.slice(0, 10),
    }));
  } finally {
    await page.close();
  }
});
