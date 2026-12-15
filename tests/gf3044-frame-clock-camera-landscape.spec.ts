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
    name: "three kernels + frame clock",
    query: "?gf3044Wasm=1&gf3044WasmFrameClock=1",
    clock: true,
    camera: false,
  },
  {
    name: "three kernels + camera",
    query: "?gf3044Wasm=1&gf3044WasmCamera=1",
    clock: false,
    camera: true,
  },
  {
    name: "three kernels + frame clock + camera",
    query: "?gf3044Wasm=1&gf3044WasmFrameClock=1&gf3044WasmCamera=1",
    clock: true,
    camera: true,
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
  vite = await startIsolatedViteServer("gf3044-frame-clock-camera-landscape", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = vite.resolvedUrls!.local[0];
  console.log(`[gf3044-frame-clock-camera-landscape] Vite listening at ${url}`);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

async function openRoom(page: Page, query: string) {
  await page.goto(`${url}${query}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.locator('[data-screen="room"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "开始 F5", exact: true }))
    .toBeEnabled();
}

function gameState(page: Page) {
  return page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    const camera = (window as any).__kartDebug.camera;
    return {
      snapshot: (window as any).kartGame.snapshot(),
      clock: (window as any).kartGame.frameClock(),
      stats: (window as any).kartGame.gf3044WasmStats(),
      input: game.input.snapshot(),
      suspended: game.orientationSuspended as boolean,
      camera: {
        position: camera.position.toArray() as number[],
        quaternion: camera.quaternion.toArray() as number[],
        fov: camera.fov as number,
      },
    };
  });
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
    test(`${mode.name} ${viewport.width}x${viewport.height}: F5, camera and clock gates`, async ({ browser }) => {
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
        const initial = await gameState(page);
        expect(initial.clock.enabled).toBe(mode.clock);
        expect(initial.clock.active).toBe(false);
        expect(initial.snapshot.wasmCameraPath).toBe(
          mode.camera ? "ts-fallback" : "ts",
        );

        await page.keyboard.press("F5");
        await page.waitForFunction(() =>
          (window as any).kartGame.snapshot().phase === "countdown");
        if (mode.clock) {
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
        await page.waitForTimeout(200);
        const countdownGate = await gameState(page);
        await page.waitForTimeout(900);
        const countdownAfter = await gameState(page);
        expect(countdownAfter.snapshot.phase).toBe("countdown");
        expect(countdownAfter.camera).toEqual(countdownGate.camera);
        expect(countdownAfter.input).toEqual(emptyInput);

        await page.setViewportSize(viewport);
        await expect(page.locator(".orientation-gate")).toBeHidden();
        await page.waitForFunction(() =>
          (window as any).kartGame.snapshot().phase === "racing", null, {
          timeout: 30_000,
        });
        if (mode.clock) {
          await expect.poll(
            () => page.evaluate(() =>
              (window as any).kartGame.frameClock().active),
            { timeout: 10_000 },
          ).toBe(true);
        } else {
          expect(await page.evaluate(() =>
            (window as any).kartGame.frameClock().active)).toBe(false);
        }
        if (mode.camera) {
          await expect.poll(
            () => page.evaluate(() =>
              (window as any).kartGame.snapshot().wasmCameraPath),
            { timeout: 30_000 },
          ).toBe("wasm");
        } else {
          expect(await page.evaluate(() =>
            (window as any).kartGame.snapshot().wasmCameraPath)).toBe("ts");
        }

        releaseThrottle = await holdTouch(page, '[data-control="throttle"]');
        await page.waitForFunction(() =>
          (window as any).kartGame.snapshot().speedKmh > 5);
        await expect.poll(() => page.evaluate(() => {
          const stats = (window as any).kartGame.gf3044WasmStats();
          const lateral = stats.lateral.executedByMode as number[];
          return lateral.reduce((sum, value) => sum + value, 0) +
            stats.drivetrain.executed;
        }), { timeout: 30_000 }).toBeGreaterThan(0);

        const racingBefore = await gameState(page);
        expect(racingBefore.input.throttle).toBe(true);

        await page.setViewportSize(PORTRAIT);
        await expect(page.locator(".orientation-gate")).toBeVisible();
        await expect.poll(() => page.evaluate(() =>
          (window as any).__kartDebug.game.orientationSuspended)).toBe(true);
        await page.waitForTimeout(200);
        const racingGate = await gameState(page);
        await page.waitForTimeout(900);
        const racingPaused = await gameState(page);
        expect(racingPaused.snapshot.phase).toBe("racing");
        expect(racingPaused.suspended).toBe(true);
        expect(racingPaused.snapshot.time).toBe(racingGate.snapshot.time);
        expect(racingPaused.snapshot.x).toBe(racingGate.snapshot.x);
        expect(racingPaused.snapshot.z).toBe(racingGate.snapshot.z);
        expect(racingPaused.camera).toEqual(racingGate.camera);
        expect(racingPaused.input).toEqual(emptyInput);
        if (mode.clock) {
          expect(racingPaused.clock.stats.frames).toBe(
            racingGate.clock.stats.frames,
          );
        }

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
        if (mode.clock) {
          expect(resumed.clock.active).toBe(true);
          expect(resumed.clock.stats.maxStepMs).toBeLessThanOrEqual(2 + 1e-9);
        }
        if (mode.camera) {
          expect(resumed.snapshot.wasmCameraPath).toBe("wasm");
        } else {
          expect(resumed.snapshot.wasmCameraPath).toBe("ts");
        }
        await releaseThrottle();
        releaseThrottle = async () => {};
        expect(errors).toEqual([]);
      } finally {
        await releaseThrottle().catch(() => {});
        await page.close();
      }
    });
  }
}
