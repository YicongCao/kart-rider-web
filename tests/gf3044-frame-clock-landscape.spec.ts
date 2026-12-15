import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const LANDSCAPES = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
] as const;
const PORTRAIT = { width: 390, height: 844 };
const MODES = [
  {
    name: "race core",
    query: "?gf3044WasmRaceCore=1",
    frameClock: false,
    wasm: true,
  },
  {
    name: "three kernels + frame clock",
    query: "?gf3044Wasm=1&gf3044WasmFrameClock=1",
    frameClock: true,
    wasm: true,
  },
  {
    name: "default",
    query: "",
    frameClock: false,
    wasm: false,
  },
  {
    name: "three kernels, frame clock explicitly off",
    query: "?gf3044Wasm=1&gf3044WasmFrameClock=0",
    frameClock: false,
    wasm: true,
  },
] as const;

const emptyInput = {
  throttle: false,
  brake: false,
  steer: 0,
  drift: false,
  boost: false,
};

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
  vite = await startIsolatedViteServer("gf3044-frame-clock-landscape", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = vite.resolvedUrls!.local[0];
  console.log(`[gf3044-frame-clock-landscape] Vite listening at ${url}`);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

async function openRoom(page: Page, query: string) {
  await page.goto(`${url}${query}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.locator('[data-screen="room"]')).toBeVisible();
  await expect(
    page.getByRole("button", { name: "开始 F5", exact: true }),
  ).toBeEnabled();
}

function gameState(page: Page) {
  return page.evaluate(() => ({
    snapshot: (window as any).kartGame.snapshot(),
    clock: (window as any).kartGame.frameClock(),
    input: (window as any).__kartDebug.game.input.snapshot(),
    suspended: (window as any).__kartDebug.game.orientationSuspended as boolean,
    gridElapsed: (window as any).__kartDebug.game.gridElapsed as number,
  }));
}

async function holdTouch(page: Page, selector: string) {
  const target = page.locator(selector);
  const box = (await target.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  return async () => {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await session.detach();
  };
}

for (const viewport of LANDSCAPES) {
  for (const mode of MODES) {
    test(`${mode.name} ${viewport.width}x${viewport.height}: countdown and racing freeze without catch-up or ghost input`, async ({ browser }) => {
      test.setTimeout(180_000);
      const page = await browser.newPage({
        viewport,
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let releaseThrottle: () => Promise<void> = async () => {};

      try {
        await openRoom(page, mode.query);
        const initialClock = await page.evaluate(() =>
          (window as any).kartGame.frameClock());
        expect(initialClock.enabled).toBe(mode.frameClock);
        expect(initialClock.active).toBe(false);

        await page.locator('[data-menu-action="start"]').tap();
        await page.waitForFunction(() =>
          (window as any).kartGame.snapshot().phase === "countdown");
        await page.waitForFunction(() =>
          (window as any).__kartDebug.game.gridElapsed > 1.2);
        if (mode.frameClock) {
          await expect.poll(
            () => page.evaluate(() =>
              (window as any).kartGame.frameClock().moduleReady),
            { timeout: 30_000 },
          ).toBe(true);
        }

        await page.setViewportSize(PORTRAIT);
        await expect(page.locator(".orientation-gate")).toBeVisible();
        await expect.poll(() => page.evaluate(() =>
          (window as any).__kartDebug.game.orientationSuspended)).toBe(true);
        const countdownGate = await gameState(page);
        await page.waitForTimeout(900);
        const countdownAfter = await gameState(page);
        expect(countdownAfter.snapshot.phase).toBe("countdown");
        expect(countdownAfter.gridElapsed).toBe(countdownGate.gridElapsed);
        expect(countdownAfter.input).toEqual(emptyInput);

        await page.keyboard.down("ArrowUp");
        await page.keyboard.up("ArrowUp");
        await page.touchscreen.tap(PORTRAIT.width / 2, PORTRAIT.height - 80);
        await page.waitForTimeout(150);
        const countdownAfterInput = await gameState(page);
        expect(countdownAfterInput.gridElapsed).toBe(countdownGate.gridElapsed);
        expect(countdownAfterInput.input).toEqual(emptyInput);

        await page.setViewportSize(viewport);
        await expect(page.locator(".orientation-gate")).toBeHidden();
        await page.waitForFunction(() =>
          (window as any).kartGame.snapshot().phase === "racing", null, {
          timeout: 30_000,
        });
        if (mode.frameClock) {
          await expect.poll(
            () => page.evaluate(() =>
              (window as any).kartGame.frameClock().active),
            { timeout: 10_000 },
          ).toBe(true);
        } else {
          expect(await page.evaluate(() =>
            (window as any).kartGame.frameClock().active)).toBe(false);
        }

        releaseThrottle = await holdTouch(page, '[data-control="throttle"]');
        await page.waitForFunction(() =>
          (window as any).kartGame.snapshot().speedKmh > 5);
        const racingBefore = await gameState(page);
        if (mode.name === "race core") {
          expect(await page.evaluate(() =>
            (window as any).kartGame.gf3044RaceCoreSnapshot().vehicle.throttle)).toBe(1);
        }
        expect(racingBefore.input.throttle).toBe(true);
        expect(racingBefore.suspended).toBe(false);

        await page.setViewportSize(PORTRAIT);
        await expect(page.locator(".orientation-gate")).toBeVisible();
        await expect.poll(() => page.evaluate(() =>
          (window as any).__kartDebug.game.orientationSuspended)).toBe(true);
        const racingGate = await gameState(page);
        const clockAtGate = racingGate.clock;
        await page.waitForTimeout(900);
        const racingPaused = await gameState(page);
        expect(racingPaused.snapshot.phase).toBe("racing");
        expect(racingPaused.suspended).toBe(true);
        expect(racingPaused.snapshot.time).toBe(racingGate.snapshot.time);
        expect(racingPaused.snapshot.x).toBe(racingGate.snapshot.x);
        expect(racingPaused.snapshot.z).toBe(racingGate.snapshot.z);
        expect(racingPaused.input).toEqual(emptyInput);
        if (mode.frameClock) {
          expect(racingPaused.clock.stats.frames).toBe(
            clockAtGate.stats.frames,
          );
        }

        await page.keyboard.down("ArrowUp");
        await page.keyboard.up("ArrowUp");
        await page.touchscreen.tap(PORTRAIT.width / 2, PORTRAIT.height - 80);
        await page.waitForTimeout(150);
        const racingAfterInput = await gameState(page);
        expect(racingAfterInput.snapshot.time).toBe(racingGate.snapshot.time);
        expect(racingAfterInput.input).toEqual(emptyInput);

        await page.setViewportSize(viewport);
        await expect(page.locator(".orientation-gate")).toBeHidden();
        await page.waitForTimeout(700);
        const resumed = await gameState(page);
        expect(resumed.suspended).toBe(false);
        expect(resumed.snapshot.phase).toBe("racing");
        expect(resumed.snapshot.time).toBeGreaterThan(
          racingGate.snapshot.time + 0.25,
        );
        expect(resumed.snapshot.time).toBeLessThan(
          racingGate.snapshot.time + 1.5,
        );
        expect(resumed.input).toEqual(emptyInput);
        if (mode.name === "race core") {
          expect(await page.evaluate(() =>
            (window as any).kartGame.gf3044RaceCoreSnapshot().vehicle.throttle)).toBe(0);
        }
        if (mode.frameClock) {
          expect(resumed.clock.active).toBe(true);
          expect(resumed.clock.stats.maxStepMs).toBeLessThanOrEqual(2 + 1e-9);
          expect(resumed.clock.stats.tailSteps).toBeGreaterThan(0);
        }
        await releaseThrottle();
        releaseThrottle = async () => {};

        await page.locator('[data-hud-action="pause"]').tap();
        const pause = page.getByRole("dialog", { name: "菜单", exact: true });
        await expect(pause).toBeVisible();
        const paused = await gameState(page);
        await page.setViewportSize(PORTRAIT);
        await expect(page.locator(".orientation-gate")).toBeVisible();
        await page.setViewportSize(viewport);
        await expect(page.locator(".orientation-gate")).toBeHidden();
        await expect(pause).toBeVisible();
        expect(await page.evaluate(() =>
          (window as any).kartGame.snapshot().phase)).toBe("paused");
        expect((await gameState(page)).snapshot.time).toBe(paused.snapshot.time);
        expect(errors).toEqual([]);
      } finally {
        await releaseThrottle().catch(() => {});
        await page.close();
      }
    });
  }
}
