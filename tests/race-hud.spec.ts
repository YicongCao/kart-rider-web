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

async function enterRace(page: Page, url: string, kartId: string, trackId: string) {
  await page.goto(url);
  await page.locator('[data-menu-action="room"]').first().click();
  await page.locator('[data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill(kartId);
  await page.locator(`[data-kart-id="${kartId}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.locator('[data-menu-action="tracks"]:visible').first().click();
  await page.locator("[data-search]").fill(trackId);
  await page.locator(`[data-track-id="${trackId}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
}

async function saveShot(page: Page, testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> }, name: string) {
  const body = await page.screenshot();
  await testInfo.attach(name, { body, contentType: "image/png" });
  const dir = process.env.HUD_SCREENSHOT_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.png`), body);
    if (name.endsWith("-parking") || name.includes("-map-")) {
      const selectors = [".race-slots", ".race-standing", ".race-score", "[data-race-map]", "[data-nitro-shell]", "[data-tacho]"];
      const boxes = await page.evaluate((selectors) => Object.fromEntries(selectors.map((selector) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return [selector, { x: rect.x, y: rect.y, width: rect.width, height: rect.height }];
      })), selectors);
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(boxes, null, 2));
    }
  }
}

test("kart-specific telemetry, playable HUD controls, countdown, and race callouts", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: 5194, hmr: false } });
  let browser: Browser | undefined;
  try {
    await vite.listen();
    browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
    const baseUrl = vite.resolvedUrls!.local[0];

    const viewports = [
      { width: 1024, height: 768, mobile: false, kartId: "cotton6", trackId: "village" },
      { width: 1280, height: 720, mobile: false, kartId: "shefferV1", trackId: "village_I04" },
      { width: 390, height: 844, mobile: true, kartId: "cotton6", trackId: "village" },
    ];

    for (const viewport of viewports) {
      const page = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: viewport.mobile,
        reducedMotion: "no-preference",
      });
      page.setDefaultTimeout(15_000);
      await enterRace(page, baseUrl, viewport.kartId, viewport.trackId);

      const v1 = viewport.kartId === "shefferV1";
      const view = `${viewport.width}x${viewport.height}`;
      const gridCard = page.locator("[data-grid-preview]");
      const speedometer = page.locator("[data-tacho]");
      const speed = page.locator("[data-speed]");
      const lap = page.locator("[data-lap]");
      const lapTarget = page.locator("[data-total-laps]");
      const slot = page.locator("[data-item-slot]:visible");
      await expect(page.locator(".race-hud")).toHaveAttribute("data-instrument", v1 ? "v1" : "classic");
      await expect(slot).toHaveCount(v1 ? 3 : 2);
      await expect(lap).toHaveText("1");
      await expect(lapTarget).toHaveText("2");
      await expect(gridCard).toBeVisible();
      await expect(gridCard.locator("[data-grid-name]")).toHaveText(v1 ? "城镇 运河" : "城镇高速公路");
      await expect(speed).toHaveText(v1 ? "0" : "000");
      if (v1) await expect(speedometer).toBeVisible();
      else await expect(speedometer).toBeHidden();
      const previewBox = await mustBox(gridCard);
      expect(previewBox.x).toBeGreaterThan(viewport.width / 2);
      expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(viewport.height);
      await saveShot(page, testInfo, `${view}-grid-${v1 ? "v1" : "sr"}`);

      await page.waitForFunction(() => {
        const state = (window as any).kartGame.snapshot();
        return state.phase === "racing" && state.time > 1.35;
      });
      await expect(gridCard).toBeHidden();

      // Verify the existing countdown frames and screen-reader status.
      const countdownLayer = page.locator("[data-countdown-layer]");
      await expect(countdownLayer).toHaveRole("status");
      for (const signal of ["3", "2", "1", "开始"] as const) {
        await page.evaluate((s) => (window as any).__kartDebug.game.hud.showCountdown(s), signal);
        await expect(countdownLayer.locator("[data-countdown]")).toHaveText(signal);
        const signalImg = countdownLayer.locator(`img[data-signal="${signal}"]`);
        await expect(signalImg).toBeVisible();
        await signalImg.evaluate((img: HTMLImageElement) => img.decode());
        const signalDims = await signalImg.evaluate((img: HTMLImageElement) => ({
          w: img.naturalWidth,
          h: img.naturalHeight,
          attrW: img.getAttribute("width"),
          attrH: img.getAttribute("height"),
        }));
        expect(signalDims).toEqual({ w: 169, h: 77, attrW: "169", attrH: "77" });
      }
      await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());

      const slotsBox = await mustBox(page.locator(".race-slots"));
      const scoreBox = await mustBox(page.locator(".race-score"));
      const mapBox = await mustBox(page.locator("[data-race-map]"));
      const nitroBox = await mustBox(page.locator("[data-nitro-shell]"));
      const tachoBox = await mustBox(speedometer);
      const utilityBox = await mustBox(page.locator(".race-utility"));

      expect(slotsBox.x).toBeLessThan(viewport.width * 0.25);
      expect(scoreBox.x + scoreBox.width).toBeGreaterThan(viewport.width * 0.72);
      expect(mapBox.x + mapBox.width / 2).toBeGreaterThan(viewport.width / 2);
      expect(mapBox.y).toBeGreaterThan(scoreBox.y + scoreBox.height);

      if (v1) {
        expect(tachoBox.x + tachoBox.width / 2).toBeCloseTo(viewport.width / 2, 0);
        expect(nitroBox.y + nitroBox.height).toBeLessThan(tachoBox.y);
      } else {
        expect(tachoBox.x + tachoBox.width).toBeGreaterThan(viewport.width * 0.75);
      }
      expect(tachoBox.y).toBeGreaterThan(mapBox.y + mapBox.height - 1);
      expect(tachoBox.x + tachoBox.width).toBeLessThanOrEqual(viewport.width);
      expect(tachoBox.y + tachoBox.height).toBeLessThanOrEqual(viewport.height);
      expect(Math.abs((nitroBox.x + nitroBox.width / 2) - viewport.width / 2)).toBeLessThan(8);
      expect(overlaps(tachoBox, nitroBox)).toBe(false);
      expect(overlaps(tachoBox, mapBox)).toBe(false);
      expect(overlaps(slotsBox, scoreBox)).toBe(false);

      const map = page.locator("[data-race-map]");
      const mapToggle = map.getByRole("button", { name: "移动小地图" });
      const mapWindow = map.locator(".race-map-window");
      const stats = map.locator("[data-race-stats]");
      const road = map.locator("[data-minimap]");
      const initialMapBox = await mustBox(mapWindow);
      const statsOffset = (await mustBox(stats)).y - initialMapBox.y;
      const projection = await road.evaluate((element) => getComputedStyle(element).transform);
      const mute = page.locator('[data-hud-action="mute"]');
      await expect(map.locator("[data-hit-count]")).toHaveText("0 次");
      await expect(map.locator("[data-boost-count]")).toHaveText("0 次");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
      const mapPositions = [
        { anchor: "inner-left", x: 252, y: 224 },
        { anchor: "outer-right", x: 827, y: 294 },
        { anchor: "inner-right", x: 592, y: 224 },
      ];
      for (let cycle = 0; cycle < 2; cycle++) {
        for (const { anchor, x, y } of mapPositions) {
          await page.keyboard.press("m");
          await expect(map).toHaveAttribute("data-map-anchor", anchor);
          const frame = await mustBox(mapWindow);
          const counters = await mustBox(stats);
          expect(frame.width).toBe(initialMapBox.width);
          expect(frame.height).toBe(initialMapBox.height);
          expect(counters.x).toBeCloseTo(frame.x, 0);
          expect(counters.y - frame.y).toBeCloseTo(statsOffset, 0);
          expect(await road.evaluate((element) => getComputedStyle(element).transform)).toBe(projection);
          expect(await mustBox(page.locator(".race-score"))).toEqual(scoreBox);
          expect(frame.x).toBeGreaterThanOrEqual(0);
          expect(frame.x + frame.width).toBeLessThanOrEqual(viewport.width);
          expect(overlaps(await mustBox(map), tachoBox)).toBe(false);
          if (anchor === "inner-left") expect(frame.x).toBeLessThan(initialMapBox.x);
          if (anchor === "outer-right") expect(frame.x).toBeGreaterThan(initialMapBox.x);
          if (viewport.width === 1024 && viewport.height === 768) {
            expect(frame).toEqual({ x, y, width: 180, height: 180 });
            if (cycle === 0) await saveShot(page, testInfo, `${view}-sr-map-${anchor}`);
          }
        }
      }

      await expect(mute).toHaveAccessibleName("静音");
      await page.keyboard.down("m");
      await page.keyboard.down("m");
      await page.keyboard.up("m");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-left");
      await expect(map.getByRole("status")).toHaveText("小地图位于内侧左方");
      if (viewport.mobile) await mapToggle.tap();
      else await mapToggle.click();
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await page.keyboard.press("m");
      await page.keyboard.press("Alt+m");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
      await expect(mute).toHaveAccessibleName("开启声音");
      await mute.click();
      await expect(mute).toHaveAccessibleName("静音");

      const kartSpeed = () => page.evaluate(() => (window as any).kartGame.snapshot().speedKmh as number);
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
        const throttle = touch.getByRole("button", { name: "加速" });
        const { x, y, width, height } = await mustBox(throttle);
        const session = await page.context().newCDPSession(page);
        await session.send("Input.dispatchTouchEvent", {
          type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
        });
        await expect(throttle).toHaveClass(/is-down/);
        await expect.poll(kartSpeed).toBeGreaterThan(5);
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await expect(throttle).not.toHaveClass(/is-down/);
        await session.detach();
      } else {
        await expect(page.locator("[data-touch-controls]")).toBeHidden();
        await page.keyboard.down("ArrowUp");
        await expect.poll(kartSpeed).toBeGreaterThan(8);
        await page.keyboard.up("ArrowUp");
      }

      if (v1) {
        for (let count = 1; count <= 3; count++) {
          await page.evaluate(() => {
            const vehicle = (window as any).__kartDebug.game.vehicle;
            vehicle.committedGauge = vehicle.configuration.driftMaxGauge;
          });
          await expect.poll(() => page.evaluate(() => (window as any).kartGame.snapshot().n2oCharges)).toBe(count);
          await expect(page.locator(`.is-ready[data-item-slot="${count - 1}"]`)).toBeVisible();
        }
        await mapToggle.click();
        await page.keyboard.down("ArrowUp");
        await page.keyboard.down("Space");
        await expect.poll(() => page.evaluate(() => (window as any).kartGame.snapshot().nitroCount)).toBe(1);
        await page.keyboard.up("Space");
        await page.keyboard.up("ArrowUp");
        await expect(page.locator('[data-item-slot="2"]')).toHaveAccessibleName("空道具栏");
        await page.keyboard.press("m");
        await page.keyboard.press("m");
      }

      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "暂停" })).toBeVisible();
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
      await page.getByRole("button", { name: "继续比赛" }).click();
      await expect(page.getByRole("dialog", { name: "暂停" })).toBeHidden();

      // Freeze the simulation for deterministic HUD samples at exact speeds.
      await page.evaluate(() => {
        const game = (window as any).__kartDebug.game;
        game.phase = "paused";
      });

      const scale = page.locator("[data-speed-scale]");
      if (v1) await expect(scale).toBeHidden();
      else await expect(scale).toBeVisible();
      for (const [sample, segments] of [[0, 0], [5, 0], [79, 4], [149, 8], [193, 10], [200, 10], [242, 13], [40, 2]] as const) {
        await page.evaluate((kmh) => (window as any).__kartDebug.game.hud.setSpeed(kmh), sample);
        await expect(speed).toHaveText(String(sample).padStart(v1 ? 1 : 3, "0"));
        if (!v1) await expect(scale.locator(".is-lit")).toHaveCount(segments);
        if (sample === 0 && !viewport.mobile) {
          if (v1) await page.setViewportSize({ width: 1024, height: 768 });
          await page.evaluate(({ v1 }) => {
            const hud = (window as any).__kartDebug.game.hud;
            hud.setBoost(false);
            hud.setGauge(0, 0);
            hud.setLap(1, v1 ? 3 : 2);
          }, { v1 });
          await saveShot(page, testInfo, `1024x768-${v1 ? "v1" : "sr"}-parking`);
          if (v1) await page.setViewportSize({ width: viewport.width, height: viewport.height });
        } else if (sample === 149 && !viewport.mobile) {
          await saveShot(page, testInfo, `${view}-${v1 ? "v1" : "sr"}-149`);
        }
      }

      await page.evaluate((targetLaps) => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setLap(0, targetLaps);
        hud.setGauge(0.72, 1);
        hud.setSpeed(242);
        hud.setBoost(true);
      }, v1 ? 3 : 2);
      await expect(lap).toHaveText("1");
      await expect(lapTarget).toHaveText(v1 ? "3" : "2");
      await expect(page.getByRole("meter", { name: "漂移集气" })).toHaveAttribute("aria-valuenow", "72");
      await expect(speedometer).toHaveCSS("pointer-events", "none");
      await expect(speed.locator("i").first()).toHaveCSS("background-image", v1 ? /tacho_v1_number_1/ : /speed_num/);
      if (!v1 && viewport.width === 1024) {
        const digit = await mustBox(speed.locator("i").first());
        expect([digit.x, digit.y, digit.width, digit.height]).toEqual([854, 680, 38, 44]);
        expect((await mustBox(speed.locator("i").nth(1))).x - digit.x).toBe(34);
      }
      await mapToggle.click();
      await expect(map).toHaveAttribute("data-map-anchor", "inner-left");
      await saveShot(page, testInfo, `${view}-racing-hud`);

      // Final lap GF3044 bitmap callout (~1s, upper-middle, no opaque box)
      await page.evaluate((targetLaps) => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setBoost(false);
        hud.setLap(targetLaps, targetLaps);
        hud.setBestLap(53_760);
        hud.showFinalLap();
      }, v1 ? 3 : 2);
      await expect(page.locator("[data-best-lap]")).toHaveText("00:53:76");
      const callout = page.locator("[data-race-callout]");
      await expect(callout).toHaveAttribute("data-kind", "last-lap");
      await expect(callout).toHaveRole("status");
      await expect(callout.locator("[data-race-callout-label]")).toHaveText("最后一圈");
      const finalLapImg = callout.locator("img.race-callout-art");
      await expect(finalLapImg).toBeVisible();
      await finalLapImg.evaluate((img: HTMLImageElement) => img.decode());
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
        const game = (window as any).__kartDebug.game;
        const hud = game.hud;
        game.phase = "finished";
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
      await finishImg.evaluate((img: HTMLImageElement) => img.decode());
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
      await newRecordImg.evaluate((img: HTMLImageElement) => img.decode());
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
        game.hud.show(game.currentTrack, { targetLaps: 3 });
        game.hud.setGridPreview(false);
      });
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(speedometer).toBeVisible();
      await expect(speed).toHaveText(v1 ? "0" : "000");
      await expect(lap).toHaveText("1");
      await expect(lapTarget).toHaveText("3");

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

test("practice equipment selects the native instrument and releases it on return", async () => {
  test.setTimeout(140_000);
  const vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: 0, hmr: false } });
  let browser: Browser | undefined;
  try {
    await vite.listen();
    browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    const textures = new Map<string, number>();
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      const path = new URL(response.url()).pathname;
      if (path.startsWith("/assets/ui/gf3044/skins/") && path.endsWith(".png")) {
        textures.set(path, response.status());
      }
    });

    await enterRace(page, vite.resolvedUrls!.local[0], "cotton15", "village");
    for (const [kart, skin] of [["cotton15", "ht"], ["proto9", "nine"]] as const) {
      if (kart === "proto9") {
        await page.locator('[data-menu-action="karts"]:visible').first().click();
        await page.locator("[data-kart-search]:visible").fill(kart);
        await page.locator(`[data-kart-id="${kart}"]:visible`).click();
        await page.locator('[data-menu-action="apply"]:visible').click();
        await page.keyboard.press("F5");
      }
      const instrument = page.locator(`[data-kart-instrument="${skin}"]`);
      await expect(instrument).toHaveAttribute("data-texture-state", "ready");
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
      await expect(instrument.locator("canvas")).toBeVisible();
      await expect(page.locator("[data-kart-instrument]")).toHaveCount(1);
      await page.keyboard.down("ArrowUp");
      try {
        await expect.poll(async () => Number((await instrument.getAttribute("aria-label"))?.match(/\d+/)?.[0])).toBeGreaterThan(15);
      } finally {
        await page.keyboard.up("ArrowUp");
      }
      const responses = [...textures].filter(([path]) => path.includes(`/skins/${skin}/`));
      const expectedTextures = skin === "ht" ? ["ht@zz.png"]
        : ["icon1_1.png", "icon2_1.png", "number1.png", "number2.png", "tachoBG_1.png", "tachoBG_2.png"];
      expect(responses.map(([path]) => decodeURIComponent(path.split("/").pop()!)).sort()).toEqual(expectedTextures);
      expect(responses.every(([, status]) => status === 200)).toBe(true);
      await page.keyboard.press("Escape");
      await page.locator('[data-pause-overlay] [data-modal-action="quit"]:visible').click();
      await expect(page.locator("[data-kart-instrument]")).toHaveCount(0);
      await expect(page.locator('[data-menu-action="start"]:visible').first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await vite.close();
  }
});
