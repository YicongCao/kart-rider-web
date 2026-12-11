import { existsSync } from "node:fs";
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
  vite = await createServer({
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  await vite.listen();
  url = vite.resolvedUrls!.local[0];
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
  await dialog.getByRole("button", { name: "确定" }).click();
}

async function installAutopilot(page: Page, cruise = 38) {
  await page.evaluate((cruiseSpeed) => {
    const w = window as any;
    w.__qa = { samples: [] as any[], running: true, events: [] as any[], started: performance.now() };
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
        if (steerAccum >= 1) { steer = error > 0 ? 1 : -1; steerAccum -= 1; }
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
        qa.samples.push({ t: +(state.time).toFixed(2), s: +sample.s.toFixed(2), x: +state.x.toFixed(2), y: +state.y.toFixed(2), z: +state.z.toFixed(2), speed: +speed.toFixed(1), grounded: ride?.grounded ?? null, surfaceHeight: ride?.surfaceHeight ?? null, deck: deck === null ? null : +deck.toFixed(2), collisions: state.collisionCount, lap: snap.lap, phase: snap.phase });
        if (qa.samples.length > 3000) qa.samples.shift();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, cruise);
}

async function stopAutopilot(page: Page) {
  await page.evaluate(() => {
    const w = window as any; if (w.__qa) w.__qa.running = false;
    for (const code of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) window.dispatchEvent(new KeyboardEvent("keyup", { code, key: code, bubbles: true }));
  });
}

async function runTrackProbe(browser: any, testInfo: any, trackId: string, kartId: string, cruise: number, prefix: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  try {
    await openRoom(page);
    await selectTrack(page, trackId);
    await selectKart(page, kartId);
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await page.screenshot({ path: `/tmp/town-qa/${prefix}-start.png` });
    await installAutopilot(page, cruise);
    const started = Date.now();
    let lastProgressS = -1, lastProgressAt = Date.now();
    let fallCaptured = false, stuckCaptured = false, last = null, fallAt = 0;
    while (Date.now() - started < 300_000) {
      await page.waitForTimeout(400);
      const status = await page.evaluate(() => {
        const w = window as any; const s = w.__qa?.samples ?? []; const snap = w.kartGame.snapshot();
        return { last: s.at(-1), lap: snap.lap, phase: snap.phase, count: s.length };
      });
      if (!status.last) continue;
      last = status.last;
      if (Math.abs(last.s - lastProgressS) > 3) { lastProgressS = last.s; lastProgressAt = Date.now(); }
      const airborne = last.grounded === false && (last.surfaceHeight === null || last.deck === null);
      if (airborne && !fallCaptured) {
        fallCaptured = true; fallAt = Date.now();
        await page.screenshot({ path: `/tmp/town-qa/${prefix}-fall-first.png` });
        await page.waitForTimeout(1200);
        await page.screenshot({ path: `/tmp/town-qa/${prefix}-fall-1200ms.png` });
      }
      if (fallCaptured && Date.now() - fallAt > 5_000) break;
      const stuck = Date.now() - lastProgressAt > 6_000 && last.speed < 1.5;
      if (stuck && !stuckCaptured) {
        stuckCaptured = true;
        await page.screenshot({ path: `/tmp/town-qa/${prefix}-stuck.png` });
        break;
      }
      if (status.lap >= 1 && !airborne) {
        await page.screenshot({ path: `/tmp/town-qa/${prefix}-lap1.png` });
        break;
      }
      if (status.phase === "finished" || status.phase === "results") break;
    }
    await stopAutopilot(page);
    const result = await page.evaluate(() => {
      const w = window as any;
      return { samples: w.__qa?.samples ?? [], snapshot: w.kartGame.snapshot(), events: w.__qa?.events ?? [] };
    });
    await page.screenshot({ path: `/tmp/town-qa/${prefix}-end.png` });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(`/tmp/town-qa/${prefix}-samples.json`, JSON.stringify(result, null, 1));
    console.log(`${prefix}_QA`, JSON.stringify({ count: result.samples.length, last: result.samples.at(-1), phase: result.snapshot.phase, lap: result.snapshot.lap, fallCaptured, stuckCaptured, errors: errors.slice(0, 5) }));
    return result;
  } finally {
    await page.close();
  }
}

test("village_I01 town clock normal-menu drive probe", async ({ browser }, testInfo) => {
  test.setTimeout(260_000);
  await runTrackProbe(browser, testInfo, "village_I01", "cotton6", 8, "I01-cotton6-8");
});

test("village_I02 town finger normal-menu drive probe", async ({ browser }, testInfo) => {
  test.setTimeout(260_000);
  await runTrackProbe(browser, testInfo, "village_I02", "cotton6", 34, "I02-cotton6");
});

async function teleportToRoute(page: Page, s: number, speed: number) {
  return page.evaluate(({ targetS, initialSpeed }) => {
    const w = window as any;
    const route = w.__kartDebug.world.route;
    let index = 0;
    for (let i = 0; i < route.points.length; i++) if (Math.abs(route.points[i].s - targetS) < Math.abs(route.points[index].s - targetS)) index = i;
    const p = route.points[index];
    const yaw = Math.atan2(p.f[0], p.f[2]);
    const collision = w.__kartDebug.world.collision;
    const y = collision.groundHeight(p.p[0], p.p[1] + 1, p.p[2], p.p[1] + 6) ?? p.p[1];
    const game = w.__kartDebug.game;
    game.vehicle.restorePhysicsSnapshot({
      position: { x: p.p[0], y, z: p.p[2] },
      velocity: { x: Math.sin(yaw) * initialSpeed, y: 0, z: Math.cos(yaw) * initialSpeed },
      angularVelocity: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
      forwardSpeed: initialSpeed, lateralSpeed: 0, yawRate: 0, roll: 0,
    });
    game.routeHint = index; game.previousProgress = p.s; game.lastGroundedRouteIndex = index;
    game.offCourseSeconds = 0; game.wrongWay = false; game.lapArmed = false;
    return { index, s: p.s, x: p.p[0], y, z: p.p[2], yaw, deck: y, routeY: p.p[1] };
  }, { targetS: s, initialSpeed: speed });
}

async function recordDrive(page: Page, ms: number) {
  const started = Date.now();
  const samples: any[] = [];
  await page.keyboard.down("ArrowUp");
  while (Date.now() - started < ms) {
    await page.waitForTimeout(100);
    samples.push(await page.evaluate(() => {
      const w = window as any; const snap = w.kartGame.snapshot(); const state = w.__kartDebug.game.vehicle.state; const route = w.__kartDebug.world.route;
      const sample = route.query(state.x, state.z, w.__kartDebug.game.routeHint ?? 0, state.y);
      const deck = w.__kartDebug.world.collision.groundHeight(state.x, state.y + 0.3, state.z, state.y + 4);
      return { t: +state.time.toFixed(2), s: +sample.s.toFixed(2), x: +state.x.toFixed(2), y: +state.y.toFixed(2), z: +state.z.toFixed(2), speed: +Math.hypot(state.speed, state.lateralSpeed).toFixed(1), grounded: state.suspension?.grounded ?? null, surfaceHeight: state.suspension?.surfaceHeight ?? null, deck: deck === null ? null : +deck.toFixed(2), collisions: state.collisionCount, lap: snap.lap, phase: snap.phase };
    }));
  }
  await page.keyboard.up("ArrowUp");
  return samples;
}

test("village_I02 underpass second-kart teleport probe", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I02");
    await selectKart(page, "cotton1");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const placed = await teleportToRoute(page, 1935, 32);
    await page.waitForTimeout(800);
    await page.screenshot({ path: "/tmp/town-qa/I02-cotton1-probe-before.png" });
    const samples = await recordDrive(page, 6000);
    await page.screenshot({ path: "/tmp/town-qa/I02-cotton1-probe-after.png" });
    const { writeFileSync } = await import("node:fs");
    writeFileSync("/tmp/town-qa/I02-cotton1-probe.json", JSON.stringify({ placed, samples }, null, 1));
    console.log("I02_COTTON1_PROBE", JSON.stringify({ placed, firstAir: samples.find(s => s.grounded === false), last: samples.at(-1), count: samples.length }));
    expect(samples.some(s => s.grounded === false)).toBe(true);
  } finally {
    await page.close();
  }
});

