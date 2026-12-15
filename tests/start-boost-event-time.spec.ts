import { existsSync, writeFileSync } from "node:fs";
import type { CDPSession, Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const landscape = { width: 844, height: 390 };
const portrait = { width: 390, height: 844 };
const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find((candidate) => candidate && existsSync(candidate));
let vite: ViteDevServer | undefined;
let url: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });
test.beforeAll(async () => {
  if (process.env.START_BOOST_TEST_URL) {
    url = process.env.START_BOOST_TEST_URL;
  } else {
    vite = await startIsolatedViteServer("start-boost-event-time", {
      logLevel: "silent",
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    url = vite.resolvedUrls!.local[0];
  }
  console.log(`[start-boost-event-time] ${url}`);
});
test.afterAll(async () => { await vite?.close(); });

async function enterPractice(page: Page, touch: boolean, query = "") {
  await page.goto(url + query);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.locator('[data-menu-action="tracks"]').first().click();
  await page.getByRole("searchbox", { name: "搜索全部赛道" }).fill("castle_I01");
  await page.locator('[data-track-id="castle_I01"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.locator('[data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill("cotton6");
  await page.locator('[data-kart-id="cotton6"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  if (touch) await page.locator('[data-menu-action="start"]').tap();
  else await page.keyboard.press("F5");
  await waitForPhase(page, "countdown");
  await page.evaluate(() => {
    const debug = (window as any).__kartDebug;
    const game = debug.game;
    let eventOrder = 0;
    const eventSample = (event: KeyboardEvent | PointerEvent) => ({
      at: event.timeStamp,
      callbackAt: performance.now(),
      trusted: event.isTrusted,
      device: event instanceof PointerEvent ? event.pointerType : "keyboard",
      pointerId: event instanceof PointerEvent ? event.pointerId : undefined,
      phase: game.phase,
      order: eventOrder++,
      throttleBefore: game.input.snapshot().throttle,
    });
    type InputSample = ReturnType<typeof eventSample> & { productAt?: number };
    type StepSample = { simMs: number; wallAt: number };
    const trace = {
      events: [] as InputSample[], releases: [] as InputSample[],
      steps: [] as StepSample[], ignition: [] as StepSample[],
    };
    (window as any).startBoostTrace = trace;
    window.addEventListener("pointerdown", (event) => {
      if ((event.target as Element)?.closest('[data-control="throttle"]')) {
        trace.events.push(eventSample(event));
      }
    }, true);
    window.addEventListener("pointerup", (event) => {
      if ((event.target as Element)?.closest('[data-control="throttle"]')) {
        trace.releases.push(eventSample(event));
      }
    }, true);
    window.addEventListener("keydown", (event) => {
      if (event.code === "ArrowUp") trace.events.push(eventSample(event));
    }, true);
    const input = game.input;
    const recordChange = input.recordChange;
    input.recordChange = function (...args: unknown[]) {
      const previous = this.changes.at(-1);
      recordChange.apply(this, args);
      const queued = this.changes.at(-1);
      const event = trace.events.at(-1);
      if (event && queued !== previous && queued?.keys.throttle && !event.productAt) {
        event.productAt = queued.at;
      }
    };
    const watchVehicle = () => {
      const vehicle = game.vehicle;
      if ((window as any).kartGame.snapshot().physicsEngine === "kartsim") {
        const step = vehicle.step;
        vehicle.step = function (seconds: number, input: { throttle?: number }) {
          const { time, boostCount } = this.state;
          const sample = { simMs: time * 1000, wallAt: performance.now() };
          step.call(this, seconds, input);
          if (input.throttle && !trace.steps.length) trace.steps.push(sample);
          if (this.state.boostCount > boostCount) trace.ignition.push(sample);
        };
        return;
      }
      const original = vehicle.substep;
      vehicle.substep = function (input: { throttle?: number }, ...rest: unknown[]) {
        const simMs = this.elapsedSeconds * 1000;
        const wallAt = performance.now();
        const before = this.boostActivations;
        original.call(this, input, ...rest);
        if (input.throttle && !trace.steps.length) trace.steps.push({ simMs, wallAt });
        if (this.boostActivations > before) trace.ignition.push({ simMs, wallAt });
      };
    };
    watchVehicle();
    const resetRaceState = game.resetRaceState;
    game.resetRaceState = function (...args: unknown[]) {
      resetRaceState.apply(this, args);
      eventOrder = 0;
      trace.events.length = trace.releases.length = trace.steps.length = trace.ignition.length = 0;
      watchVehicle();
    };
  });
}

function waitForPhase(page: Page, phase: string) {
  return page.waitForFunction((expected) => (window as any).kartGame.snapshot().phase === expected, phase);
}

function read(page: Page) {
  return page.evaluate(() => {
    const { game, kartView } = (window as any).__kartDebug;
    return {
      goAt: game.startBoostGoAt as number,
      startWindowMs: game.vehicle.tuning.startBoostWindow * 1000,
      count: game.vehicle.state.boostCount as number,
      time: game.vehicle.state.time as number,
      kind: game.vehicle.state.boostKind as string,
      throttle: game.input.snapshot().throttle as boolean,
      clockActive: (window as any).kartGame.frameClock().active as boolean,
      track: (window as any).kartGame.snapshot().track as string,
      kart: (window as any).kartGame.snapshot().kart as string,
      flames: kartView.exhaust.flames.filter((flame: any) => flame.root.visible)
        .map((flame: any) => flame.port.name) as string[],
      trace: (window as any).startBoostTrace,
    };
  });
}

async function touchDown(page: Page, session: CDPSession, goDeltaMs?: number) {
  const box = (await page.locator('[data-control="throttle"]').boundingBox())!;
  const timestamp = goDeltaMs === undefined ? undefined : await page.evaluate((delta) =>
    (performance.timeOrigin + (window as any).__kartDebug.game.startBoostGoAt + delta) / 1000,
  goDeltaMs);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    timestamp,
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 }],
  });
}

function touchUp(session: CDPSession) {
  return session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

function waitForRaceTime(page: Page, seconds: number) {
  return page.waitForFunction((time) => {
    const snapshot = (window as any).kartGame.snapshot();
    return snapshot.phase === "racing" && snapshot.time > time;
  }, seconds);
}

const gf3044 = "?gf3044Wasm=1&gf3044WasmCamera=1";
for (const [engine, query] of [
  ["KartSim", ""],
  ["fixed TS steps", gf3044],
  ["WASM clock", gf3044 + "&gf3044WasmFrameClock=1"],
] as const) {
  test(`trusted touch delivers an in-window edge after 100 ms (${engine})`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const page = await browser.newPage({ viewport: landscape, isMobile: true, hasTouch: true });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    try {
      const session = await page.context().newCDPSession(page);
      await enterPractice(page, true, query);
      await waitForRaceTime(page, 0.125);
      await touchDown(page, session, 93.7);
      // The start boost can expire between two browser round trips.
      let sample!: Awaited<ReturnType<typeof read>>;
      await expect.poll(async () => {
        sample = await read(page);
        return sample.flames;
      }, { intervals: [16, 32] }).toEqual(["mod1c", "mod1d"]);
      expect(sample).toMatchObject({
        track: "castle_I01", kart: "cotton6", startWindowMs: 100, count: 1,
        kind: "start", clockActive: engine === "WASM clock",
      });
      const [event] = sample.trace.events;
      expect(event).toMatchObject({ trusted: true, device: "touch" });
      expect(event.at - sample.goAt).toBeCloseTo(93.7, 0);
      expect(event.productAt).toBe(event.at);
      expect(event.callbackAt - sample.goAt).toBeGreaterThan(100);
      expect(sample.trace.steps[0].simMs).toBeGreaterThan(100);
      expect(sample.trace.ignition[0].simMs).toBeGreaterThan(100);
      await page.screenshot({ path: testInfo.outputPath("castle-cotton6-double-flame.png") });
      await touchUp(session);
      // Deliver another eligible timestamp after the initial boost has expired.
      await waitForRaceTime(page, 0.75);
      await expect.poll(async () => (await read(page)).kind).toBe("none");
      await touchDown(page, session, 97);
      await touchUp(session);
      await page.waitForFunction(() => {
        const { game } = (window as any).__kartDebug;
        const event = (window as any).startBoostTrace.events[1];
        return event && game.lastFrame > event.callbackAt;
      });
      const afterRepress = await read(page);
      expect(afterRepress.count).toBe(1);
      expect(afterRepress.trace.events).toHaveLength(2);
      expect(afterRepress.trace.ignition).toHaveLength(1);
      expect(errors).toEqual([]);
      writeFileSync(testInfo.outputPath("timing.json"), JSON.stringify({
        ...sample, afterRepress: afterRepress.trace, errors,
      }, null, 2));
    } finally {
      await page.close();
    }
  });
}

test("a late touch outside the GO window stays ineligible with physics still inside", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: landscape, isMobile: true, hasTouch: true });
  try {
    const session = await page.context().newCDPSession(page);
    await enterPractice(page, true);
    await page.evaluate(() => new Promise<void>((resolve) => {
      const game = (window as any).__kartDebug.game;
      function waitForGo() {
        if (game.phase !== "racing") {
          requestAnimationFrame(waitForGo);
          return;
        }
        cancelAnimationFrame(game.animationFrame);
        resolve();
      }
      requestAnimationFrame(waitForGo);
    }));
    await page.waitForFunction(() => performance.now() - (window as any).__kartDebug.game.startBoostGoAt > 150);
    await touchDown(page, session, 120);
    await page.evaluate(() => {
      const game = (window as any).__kartDebug.game;
      game.lastFrame = performance.now();
      game.animationFrame = requestAnimationFrame(game.frame);
    });
    await waitForRaceTime(page, 0.25);
    const sample = await read(page);
    expect(sample.count).toBe(0);
    expect(sample.flames).toEqual([]);
    expect(sample.trace.events[0].at - sample.goAt).toBeCloseTo(120, 0);
    expect(sample.trace.steps[0].simMs).toBeLessThan(100);
    await page.screenshot({ path: testInfo.outputPath("castle-cotton6-late-no-flame.png") });
    writeFileSync(testInfo.outputPath("timing.json"), JSON.stringify(sample, null, 2));
    await touchUp(session);
  } finally {
    await page.close();
  }
});

