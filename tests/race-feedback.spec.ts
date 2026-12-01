import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer } from "vite";

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((path): path is string => !!path && existsSync(path));
}

async function earnNitro(page: Page) {
  await page.evaluate(() => {
    const vehicle = (window as any).__kartDebug.game.vehicle;
    vehicle.committedGauge = vehicle.configuration.driftMaxGauge;
  });
}

// Jump between points on the real racing line. The running Game loop, lap
// gate and HUD still handle every transition.
async function positionOnLap(page: Page, fraction: number) {
  await page.evaluate((progress) => {
    const { game, world: { route, collision } } = (window as any).__kartDebug;
    const index = route.points.findIndex((point: { s: number }) => point.s >= progress * route.length);
    const { p: [x, routeHeight, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, routeHeight, z);
    if (y === null) throw new Error("Lap feedback fixture has no road at target progress");
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]));
  }, fraction);
  await page.waitForFunction((progress) => {
    const { game, world: { route } } = (window as any).__kartDebug;
    return Math.abs(game.previousProgress / route.length - progress) < .01;
  }, fraction);
}

test("nitro flashes at the gauge and slot, and lap and finish cues use the race HUD", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: 5190, hmr: false } });
  let browser: Browser | undefined;
  try {
    await vite.listen();
    browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: "no-preference" });
      page.setDefaultTimeout(15_000);
      await page.goto(vite.resolvedUrls!.local[0]);
      await page.locator('[data-menu-action="room"]').first().click();
      await page.locator('[data-menu-action="start"]').click();
      await page.waitForFunction(() => {
        const state = (window as any).kartGame.snapshot();
        return state.phase === "racing" && state.time > 1.35;
      });

      const callout = page.locator("[data-race-callout]");
      const activeSlot = page.locator('[data-item-slot="0"]');
      const reserveSlot = page.locator('[data-item-slot="1"]');
      const nitroReady = page.locator("[data-nitro-ready]");
      const nitroFlash = page.locator("[data-nitro-flash]");
      const itemTip = page.locator("[data-item-tip]");
      const result = page.locator("[data-result-overlay]");
      const capture = async (kind: string, label: string) => {
        await expect(callout).toHaveAttribute("data-kind", kind);
        await expect(callout).toHaveRole("status");
        await expect(callout.locator("[data-race-callout-label]")).toHaveText(label);
        await expect(callout).toBeVisible();
        await page.waitForFunction(() => {
          const art = document.querySelector(".race-callout-art");
          return !!art && !art.getAnimations().some(animation => animation.playState === "running");
        });
        const bounds = await callout.boundingBox();
        expect(bounds?.x).toBeGreaterThan(0);
        expect(bounds!.x + bounds!.width).toBeLessThan(viewport.width);
        await testInfo.attach(`${viewport.width}-${kind}`, { body: await page.screenshot(), contentType: "image/png" });
      };

      await expect(nitroReady).toBeHidden();
      await expect(itemTip).toBeVisible();
      await earnNitro(page);
      await page.waitForFunction(() => {
        const flash = document.querySelector("[data-nitro-flash]");
        const slot = document.querySelector('[data-item-slot="0"]');
        return flash && Number(getComputedStyle(flash).opacity) > 0.15 &&
          slot?.getAnimations().some(animation => animation.playState === "running");
      });
      await expect(activeSlot).toHaveAttribute("aria-label", "氮气已就绪");
      await expect(nitroReady).toHaveRole("status");
      await expect(nitroReady).toHaveText("氮气就绪");
      await expect(nitroReady).toBeVisible();
      await expect(itemTip).toBeHidden();
      await expect(callout).toBeHidden();
      await expect(nitroFlash).toHaveCSS("opacity", "0");
      const slotBounds = (await activeSlot.boundingBox())!;
      const readyBounds = (await nitroReady.boundingBox())!;
      expect(readyBounds.y).toBeGreaterThanOrEqual(slotBounds.y + slotBounds.height);
      expect(readyBounds.x).toBeGreaterThanOrEqual(0);
      expect(readyBounds.x + readyBounds.width).toBeLessThan(viewport.width);
      expect(readyBounds.x + readyBounds.width / 2).toBeCloseTo(slotBounds.x + slotBounds.width / 2, 0);
      await testInfo.attach(`${viewport.width}-nitro`, { body: await page.screenshot(), contentType: "image/png" });

      await page.keyboard.down("ArrowUp");
      await page.keyboard.down("Control");
      await page.waitForFunction(() => (window as any).kartGame.snapshot().nitroCount === 1);
      await page.keyboard.up("Control");
      await page.keyboard.up("ArrowUp");
      await expect(activeSlot).toHaveAttribute("aria-label", "空道具栏");
      await expect(nitroReady).toBeHidden();
      await expect(callout).toBeHidden();

      await positionOnLap(page, .5);
      await positionOnLap(page, .96);
      await positionOnLap(page, .02);
      await capture("last-lap", "最后一圈");
      await expect(page.locator("[data-lap]")).toHaveText("2");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await earnNitro(page);
      await expect(activeSlot).toHaveAttribute("aria-label", "氮气已就绪");
      await expect(nitroReady).toBeVisible();
      await expect(nitroFlash).toHaveCSS("opacity", "0");
      expect(await activeSlot.evaluate(slot => slot.getAnimations().length)).toBe(0);
      await expect(callout).toHaveAttribute("data-kind", "last-lap");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await earnNitro(page);
      await expect(reserveSlot).toHaveAttribute("aria-label", "氮气已就绪");
      await expect(nitroReady).toBeVisible();

      await positionOnLap(page, .5);
      await positionOnLap(page, .96);
      await positionOnLap(page, .02);
      await expect(result).toBeHidden();
      await capture("finish", "比赛完成");
      await expect(nitroReady).toBeHidden();
      await expect(itemTip).toBeHidden();
      await expect(result).toBeVisible();
      await expect(result.locator(".lap-row")).toHaveCount(2);
      await expect(callout).toBeHidden();
      await result.locator('[data-modal-action="restart"]').click();
      await expect(activeSlot).toHaveAttribute("aria-label", "空道具栏");
      await expect(reserveSlot).toHaveAttribute("aria-label", "空道具栏");
      await expect(nitroReady).toBeHidden();
      await expect(callout).toBeHidden();
      await page.evaluate(() => (window as any).kartGame.quit());
      await page.close();
    }
  } finally {
    await browser?.close();
    await vite.close();
  }
});