test("village_I01 bridge-end second-kart teleport probe", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I01");
    await selectKart(page, "cotton1");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const placed = await teleportToRoute(page, 1450, 24);
    await page.waitForTimeout(800);
    await page.screenshot({ path: "/tmp/town-qa/I01-cotton1-probe-before.png" });
    const samples = await recordDrive(page, 9000);
    await page.screenshot({ path: "/tmp/town-qa/I01-cotton1-probe-after.png" });
    const { writeFileSync } = await import("node:fs");
    writeFileSync("/tmp/town-qa/I01-cotton1-probe.json", JSON.stringify({ placed, samples }, null, 1));
    console.log("I01_COTTON1_PROBE", JSON.stringify({ placed, firstStop: samples.find(s => s.speed < 1 && s.t > 2), last: samples.at(-1), count: samples.length }));
  } finally {
    await page.close();
  }
});

test("village_I01 high-speed bridge lip probe", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I01");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const placed = await teleportToRoute(page, 1390, 45);
    await page.waitForTimeout(400);
    const samples = await recordDrive(page, 8000);
    await page.screenshot({ path: "/tmp/town-qa/I01-highspeed-after.png" });
    const { writeFileSync } = await import("node:fs");
    writeFileSync("/tmp/town-qa/I01-highspeed.json", JSON.stringify({ placed, samples }, null, 1));
    console.log("I01_HIGHSPEED", JSON.stringify({ placed, maxY: Math.max(...samples.map(s => s.y)), firstAir: samples.find(s => s.grounded === false), last: samples.at(-1), maxSpeed: Math.max(...samples.map(s => s.speed)) }));
  } finally {
    await page.close();
  }
});