test("a trusted countdown tap released before GO still earns one start boost", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: landscape, isMobile: true, hasTouch: true });
  let beforeGo: Awaited<ReturnType<typeof read>> | undefined;
  let sample: Awaited<ReturnType<typeof read>> | undefined;
  try {
    await enterPractice(page, true);
    await page.evaluate(() => {
      const game = (window as any).__kartDebug.game;
      cancelAnimationFrame(game.animationFrame);
    });
    await page.locator('[data-control="throttle"]').tap();
    beforeGo = await read(page);
    expect(beforeGo.throttle).toBe(false);
    expect(beforeGo.trace.events).toHaveLength(1);
    expect(beforeGo.trace.releases).toHaveLength(1);
    const [press] = beforeGo.trace.events;
    const [release] = beforeGo.trace.releases;
    const touchInCountdown = { trusted: true, device: "touch", phase: "countdown" };
    expect(press).toMatchObject({ ...touchInCountdown, order: 0, throttleBefore: false });
    expect(release).toMatchObject({
      ...touchInCountdown, pointerId: press.pointerId, order: 1, throttleBefore: true,
    });
    expect(press.productAt).toBe(press.at);

    await page.evaluate(async (releaseAt) => {
      const game = (window as any).__kartDebug.game;
      const targetGoAt = releaseAt + 15;
      const waitMs = targetGoAt - performance.now();
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      game.input.discardTransitions(true);
      const overshoot = Math.max(0, performance.now() - targetGoAt);
      game.updateGrid(6.6 - game.gridElapsed + overshoot / 1000);
      game.lastFrame = performance.now();
      game.animationFrame = requestAnimationFrame(game.frame);
    }, release.at);
    await waitForRaceTime(page, 0.2);
    sample = await read(page);
    expect(sample.startWindowMs).toBe(100);
    expect(press.at - sample.goAt).toBeGreaterThanOrEqual(-sample.startWindowMs);
    expect(press.at).toBeLessThanOrEqual(release.at);
    expect(release.at).toBeLessThan(sample.goAt);
    expect(sample.count).toBe(1);
    expect(sample.throttle).toBe(false);
    expect(sample.trace.steps).toEqual([]);
  } finally {
    try {
      const lastSample = sample ?? await read(page).catch(() => null);
      writeFileSync(testInfo.outputPath("timing.json"), JSON.stringify({
        ...lastSample, beforeGo,
      }, null, 2));
    } finally {
      await page.close();
    }
  }
});

