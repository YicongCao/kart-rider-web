import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

let server: ViteDevServer;
let baseUrl: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-hud-wrongway-reset", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  baseUrl = server.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  server?.httpServer?.closeAllConnections();
  await server?.close();
});

async function enterRace(page: Page) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.waitForFunction(() => (window as any).kartGame?.tracks().includes("village"));
  await page.mouse.click(5, 5);
  await page.evaluate(() => (window as any).kartGame.startTrack("village", "cotton6"));
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
  await page.waitForFunction(() => {
    const state = (window as any).kartGame.snapshot();
    return state.phase === "racing" && state.time > 0.25;
  }, null, { timeout: 30_000 });
}

async function faceWrongWay(page: Page) {
  await page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    const state = game.vehicle.state;
    const sample = game.world.route.query(state.x, state.z, game.routeHint, state.y);
    const yaw = Math.atan2(-sample.forward[0], -sample.forward[2]);
    game.vehicle.resetPose(state.x, state.y, state.z, yaw, 18);
  });
}

async function faceForward(page: Page) {
  await page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    const state = game.vehicle.state;
    const sample = game.world.route.query(state.x, state.z, game.routeHint, state.y);
    const yaw = Math.atan2(sample.forward[0], sample.forward[2]);
    game.vehicle.resetPose(state.x, state.y, state.z, yaw, 18);
  });
}

for (const viewport of [
  { width: 1024, height: 768, mobile: false },
  { width: 844, height: 390, mobile: true },
]) {
  test(`native wrong-way and reset feedback at ${viewport.width}×${viewport.height}`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.mobile,
      reducedMotion: "no-preference",
    });
    const pageErrors: string[] = [];
    const wrongWayImages: string[] = [];
    const wrongWayAudio: string[] = [];
    const resetAudio: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path === "/assets/ui/gf3044/hud/wrongway.png") wrongWayImages.push(path);
      if (path === "/assets/audio/wrongway.flac") wrongWayAudio.push(path);
      if (path === "/assets/audio/reset.flac") resetAudio.push(path);
    });

    try {
      await enterRace(page);

      const wrongWay = page.locator("[data-wrong-way]");
      const flag = wrongWay.locator("img");
      const overlay = page.locator("[data-reset-flash]");
      const hud = page.locator(".race-hud");

      await expect(wrongWay).toHaveClass(/is-hidden/);
      await faceWrongWay(page);
      await expect(wrongWay).toBeVisible();
      await expect(flag).toHaveAttribute("src", "/assets/ui/gf3044/hud/wrongway.png");
      expect(await flag.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight };
      })).toEqual({ width: 128, height: 128 });
      expect((await wrongWay.textContent())?.trim()).toBe("");
      expect(await flag.evaluate((image) => {
        const style = getComputedStyle(image);
        return {
          name: style.animationName,
          duration: style.animationDuration,
          iterations: style.animationIterationCount,
        };
      })).toEqual({ name: "wrongway-pulse", duration: "1s", iterations: "infinite" });

      const box = await wrongWay.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBe(viewport.width === 1024 ? 128 : 84);
      expect(box!.x + box!.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(box!.y).toBeGreaterThan(0);
      expect(box!.y + box!.height).toBeLessThan(viewport.height);
      await expect.poll(() => wrongWayImages.length).toBe(1);
      await expect.poll(() => wrongWayAudio.length).toBe(1);
      await testInfo.attach(`wrongway-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.waitForTimeout(1_200);
      await expect(wrongWay).toBeVisible();
      expect(await flag.evaluate((image) => image.getAnimations()[0]?.playState)).toBe("running");

      await faceForward(page);
      await expect(wrongWay).toBeHidden();
      await expect.poll(() => wrongWayAudio.length).toBe(1);

      await expect(overlay).toBeHidden();
      await page.keyboard.press("r");
      await expect(overlay).toBeVisible();
      await expect(hud).toHaveClass(/is-reset-flash/);
      await expect.poll(() => resetAudio.length).toBe(1);
      expect(await overlay.boundingBox()).toEqual({
        x: 0, y: 0, width: viewport.width, height: viewport.height,
      });
      await testInfo.attach(`reset-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await expect(overlay).toBeHidden({ timeout: 1_000 });
      await expect(hud).not.toHaveClass(/is-reset-flash/);

      await page.evaluate(() => (window as any).__kartDebug.game.resetVehicle(true));
      await expect(overlay).toBeVisible();
      await expect(overlay).toBeHidden({ timeout: 1_000 });

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.keyboard.press("r");
      await page.waitForTimeout(120);
      await expect(overlay).toBeHidden();
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
