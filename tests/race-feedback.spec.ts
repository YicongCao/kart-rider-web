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
async function positionOnLap(page: Page, fraction: number, speed = 0) {
  await page.evaluate(({ progress, speed }) => {
    const { game, world: { route, collision } } = (window as any).__kartDebug;
    const index = route.points.findIndex((point: { s: number }) => point.s >= progress * route.length);
    const { p: [x, routeHeight, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, routeHeight, z);
    if (y === null) throw new Error("Lap feedback fixture has no road at target progress");
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]), speed);
  }, { progress: fraction, speed });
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
    const scenarios = [
      { viewport: { width: 960, height: 720 }, previousBest: null, reducedFinishMotion: false },
      { viewport: { width: 1280, height: 720 }, previousBest: 900_000, reducedFinishMotion: false },
      { viewport: { width: 390, height: 844 }, previousBest: 1, reducedFinishMotion: true },
    ];
    for (const { viewport, previousBest, reducedFinishMotion } of scenarios) {
      const page = await browser.newPage({ viewport, reducedMotion: "no-preference" });
      page.setDefaultTimeout(15_000);
      await page.addInitScript((previousBest) => {
        const key = "kart-rider-remake.records.v1";
        if (previousBest !== null) {
          localStorage.setItem(key, JSON.stringify({ village: { bestTime: previousBest, bestLap: 1, runs: 2 } }));
        }
        const originalPlay = HTMLMediaElement.prototype.play;
        (window as any).playedSounds = [];
        HTMLMediaElement.prototype.play = function () {
          (window as any).playedSounds.push(this.src);
          return originalPlay.call(this);
        };
        const setItem = Storage.prototype.setItem;
        (window as any).recordWrites = 0;
        Storage.prototype.setItem = function (name, value) {
          if (name === key) (window as any).recordWrites++;
          return setItem.call(this, name, value);
        };
      }, previousBest);
      await page.goto(vite.resolvedUrls!.local[0]);
      await page.locator('[data-menu-action="room"]').first().click();
      const useCottonSR = previousBest === null;
      if (useCottonSR) {
        await page.getByLabel("速度频道").selectOption("kr-retro-l3");
        await page.locator('[data-menu-action="karts"]').first().click();
        await page.locator("[data-kart-search]").fill("cotton6");
        await page.locator('[data-kart-id="cotton6"]').click();
        await page.locator('[data-menu-action="apply"]').click();
      }
      await page.locator('[data-menu-action="start"]').click();
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
      expect(await page.evaluate(() => (window as any).kartGame.snapshot().speedChannel))
        .toBe(useCottonSR ? "kr-retro-l3" : "cn-s7");
      await expect(page.locator("[data-lap]")).toHaveText("1");
      const motor = await page.evaluate(() => (window as any).__kartDebug.game.audio.engine.src);
      expect(new URL(motor).pathname).toBe(useCottonSR ? "/assets/audio/cotton6/motor.ogg" : "/assets/audio/engine.ogg");
      await page.waitForFunction(() => {
        const state = (window as any).kartGame.snapshot();
        return state.phase === "racing" && state.time > 1.35;
      });

      await expect(page.locator("[data-lap]")).toHaveText("1");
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
          return art instanceof HTMLImageElement && art.complete && art.naturalWidth > 0;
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
      await page.emulateMedia({ reducedMotion: reducedFinishMotion ? "reduce" : "no-preference" });
      await earnNitro(page);
      await expect(reserveSlot).toHaveAttribute("aria-label", "氮气已就绪");
      await expect(nitroReady).toBeVisible();

      await positionOnLap(page, .5);
      await positionOnLap(page, .96);
      await positionOnLap(page, .02, 32);
      await expect(result).toBeHidden();
      const pose = () => page.evaluate(() => {
        const snapshot = (window as any).kartGame.snapshot();
        const camera = (window as any).__kartDebug.camera.position;
        return { time: snapshot.time, x: snapshot.x, z: snapshot.z, camera: [camera.x, camera.y, camera.z] };
      });
      const start = await pose();
      await capture("finish", "完成");
      await expect(nitroReady).toBeHidden();
      await expect(itemTip).toBeHidden();
      await expect(page.locator("[data-tacho]")).toBeHidden();
      await expect(callout).toBeHidden({ timeout: 4000 });
      const end = await pose();
      expect(end.time).toBe(start.time);
      const displacement = Math.hypot(start.x - end.x, start.z - end.z);
      if (reducedFinishMotion) {
        expect(displacement).toBe(0);
        expect(end.camera).toEqual(start.camera);
      } else {
        expect(displacement).toBeGreaterThan(2);
        expect(end.camera).not.toEqual(start.camera);
      }
      const times = page.locator("[data-finish-times]");
      await expect(times).toBeVisible({ timeout: 4000 });
      const expectedRecord = previousBest === null || start.time * 1000 < previousBest;
      await expect(times).toHaveAttribute("data-record", String(expectedRecord));
      const badge = times.locator("[data-finish-newrecord]");
      if (expectedRecord) await expect(badge).toBeVisible();
      else await expect(badge).toBeHidden();
      if (previousBest === 1) await expect(times.locator("[data-finish-best]")).toHaveAttribute("data-value", "00:00:00");
      if (previousBest === 900_000) await page.keyboard.press("Enter");
      if (reducedFinishMotion) await page.locator("[data-finish-skip]").click();
      await expect(result).toBeVisible({ timeout: 6000 });
      await expect(result.locator(".lap-row")).toHaveCount(2);
      await expect(callout).toBeHidden();
      const played: string[] = await page.evaluate(() => (window as any).playedSounds);
      const paths = played.map(sound => new URL(sound).pathname);
      expect(paths.filter(p => p === "/assets/audio/final-lap.flac")).toHaveLength(1);
      expect(paths.filter(p => p === "/assets/audio/race-finish.flac")).toHaveLength(1);
      expect(paths).toContain(useCottonSR ? "/assets/audio/cotton6/booster.ogg" : "/assets/audio/booster.ogg");
      expect(await page.evaluate(() => (window as any).recordWrites)).toBe(1);
      const records = await page.evaluate(() => JSON.parse(localStorage.getItem("kart-rider-remake.records.v1")!));
      const stored = records[useCottonSR ? "kr-retro-l3/village" : "village"];
      if (useCottonSR) expect(records.village).toBeUndefined();
      expect(stored.runs).toBe(previousBest === null ? 1 : 3);
      expect(stored.bestTime).toBeCloseTo(expectedRecord ? start.time * 1000 : previousBest!, 4);
      await result.locator('[data-modal-action="restart"]').click();
      await expect(page.locator("[data-lap]")).toHaveText("1");
      await expect(times).toBeHidden();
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