test("countdown hold, rotation and pause clear old input, and restart accepts a fresh keyboard edge", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: landscape, isMobile: true, hasTouch: true });
  try {
    const session = await page.context().newCDPSession(page);
    await enterPractice(page, true);
    await touchDown(page, session);
    await waitForRaceTime(page, 0.16);
    const longHold = await read(page);
    expect(longHold.count).toBe(0);
    expect(longHold.throttle).toBe(true);
    expect(longHold.trace.events[0].at - longHold.goAt).toBeLessThan(-100);
    await page.locator('[data-hud-action="pause"]').tap();
    await waitForPhase(page, "paused");
    await touchUp(session);
    await page.setViewportSize(portrait);
    await expect(page.locator(".orientation-gate")).toBeVisible();
    await page.setViewportSize(landscape);
    await expect(page.locator(".orientation-gate")).toBeHidden();
    const paused = await read(page);
    expect(paused.throttle).toBe(false);
    expect(paused.count).toBe(0);
    await page.getByRole("button", { name: "继续比赛" }).tap();
    await waitForPhase(page, "racing");
    await touchDown(page, session, 80);
    expect((await read(page)).throttle).toBe(false);
    await touchUp(session);
    await waitForRaceTime(page, paused.time + 0.15);
    expect((await read(page)).count).toBe(0);
    await page.locator('[data-hud-action="pause"]').tap();
    await waitForPhase(page, "paused");
    await page.getByRole("button", { name: "重新开始" }).tap();
    await waitForPhase(page, "countdown");
    await waitForRaceTime(page, 0.13);
    const timestamp = await page.evaluate(() =>
      (performance.timeOrigin + (window as any).__kartDebug.game.startBoostGoAt + 90) / 1000);
    await session.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown", code: "ArrowUp", key: "ArrowUp", windowsVirtualKeyCode: 38, timestamp,
    });
    await expect.poll(async () => (await read(page)).count).toBe(1);
    const restarted = await read(page);
    const key = restarted.trace.events.at(-1);
    expect(key).toMatchObject({ trusted: true, device: "keyboard" });
    expect(key.at - restarted.goAt).toBeCloseTo(90, 0);
    expect(key.productAt).toBe(key.at);
    expect(restarted.trace.ignition[0].simMs).toBeGreaterThan(100);
    await session.send("Input.dispatchKeyEvent", {
      type: "keyUp", code: "ArrowUp", key: "ArrowUp", windowsVirtualKeyCode: 38,
    });
    writeFileSync(testInfo.outputPath("timing.json"), JSON.stringify({ longHold, paused, restarted }, null, 2));
  } finally {
    await page.close();
  }
});