test("steering sign probe", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I01");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await teleportToRoute(page, 200, 12);
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => { const s = (window as any).__kartDebug.game.vehicle.state; return { yaw: s.yaw, x: s.x, z: s.z, speed: s.speed }; });
    await page.keyboard.down("ArrowUp"); await page.keyboard.down("ArrowLeft");
    await page.waitForTimeout(500);
    await page.keyboard.up("ArrowLeft"); await page.keyboard.up("ArrowUp");
    const after = await page.evaluate(() => { const s = (window as any).__kartDebug.game.vehicle.state; return { yaw: s.yaw, x: s.x, z: s.z, speed: s.speed }; });
    console.log("STEER_SIGN", JSON.stringify({ before, after, deltaYaw: after.yaw - before.yaw, deltaX: after.x - before.x, deltaZ: after.z - before.z }));
  } finally { await page.close(); }
});

test("input mapping probe", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I01");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await page.keyboard.down("ArrowLeft");
    await page.waitForTimeout(100);
    const left = await page.evaluate(() => ({ snap: (window as any).__kartDebug.game.input.snapshot(), pressed: [...(window as any).__kartDebug.game.input.pressed] }));
    await page.keyboard.up("ArrowLeft");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(100);
    const right = await page.evaluate(() => ({ snap: (window as any).__kartDebug.game.input.snapshot(), pressed: [...(window as any).__kartDebug.game.input.pressed] }));
    await page.keyboard.up("ArrowRight");
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true })); });
    await page.waitForTimeout(100);
    const synthLeft = await page.evaluate(() => ({ snap: (window as any).__kartDebug.game.input.snapshot(), pressed: [...(window as any).__kartDebug.game.input.pressed] }));
    console.log("INPUT_MAP", JSON.stringify({ left, right, synthLeft }));
  } finally { await page.close(); }
});

async function probeFall(page: Page, maxMs: number, prefix: string) {
  await page.keyboard.down("ArrowUp");
  const started = Date.now();
  const samples: any[] = [];
  let fell = false;
  while (Date.now() - started < maxMs) {
    await page.waitForTimeout(100);
    const row = await page.evaluate(() => {
      const w = window as any; const snap = w.kartGame.snapshot(); const state = w.__kartDebug.game.vehicle.state; const route = w.__kartDebug.world.route;
      const sample = route.query(state.x, state.z, w.__kartDebug.game.routeHint ?? 0, state.y);
      const deck = w.__kartDebug.world.collision.groundHeight(state.x, state.y + 0.3, state.z, state.y + 4);
      return { t: +state.time.toFixed(2), s: +sample.s.toFixed(2), x: +state.x.toFixed(2), y: +state.y.toFixed(2), z: +state.z.toFixed(2), speed: +Math.hypot(state.speed, state.lateralSpeed).toFixed(1), grounded: state.suspension?.grounded ?? null, surfaceHeight: state.suspension?.surfaceHeight ?? null, deck: deck === null ? null : +deck.toFixed(2), collisions: state.collisionCount, lap: snap.lap, phase: snap.phase };
    });
    samples.push(row);
    if (!fell && row.grounded === false && row.deck === null) {
      fell = true;
      await page.screenshot({ path: `/tmp/town-qa/${prefix}-fall.png` });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `/tmp/town-qa/${prefix}-fall-600.png` });
    }
    if (fell && Date.now() - started > 2500) break;
  }
  await page.keyboard.up("ArrowUp");
  return samples;
}

test("village_I02 underpass cotton6 teleport probe", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I02");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const placed = await teleportToRoute(page, 1935, 32);
    await page.waitForTimeout(500);
    const samples = await probeFall(page, 7000, "I02-cotton6-probe");
    const { writeFileSync } = await import("node:fs");
    writeFileSync("/tmp/town-qa/I02-cotton6-probe.json", JSON.stringify({ placed, samples }, null, 1));
    console.log("I02_COTTON6_PROBE", JSON.stringify({ placed, firstAir: samples.find(s => s.grounded === false), last: samples.at(-1), count: samples.length }));
  } finally { await page.close(); }
});

test("village_I01 bridge-end cotton6 teleport probe", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await openRoom(page);
    await selectTrack(page, "village_I01");
    await selectKart(page, "cotton6");
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const placed = await teleportToRoute(page, 1450, 24);
    await page.waitForTimeout(500);
    const samples = await recordDrive(page, 8000);
    await page.screenshot({ path: "/tmp/town-qa/I01-cotton6-probe-after.png" });
    const { writeFileSync } = await import("node:fs");
    writeFileSync("/tmp/town-qa/I01-cotton6-probe.json", JSON.stringify({ placed, samples }, null, 1));
    console.log("I01_COTTON6_PROBE", JSON.stringify({ placed, last: samples.at(-1), minSpeed: Math.min(...samples.map(s => s.speed)), count: samples.length }));
  } finally { await page.close(); }
});
