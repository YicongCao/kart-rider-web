import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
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

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

async function mustBox(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function startVillageCotton6(page: Page, url: string) {
  await page.goto(url);
  await page.locator('[data-menu-action="room"]').first().click();
  await page.evaluate(() => {
    const api = (window as any).kartGame;
    api.selectKart("cotton6");
  });
  await page.locator('[data-menu-action="start"]').click();
  await page.waitForFunction(() => {
    const state = (window as any).kartGame.snapshot();
    return state.phase === "racing" && state.time > 0.2;
  });
}

async function saveShot(page: Page, testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> }, name: string) {
  const body = await page.screenshot();
  await testInfo.attach(name, { body, contentType: "image/png" });
  const dir = process.env.HUD_SCREENSHOT_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.png`), body);
  }
}

test("classic race HUD, analog speedometer, GF3044 callouts, and finish choreography", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: 5194, hmr: false } });
  let browser: Browser | undefined;
  try {
    await vite.listen();
    browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
    const baseUrl = vite.resolvedUrls!.local[0];

    const viewports = [
      { width: 960, height: 720, mobile: false },
      { width: 1280, height: 720, mobile: false },
      { width: 390, height: 844, mobile: true },
    ];

    for (const viewport of viewports) {
      const page = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: "no-preference",
      });
      page.setDefaultTimeout(15_000);
      await startVillageCotton6(page, baseUrl);

      // Verify real GF countdown art (4x 169x77) and screen-reader support
      const countdownLayer = page.locator("[data-countdown-layer]");
      await expect(countdownLayer).toHaveRole("status");
      for (const signal of ["3", "2", "1", "开始"] as const) {
        await page.evaluate((s) => (window as any).__kartDebug.game.hud.showCountdown(s), signal);
        await expect(countdownLayer.locator("[data-countdown]")).toHaveText(signal);
        const signalImg = countdownLayer.locator(`img[data-signal="${signal}"]`);
        await expect(signalImg).toBeVisible();
        const signalDims = await signalImg.evaluate((img: HTMLImageElement) => ({
          w: img.naturalWidth,
          h: img.naturalHeight,
          attrW: img.getAttribute("width"),
          attrH: img.getAttribute("height"),
        }));
        expect(signalDims).toEqual({ w: 169, h: 77, attrW: "169", attrH: "77" });
      }
      await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());

      // Wait for start signal & grid preview to settle so racing HUD is clean
      await page.waitForFunction(() => (window as any).kartGame.snapshot().time > 1.35);

      // Verify classic HUD placement and zero overlap
      const slotsBox = await mustBox(page.locator(".race-slots"));
      const scoreBox = await mustBox(page.locator(".race-score"));
      const mapBox = await mustBox(page.locator("[data-race-map]"));
      const nitroBox = await mustBox(page.locator("[data-nitro-shell]"));
      const tachoBox = await mustBox(page.locator("[data-tacho]"));
      const utilityBox = await mustBox(page.locator(".race-utility"));

      expect(slotsBox.x).toBeLessThan(viewport.width * 0.25);
      expect(scoreBox.x + scoreBox.width).toBeGreaterThan(viewport.width * 0.72);
      expect(mapBox.x + mapBox.width).toBeGreaterThan(viewport.width * 0.72);
      expect(mapBox.y).toBeGreaterThan(scoreBox.y + scoreBox.height);

      // Speedometer in bottom-right, nitro centered near bottom, separated cleanly
      expect(tachoBox.x + tachoBox.width).toBeGreaterThan(viewport.width * 0.75);
      expect(tachoBox.y).toBeGreaterThan(mapBox.y + mapBox.height - 1);
      expect(tachoBox.x + tachoBox.width).toBeLessThanOrEqual(viewport.width);
      expect(tachoBox.y + tachoBox.height).toBeLessThanOrEqual(viewport.height);
      expect(Math.abs((nitroBox.x + nitroBox.width / 2) - viewport.width / 2)).toBeLessThan(8);
      expect(overlaps(tachoBox, nitroBox)).toBe(false);
      expect(overlaps(tachoBox, mapBox)).toBe(false);
      expect(overlaps(slotsBox, scoreBox)).toBe(false);

      // Practice counters folded by default; expand on demand
      const statsDrawer = page.locator("[data-race-stats]");
      await expect(statsDrawer).not.toHaveAttribute("open", "");
      await expect(page.locator("[data-hit-count]")).toBeHidden();
      await statsDrawer.locator("summary").click();
      await expect(statsDrawer).toHaveAttribute("open", "");
      await expect(page.locator("[data-hit-count]")).toBeVisible();
      await expect(page.locator("[data-boost-count]")).toBeVisible();
      await statsDrawer.locator("summary").click();
      await expect(page.locator("[data-hit-count]")).toBeHidden();

      // Mobile touch safe area checks
      if (viewport.mobile) {
        const touch = page.locator("[data-touch-controls]");
        await expect(touch).toBeVisible();
        const steerBox = await mustBox(touch.locator(".touch-steer"));
        const pedalsBox = await mustBox(touch.locator(".touch-pedals"));
        expect(overlaps(tachoBox, pedalsBox)).toBe(false);
        expect(overlaps(tachoBox, steerBox)).toBe(false);
        expect(overlaps(nitroBox, pedalsBox)).toBe(false);
        expect(overlaps(nitroBox, steerBox)).toBe(false);
        expect(overlaps(utilityBox, steerBox)).toBe(false);
      } else {
        await expect(page.locator("[data-touch-controls]")).toBeHidden();
      }

      // Pause the simulation so manual setSpeed checks aren't overwritten by frame ticks
      await page.evaluate(() => {
        const game = (window as any).__kartDebug.game;
        game.phase = "paused";
      });

      // Verify pre-start 0/2 lap display support & real speed-driven needle
      for (const [speed, expectedAngle] of [[0, -180], [120, -90], [240, 0], [300, 45]] as const) {
        await page.evaluate((kmh) => {
          const hud = (window as any).__kartDebug.game.hud;
          hud.setSpeed(kmh);
        }, speed);
        await expect(page.locator("[data-speed]")).toHaveText(String(speed));
        await expect(page.locator("[data-tacho]")).toHaveAttribute("data-speed-angle", String(expectedAngle));
        await expect(page.locator("[data-tacho-needle]")).toHaveAttribute("transform", `rotate(${expectedAngle} 80 80)`);
      }
      await expect(page.locator("[data-tacho]")).toHaveClass(/is-fast/);

      // Set lap 0/2 -> 1/2 check and nitro gauge + slot visual check
      await page.evaluate(() => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setLap(0, 2);
      });
      await expect(page.locator("[data-lap]")).toHaveText("0");
      await page.evaluate(() => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setLap(1, 2);
        hud.setGauge(0.72, 1);
        hud.setSpeed(242);
        hud.setBoost(true);
      });
      await saveShot(page, testInfo, `${viewport.width}x${viewport.height}-racing-hud`);

      // Final lap GF3044 bitmap callout (~1s, upper-middle, no opaque box)
      await page.evaluate(() => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setBoost(false);
        hud.setLap(2, 2);
        hud.setBestLap(53_760);
        hud.showFinalLap();
      });
      const callout = page.locator("[data-race-callout]");
      await expect(callout).toHaveAttribute("data-kind", "last-lap");
      await expect(callout).toHaveRole("status");
      await expect(callout.locator("[data-race-callout-label]")).toHaveText("最后一圈");
      const finalLapImg = callout.locator("img.race-callout-art");
      await expect(finalLapImg).toBeVisible();
      const finalLapCheck = await finalLapImg.evaluate((img: HTMLImageElement) => {
        const style = getComputedStyle(img.parentElement!);
        return {
          src: img.getAttribute("src"),
          w: img.naturalWidth,
          h: img.naturalHeight,
          attrW: img.getAttribute("width"),
          attrH: img.getAttribute("height"),
          bg: style.backgroundColor,
        };
      });
      expect(finalLapCheck).toEqual({
        src: "/assets/ui/race/callouts/slices/finallap.png",
        w: 248,
        h: 67,
        attrW: "248",
        attrH: "67",
        bg: "rgba(0, 0, 0, 0)",
      });
      const finalLapBox = await mustBox(callout);
      expect(finalLapBox.x).toBeGreaterThan(0);
      expect(finalLapBox.x + finalLapBox.width).toBeLessThan(viewport.width);
      const centerY = (finalLapBox.y + finalLapBox.height / 2) / viewport.height;
      expect(Math.abs(centerY - 0.30)).toBeLessThanOrEqual(0.03);
      await saveShot(page, testInfo, `${viewport.width}x${viewport.height}-final-lap`);
      // Confirm ~1.1s auto-hide
      await expect(callout).toBeHidden({ timeout: 2000 });

      // Finish choreography stage 1: showFinish() hides racing HUD/touch, displays GF3044 "完成" & skip
      const skipCount = await page.evaluate(() => {
        const hud = (window as any).__kartDebug.game.hud;
        let skips = 0;
        hud.actions.onSkipFinish = () => {
          skips += 1;
          (window as any).__skipCount = skips;
        };
        (window as any).__skipCount = 0;
        hud.showFinish();
        return skips;
      });
      expect(skipCount).toBe(0);
      await expect(page.locator(".race-slots")).toBeHidden();
      await expect(page.locator(".race-score")).toBeHidden();
      await expect(page.locator("[data-race-map]")).toBeHidden();
      await expect(page.locator("[data-tacho]")).toBeHidden();
      await expect(page.locator("[data-nitro-shell]")).toBeHidden();
      await expect(page.locator("[data-touch-controls]")).toBeHidden();
      await expect(page.locator("[data-finish-stage]")).toBeVisible();
      await expect(page.locator("[data-finish-skip]")).toBeVisible();
      await expect(callout).toHaveAttribute("data-kind", "finish");
      await expect(callout.locator("[data-race-callout-label]")).toHaveText("完成");
      const finishImg = callout.locator("img.race-callout-art");
      await expect(finishImg).toBeVisible();
      const finishInfo = await finishImg.evaluate((img: HTMLImageElement) => ({
        src: img.getAttribute("src"),
        w: img.naturalWidth,
        h: img.naturalHeight,
        attrW: img.getAttribute("width"),
        attrH: img.getAttribute("height"),
      }));
      expect(finishInfo).toEqual({
        src: "/assets/ui/race/callouts/slices/finish.png",
        w: 143,
        h: 70,
        attrW: "143",
        attrH: "67",
      });
      await page.waitForFunction(() => {
        const art = document.querySelector(".race-callout-art");
        return !!art && !art.getAnimations().some((a) => a.playState === "running");
      });
      await saveShot(page, testInfo, `${viewport.width}x${viewport.height}-finish`);

      // Skip works via both pointer button and keyboard Enter/Space
      await page.locator("[data-finish-skip]").click();
      expect(await page.evaluate(() => (window as any).__skipCount)).toBe(1);
      await page.locator("[data-finish-skip]").blur();
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => (window as any).__skipCount)).toBe(2);

      // Finish choreography stage 2: showFinishGap() hides "完成" while keeping choreography active
      await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinishGap());
      await expect(callout).toBeHidden();
      await expect(page.locator("[data-finish-stage]")).toBeVisible();
      await expect(page.locator("[data-finish-times]")).toBeHidden();
      await expect(page.locator("[data-tacho]")).toBeHidden();
      await saveShot(page, testInfo, `${viewport.width}x${viewport.height}-finish-gap`);

      // Finish choreography stage 3a: showFinishTimes() with NEW RECORD
      const recordResult = {
        trackName: "城镇高速公路",
        totalTime: 104_640,
        laps: [53_760, 50_880],
        bestLap: 50_880,
        isRecord: true,
        previousBest: 108_120,
      };
      await page.evaluate((res) => (window as any).__kartDebug.game.hud.showFinishTimes(res), recordResult);
      const finishTimes = page.locator("[data-finish-times]");
      await expect(finishTimes).toBeVisible();
      await expect(finishTimes).toHaveRole("status");
      const newRecordImg = page.locator("[data-finish-newrecord] img");
      await expect(newRecordImg).toBeVisible();
      expect(await newRecordImg.evaluate((img: HTMLImageElement) => ({
        src: img.getAttribute("src"),
        w: img.naturalWidth,
        h: img.naturalHeight,
        attrW: img.getAttribute("width"),
        attrH: img.getAttribute("height"),
      }))).toEqual({
        src: "/assets/ui/race/callouts/slices/newrecord.png",
        w: 194,
        h: 70,
        attrW: "192",
        attrH: "70",
      });
      await expect(page.locator("[data-finish-best-row]")).toContainText("BEST");
      await expect(page.locator("[data-finish-best]")).toContainText("01:44:64");
      await expect(page.locator("[data-finish-total-row]")).toContainText("TIME");
      await expect(page.locator("[data-finish-total]")).toContainText("01:44:64");
      await page.waitForFunction(() => {
        const rows = document.querySelector("[data-finish-time-rows]");
        const badge = document.querySelector(".finish-newrecord-art");
        return !!rows &&
          !rows.getAnimations().some((a) => a.playState === "running") &&
          (!badge || !badge.getAnimations().some((a) => a.playState === "running"));
      });
      await saveShot(page, testInfo, `${viewport.width}x${viewport.height}-finish-newrecord`);

      // Finish choreography stage 3b: showFinishTimes() WITHOUT new record
      const normalResult = {
        trackName: "城镇高速公路",
        totalTime: 109_250,
        laps: [55_100, 54_150],
        bestLap: 54_150,
        isRecord: false,
        previousBest: 104_640,
      };
      await page.evaluate((res) => (window as any).__kartDebug.game.hud.showFinishTimes(res), normalResult);
      await expect(finishTimes).toBeVisible();
      await expect(page.locator("[data-finish-newrecord]")).toBeHidden();
      await expect(page.locator("[data-finish-best]")).toContainText("01:44:64");
      await expect(page.locator("[data-finish-total]")).toContainText("01:49:25");
      await expect(page.locator("[data-finish-times-status]")).not.toContainText("新纪录");
      await page.waitForFunction(() => {
        const rows = document.querySelector("[data-finish-time-rows]");
        return !!rows && !rows.getAnimations().some((a) => a.playState === "running");
      });
      await saveShot(page, testInfo, `${viewport.width}x${viewport.height}-finish-normal`);

      // Reduced motion disables choreography & callout animations
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reducedAnims = await page.evaluate(() => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.showCountdown("开始");
        const startImg = document.querySelector('[data-countdown-layer] img[data-signal="开始"]')!;
        const countdownAnim = getComputedStyle(startImg).animationName;
        hud.showFinish();
        const calloutArt = document.querySelector(".race-callout-art")!;
        const barTop = document.querySelector(".finish-bar-top")!;
        return {
          countdownAnim,
          calloutAnim: getComputedStyle(calloutArt).animationName,
          barAnim: getComputedStyle(barTop).animationName,
        };
      });
      expect(reducedAnims).toEqual({ countdownAnim: "none", calloutAnim: "none", barAnim: "none" });
      await page.emulateMedia({ reducedMotion: "no-preference" });

      // Stage 4: showResult() cleans up all finish layers and restores actionable result modal
      await page.evaluate((res) => (window as any).__kartDebug.game.hud.showResult(res), recordResult);
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(page.locator("[data-finish-times]")).toBeHidden();
      await expect(callout).toBeHidden();
      const resultOverlay = page.locator("[data-result-overlay]");
      await expect(resultOverlay).toBeVisible();
      await expect(page.locator("[data-tacho]")).toBeHidden();
      await expect(page.locator("[data-race-map]")).toBeHidden();
      await expect(resultOverlay.locator('[data-modal-action="restart"]')).toBeVisible();
      await expect(resultOverlay.locator('[data-modal-action="quit"]')).toBeVisible();

      // show() / hide() cleanup checks
      await page.evaluate(() => {
        const game = (window as any).__kartDebug.game;
        game.hud.showFinish();
        game.hud.show(game.currentTrack);
      });
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(page.locator("[data-tacho]")).toBeVisible();
      await expect(page.locator("[data-speed]")).toHaveText("0");

      await page.evaluate(() => {
        const game = (window as any).__kartDebug.game;
        game.hud.showFinish();
        game.hud.hide();
      });
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(page.locator(".hud")).toBeHidden();

      await page.evaluate(() => (window as any).kartGame.quit());
      await page.close();
    }
  } finally {
    await browser?.close();
    await vite.close();
  }
});
