import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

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
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.locator('[data-room-hud-era="late"]').click();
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

let vite: ViteDevServer;
let browser: Browser;

test.beforeAll(async () => {
  vite = await startIsolatedViteServer("race-hud", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  vite?.httpServer?.closeAllConnections();
  await Promise.all([browser?.close(), vite?.close()]);
});

const viewports = [
  { width: 1024, height: 768, mobile: false, kartId: "cotton6", trackId: "village" },
  { width: 1270, height: 720, mobile: false, kartId: "shefferV1", trackId: "village_I04" },
  { width: 844, height: 390, mobile: true, kartId: "cotton6", trackId: "village" },
  { width: 844, height: 390, mobile: true, kartId: "shefferV1", trackId: "village_I04" },
];

for (const viewport of viewports) {
  test(`late kart HUD, minimap and practice results at ${viewport.width}×${viewport.height} with ${viewport.kartId}`, async ({}, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.mobile,
      reducedMotion: "no-preference",
    });
    try {
      page.setDefaultTimeout(15_000);
      await enterRace(page, vite.resolvedUrls!.local[0], viewport.kartId, viewport.trackId);
      await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");

      const v1 = viewport.kartId === "shefferV1";
      const view = `${viewport.width}x${viewport.height}-${v1 ? "v1" : "sr"}`;
      const gridCard = page.locator("[data-grid-preview]");
      const speedometer = page.locator("[data-tacho]");
      const speed = page.locator("[data-speed]");
      const lap = page.locator("[data-lap]");
      const lapTarget = page.locator("[data-total-laps]");
      const slot = page.locator("[data-item-slot]:visible");
      const targetLaps = v1 ? 3 : 2;
      const map = page.locator("[data-race-map]");
      const mapToggle = map.getByRole("button", { name: "移动小地图" });
      const mute = page.locator('[data-hud-action="mute"]');
      await expect(page.locator(".race-hud")).toHaveAttribute("data-instrument", v1 ? "v1" : "classic");
      await expect(slot).toHaveCount(v1 ? 3 : 2);
      await expect(slot.first()).toHaveCSS("background-image", v1 ? /\/slot_v1\.png/ : /\/slot\.png/);
      await expect(lap).toHaveText("1");
      await expect(lapTarget).toHaveText(String(targetLaps));
      await expect(gridCard).toBeVisible();
      await expect(gridCard.locator("[data-grid-name]")).toHaveText(v1 ? "城镇 运河" : "城镇高速公路");
      await expect(speed).toHaveText(v1 ? "0" : "000");
      if (v1) await expect(speedometer).toBeVisible();
      else await expect(speedometer).toBeHidden();
      const previewBox = await mustBox(gridCard);
      expect(previewBox.x).toBeGreaterThan(viewport.width / 2);
      expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(viewport.height);
      await saveShot(page, testInfo, `${view}-grid`);

      const countdownLayer = page.locator("[data-countdown-layer]");
      await expect(countdownLayer).toHaveRole("status");
      for (const signal of ["3", "2", "1", "开始"] as const) {
        const signalImg = countdownLayer.locator(`img[data-signal="${signal}"]`);
        await expect(signalImg).toBeVisible({ timeout: 10_000 });
        await expect(countdownLayer.locator("[data-countdown]")).toHaveText(signal);
        if (signal === "3") {
          await expect(mapToggle).toBeDisabled();
          await page.keyboard.press("m");
          await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
          await expect(mute).toHaveAccessibleName("静音");
        }
        const signalDims = await signalImg.evaluate((img: HTMLImageElement) => ({
          w: img.naturalWidth,
          h: img.naturalHeight,
          attrW: img.getAttribute("width"),
          attrH: img.getAttribute("height"),
        }));
        expect(signalDims).toEqual({ w: 169, h: 77, attrW: "169", attrH: "77" });
      }

      await page.waitForFunction(() => {
        const state = (window as any).kartGame.snapshot();
        return state.phase === "racing" && state.time > 1.35;
      });
      await expect(gridCard).toBeHidden();
      await expect(countdownLayer).toBeHidden();
      await expect(mapToggle).toBeEnabled();
      await expect(speedometer.locator(".race-tacho-dial")).toBeHidden();

      const slotsBox = await mustBox(page.locator(".race-slots"));
      const standingBox = await mustBox(page.locator(".race-standing"));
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

      const mapWindow = map.locator(".race-map-window");
      const stats = map.locator("[data-race-stats]");
      const road = map.locator("[data-minimap]");
      const initialMapBox = await mustBox(mapWindow);
      const statsOffset = (await mustBox(stats)).y - initialMapBox.y;
      const projection = await road.evaluate((element) => getComputedStyle(element).transform);
      await expect(map.locator("[data-hit-count]")).toHaveText("0 次");
      await expect(map.locator("[data-boost-count]")).toHaveText("0 次");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      const mapPositions = [
        { anchor: "inner-right", x: 592, y: 224 },
        { anchor: "inner-left", x: 252, y: 224 },
        { anchor: "outer-right", x: 827, y: 294 },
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
          const currentMapBox = await mustBox(map);
          expect(overlaps(currentMapBox, tachoBox)).toBe(false);
          expect(overlaps(currentMapBox, standingBox)).toBe(false);
          if (anchor === "inner-left" || anchor === "inner-right") expect(frame.x).toBeLessThan(initialMapBox.x);
          if (anchor === "outer-right") expect(frame.x).toBeCloseTo(initialMapBox.x, 0);
          if (viewport.width === 1024 && viewport.height === 768) {
            expect(frame).toEqual({ x, y, width: 180, height: 180 });
          }
          if (cycle === 0) await saveShot(page, testInfo, `${view}-map-${anchor}`);
        }
      }

      await expect(mute).toHaveAccessibleName("静音");
      await page.keyboard.down("m");
      await page.keyboard.down("m");
      await page.keyboard.up("m");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
      await expect(map.getByRole("status")).toHaveText("小地图位于内侧右方");
      if (viewport.mobile) await mapToggle.tap();
      else await mapToggle.click();
      await expect(map).toHaveAttribute("data-map-anchor", "inner-left");
      await page.keyboard.press("m");
      await page.keyboard.press("Alt+m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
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
            vehicle.physics.runtime.committedGauge = vehicle.tuning.driftMaxGauge;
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
      const pauseDialog = page.getByRole("dialog", { name: "菜单", exact: true });
      await expect(pauseDialog).toBeVisible();
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(mute).toHaveAttribute("aria-label", "静音");
      await pauseDialog.getByRole("button", { name: "继续比赛" }).click();
      await expect(pauseDialog).toBeHidden();
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");

      // Freeze the simulation for deterministic HUD samples at exact speeds.
      await page.evaluate(() => {
        const game = (window as any).__kartDebug.game;
        game.phase = "paused";
      });

      const scale = page.locator("[data-speed-scale]");
      if (v1) await expect(scale).toBeHidden();
      else {
        await expect(scale).toBeVisible();
        await expect(scale.locator("i")).toHaveCount(19);
        await expect(scale.locator("i").first()).toHaveCSS("background-image", /\/tacho_light\.png/);
      }
      for (const [sample, segments] of [[0, 0], [5, 0], [79, 4], [149, 8], [193, 10], [200, 10], [242, 13], [350, 19], [40, 2]] as const) {
        await page.evaluate((kmh) => (window as any).__kartDebug.game.hud.setSpeed(kmh), sample);
        const digits = String(sample).padStart(v1 ? 1 : 3, "0");
        await expect(speed).toHaveText(digits);
        const cells = speed.locator("i");
        await expect(cells).toHaveCount(digits.length);
        if (sample === 0 || sample === 149) {
          await expect(cells.first()).toHaveCSS("background-image", v1 ? /\/tacho_v1_number_1\.png/ : /\/speed_num\.png/);
          const indices = await cells.evaluateAll(glyphs => glyphs.map(glyph => glyph.getAttribute("data-index")));
          const alphabet = v1 ? "1234567890" : "0123456789";
          expect(indices).toEqual(Array.from(digits, digit => String(alphabet.indexOf(digit))));
        }
        if (!v1) await expect(scale.locator(".is-lit")).toHaveCount(segments);
        if (sample === 0) {
          await page.evaluate((laps) => {
            const hud = (window as any).__kartDebug.game.hud;
            hud.setBoost(false);
            hud.setGauge(0, 0);
            hud.setLap(1, laps);
          }, targetLaps);
          await saveShot(page, testInfo, `${view}-parking`);
        } else if (sample === 149) {
          await saveShot(page, testInfo, `${view}-149`);
        }
      }

      await page.evaluate((targetLaps) => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setLap(0, targetLaps);
        hud.setGauge(0.72, 1);
        hud.setSpeed(242);
        hud.setBoost(true);
      }, targetLaps);
      await expect(lap).toHaveText("1");
      await expect(lapTarget).toHaveText(String(targetLaps));
      await expect(page.getByRole("meter", { name: "漂移集气" })).toHaveAttribute("aria-valuenow", "72");
      await expect(speedometer).toHaveCSS("pointer-events", "none");
      if (!v1 && viewport.width === 1024) {
        const digit = await mustBox(speed.locator("i").first());
        expect([digit.x, digit.y, digit.width, digit.height]).toEqual([854, 680, 38, 44]);
        expect((await mustBox(speed.locator("i").nth(1))).x - digit.x).toBe(34);
      }
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
      await saveShot(page, testInfo, `${view}-racing-hud`);

      // Final lap GF3044 bitmap callout (~1s, upper-middle, no opaque box)
      const callout = page.locator("[data-race-callout]");
      const { box: finalLapBox, ...finalLapCheck } = await callout.evaluate(async (element, targetLaps) => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setBoost(false);
        hud.setLap(targetLaps, targetLaps);
        hud.setBestLap(53_760);
        hud.showFinalLap();
        const img = element.querySelector<HTMLImageElement>("img.race-callout-art")!;
        await img.decode();
        while (!element.hasAttribute("hidden") && getComputedStyle(element).opacity !== "1") {
          await new Promise(requestAnimationFrame);
        }
        const { x, y, width, height } = element.getBoundingClientRect();
        return {
          box: { x, y, width, height },
          kind: element.getAttribute("data-kind"),
          role: element.getAttribute("role"),
          label: element.querySelector("[data-race-callout-label]")?.textContent,
          visible: img.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }),
          src: img.getAttribute("src"),
          w: img.naturalWidth,
          h: img.naturalHeight,
          attrW: img.getAttribute("width"),
          attrH: img.getAttribute("height"),
          bg: getComputedStyle(element).backgroundColor,
        };
      }, targetLaps);
      expect(finalLapCheck).toEqual({
        kind: "last-lap",
        role: "status",
        label: "最后一圈",
        visible: true,
        src: "/assets/ui/race/callouts/slices/finallap.png",
        w: 248,
        h: 67,
        attrW: "248",
        attrH: "67",
        bg: "rgba(0, 0, 0, 0)",
      });
      expect(finalLapBox.width).toBeGreaterThan(0);
      expect(finalLapBox.height).toBeGreaterThan(0);
      expect(finalLapBox.x).toBeGreaterThan(0);
      expect(finalLapBox.x + finalLapBox.width).toBeLessThan(viewport.width);
      const centerY = (finalLapBox.y + finalLapBox.height / 2) / viewport.height;
      expect(Math.abs(centerY - 0.30)).toBeLessThanOrEqual(0.03);
      await saveShot(page, testInfo, `${view}-final-lap`);
      await expect(page.locator("[data-best-lap]")).toHaveText("00:53:76");
      // Confirm ~1.1s auto-hide
      await expect(callout).toBeHidden({ timeout: 2000 });

      // The CN finish uses the scene and tiled timing panels from the practice BML.
      await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinish());
      await expect(page.locator(".race-slots")).toBeHidden();
      await expect(page.locator(".race-score")).toBeHidden();
      await expect(map).toBeHidden();
      await expect(page.locator("[data-nitro-shell]")).toBeHidden();
      await expect(page.locator("[data-touch-controls]")).toHaveJSProperty("inert", true);
      await expect(page.locator("[data-finish-stage]")).toBeVisible();
      await expect(page.locator("[data-finish-times]")).toBeHidden();
      await expect(page.locator("[data-tacho]")).toBeHidden();
      await expect(callout).toHaveAttribute("data-kind", "finish");
      const finishImg = callout.locator("img.race-callout-art");
      await expect(finishImg).toBeVisible();
      await expect(finishImg).toHaveAttribute("src", "/assets/ui/race/callouts/slices/finish.png");
      await saveShot(page, testInfo, `${view}-finish`);

      await page.evaluate(() => (window as any).__kartDebug.game.hud.hideFinishCallout());
      await expect(callout).toBeHidden();
      await expect(page.locator("[data-finish-times]")).toBeHidden();
      const recordResult = {
        totalTime: 106_410,
        bestTime: 106_410,
        collisionCount: 17,
        nitroCount: 0,
        isRecord: true,
      };
      await page.evaluate((result) => (window as any).__kartDebug.game.hud.showFinishTimes(result), recordResult);
      const times = page.getByRole("region", { name: "比赛结果" });
      await expect(times).toBeFocused();
      const badge = times.locator("[data-finish-newrecord] img");
      await expect(badge).toBeVisible();
      await expect(badge).toHaveAttribute("src", "/assets/ui/race/callouts/slices/newrecord.png");
      await expect(times.locator("[data-finish-total]")).toHaveAttribute("data-value", "01:46:41");
      await expect(times.locator("[data-finish-best]")).toHaveAttribute("data-value", "01:46:41");
      await expect(times.locator("[data-finish-crash]")).toHaveAttribute("data-value", "17");
      await expect(times.locator("[data-finish-boost]")).toHaveAttribute("data-value", "0");
      const panels = times.locator(".practice-result-sheet");
      expect(await mustBox(panels.nth(0))).toEqual({
        x: viewport.width / 2 - 109, y: viewport.height / 2 - 22, width: 218, height: 43,
      });
      expect(await mustBox(panels.nth(1))).toEqual({
        x: viewport.width / 2 - 109, y: viewport.height / 2 + 22, width: 218, height: 43,
      });
      const glyph = times.locator("[data-finish-total] i").first();
      expect(await mustBox(glyph)).toMatchObject({ width: 15, height: 17 });
      await expect(glyph).toHaveCSS("background-image", /race-dialogs\/time-digits\.png/);
      await expect(times.locator("button")).toHaveCount(0);
      await saveShot(page, testInfo, `${view}-finish-newrecord`);

      const normalResult = { ...recordResult, totalTime: 128_340, collisionCount: 0, isRecord: false };
      await page.evaluate((result) => (window as any).__kartDebug.game.hud.showFinishTimes(result), normalResult);
      await expect(badge).toBeHidden();
      await expect(times.locator("[data-finish-best]")).toHaveAttribute("data-value", "01:46:41");
      await expect(times.locator("[data-finish-total]")).toHaveAttribute("data-value", "02:08:34");
      await expect(times.getByRole("status")).toHaveText(
        "比赛时间 02:08:34，最佳单圈栏显示整场最佳纪录 01:46:41，撞击 0 次，氮气使用 0 次",
      );
      await saveShot(page, testInfo, `${view}-finish-normal`);

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.evaluate((result) => (window as any).__kartDebug.game.hud.showFinishTimes(result), recordResult);
      await expect(badge).toHaveCSS("animation-name", "none");
      await page.emulateMedia({ reducedMotion: "no-preference" });

      // show() / hide() cleanup checks
      await page.evaluate((laps) => {
        const game = (window as any).__kartDebug.game;
        game.hud.showFinish();
        game.hud.show(game.currentTrack, {
          kartId: game.currentKart.id,
          nitroCapacity: game.currentTuning.tuning.n2oCapacity,
          targetLaps: laps,
          tachometerName: game.kartView.meta?.parameters?.TachometerName,
          speedChannel: game.currentTuning.channelId,
        });
        game.hud.setGridPreview(false);
      }, targetLaps);
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(page.locator("[data-touch-controls]")).toHaveJSProperty("inert", false);
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(speedometer).toBeVisible();
      await expect(speed).toHaveText(v1 ? "0" : "000");
      await expect(lap).toHaveText("1");
      await expect(lapTarget).toHaveText(String(targetLaps));

      await page.evaluate(() => {
        const game = (window as any).__kartDebug.game;
        game.hud.showFinish();
        game.hud.hide();
      });
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(page.locator(".hud")).toBeHidden();

    } finally {
      await page.close();
    }
  });
}

test("practice equipment selects the native instrument and releases it on return", async ({}, testInfo) => {
  test.setTimeout(140_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, reducedMotion: "reduce" });
  try {
    const errors: string[] = [];
    const textures = new Map<string, number>();
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      const path = new URL(response.url()).pathname;
      if (path.startsWith("/assets/ui/gf3044/skins/") && path.endsWith(".png")) {
        textures.set(path, response.status());
      }
    });
    const hud = page.locator(".race-hud");
    const pause = page.getByRole("dialog", { name: "菜单", exact: true });
    const room = page.locator('[data-screen="room"]');
    const inventory = page.getByRole("dialog", { name: "我的物品" });
    const speedChannel = page.getByRole("combobox", { name: "速度频道" });
    const instruments = page.locator("[data-kart-instrument]");
    const snapshot = () => page.evaluate(() => (window as any).kartGame.snapshot());
    const waitForRacing = () => page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");

    await enterRace(page, vite.resolvedUrls!.local[0], "cotton15", "village_I04");
    for (const [kart, skin] of [["cotton15", "ht"], ["proto9", "nine"]] as const) {
      if (kart === "proto9") {
        await room.locator('[data-menu-action="karts"]').click();
        await inventory.getByRole("searchbox", { name: "搜索车辆" }).fill(kart);
        await inventory.locator(`[data-kart-id="${kart}"]`).click();
        await inventory.getByRole("button", { name: "确定" }).click();
        await speedChannel.click();
        await page.getByRole("listbox", { name: "速度频道" }).locator('[data-option-value="cn-s4"]').click();
        await page.keyboard.press("F5");
      }
      const instrument = instruments.and(page.locator(`[data-kart-instrument="${skin}"]`));
      await expect(instrument).toHaveAttribute("data-texture-state", "ready");
      await waitForRacing();
      const canvas = instrument.locator("canvas");
      await expect(canvas).toBeVisible();
      await expect(instruments).toHaveCount(1);
      expect(await snapshot()).toMatchObject({
        track: "village_I04", kart, totalLaps: 3, speedChannel: skin === "ht" ? "cn-s7" : "cn-s4",
      });
      await expect(page.locator("[data-total-laps]")).toHaveText("3");
      await expect(hud).toHaveAttribute("data-instrument", "skin");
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
      await saveShot(page, testInfo, `${kart}-${skin}`);
      if (skin === "ht") {
        // Probe only the boost icon pixels. The speed digits and needle move independently.
        const idleIcon = await canvas.evaluate((element: HTMLCanvasElement) => {
          const context = element.getContext("2d")!;
          const readIcon = () => btoa(String.fromCharCode(...context.getImageData(203, 10, 52, 12).data));
          const game = (window as any).__kartDebug.game;
          const idle = readIcon();
          game.updateRace({ ...game.vehicle.state, boostKind: "start" }, 0);
          return { pixels: idle, startKeepsIcon: readIcon() === idle, startGlows: document.querySelector(".race-hud")!.classList.contains("is-boosting") };
        });
        expect(idleIcon).toMatchObject({ startKeepsIcon: true, startGlows: true });
        await page.evaluate(() => {
          const { vehicle } = (window as any).__kartDebug.game;
          vehicle.physics.runtime.committedGauge = vehicle.tuning.driftMaxGauge;
        });
        await expect.poll(async () => (await snapshot()).n2oCharges).toBeGreaterThan(0);
        await page.keyboard.down("ArrowUp");
        await page.keyboard.down("Control");
        try {
          await expect.poll(async () => (await snapshot()).boostKind).toBe("nitro");
          const nitroIcon = await canvas.evaluate((element: HTMLCanvasElement) =>
            btoa(String.fromCharCode(...element.getContext("2d")!.getImageData(203, 10, 52, 12).data)));
          expect(nitroIcon === idleIcon.pixels).toBe(false);
        } finally {
          await page.keyboard.up("Control");
          await page.keyboard.up("ArrowUp");
        }
        await page.keyboard.press("Escape");
        await pause.getByRole("button", { name: "菜单，返回练习房" }).click();
      } else {
        await page.keyboard.press("Escape");
        await pause.getByRole("button", { name: "重新开始" }).click();
        await waitForRacing();
        expect(await snapshot()).toMatchObject({ kart: "proto9", speedChannel: "cn-s4", totalLaps: 3 });
        await expect(canvas).toBeVisible();
        await expect(instruments).toHaveCount(1);
        await page.evaluate(() => (window as any).__kartDebug.game.finishRace(128_340));
        await expect(instrument).toBeHidden();
        await expect(page.getByRole("region", { name: "比赛结果" })).toBeVisible();
      }
      await expect(room.locator('[data-menu-action="start"]')).toBeVisible({ timeout: 15_000 });
      await expect(instruments).toHaveCount(0);
    }
    await speedChannel.click();
    await page.getByRole("listbox", { name: "速度频道" }).locator('[data-option-value="kr-retro-l3"]').click();
    await page.keyboard.press("F5");
    await waitForRacing();
    expect(await snapshot()).toMatchObject({ kart: "proto9", speedChannel: "kr-retro-l3", totalLaps: 3 });
    await expect(hud).toHaveAttribute("data-instrument", "retro");
    await expect(page.locator("[data-tacho-needle]")).toBeVisible();
    await expect(instruments).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("cottonX opens and closes the native dual dashboard with N2O", async ({}, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const loaded = new Set<string>();
  page.on("response", (response) => {
    if (response.ok()) loaded.add(decodeURIComponent(new URL(response.url()).pathname));
  });
  try {
    await enterRace(page, vite.resolvedUrls!.local[0], "cottonX", "village");
    const instrument = page.locator('[data-kart-instrument="dual"]');
    const canvas = instrument.locator("canvas");
    const snapshot = () => page.evaluate(() => (window as any).kartGame.snapshot());
    await expect(instrument).toHaveAttribute("data-texture-state", "ready");
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    expect(await snapshot()).toMatchObject({ phase: "racing", kart: "cottonX", speedChannel: "cn-s7" });
    await expect(canvas).toHaveJSProperty("width", 343);
    await expect(canvas).toHaveJSProperty("height", 194);
    const canvasBox = await mustBox(canvas);
    expect(canvasBox.y + canvasBox.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    const plates = [...loaded].filter(path => path.startsWith("/assets/ui/gf3044/skins/dual/타코_"));
    expect(plates.map(path => path.split("/").at(-1)).sort()).toEqual([
      "타코_1단변신_0.png", "타코_1단변신_1.png", "타코_1단변신_2.png", "타코_기본.png",
    ]);
    expect(loaded.has("/assets/karts/cottonX/kart_animations.json")).toBe(true);

    const otherBoosts = await page.evaluate(() => {
      const { game } = (window as any).__kartDebug;
      const instrument = game.hud.skin;
      const original = instrument.setBoost;
      const signals: boolean[] = [];
      instrument.setBoost = (active: boolean) => {
        signals.push(active);
        original.call(instrument, active);
      };
      try {
        for (const boostKind of ["start", "drift"]) {
          game.updateRace({ ...game.vehicle.state, boostKind }, 0);
        }
      } finally {
        instrument.setBoost = original;
      }
      return signals;
    });
    expect(otherBoosts).toEqual([false, false]);

    // Observe the original plate texture drawn to the canvas without sampling moving digits.
    await canvas.evaluate((element: HTMLCanvasElement) => {
      const context = element.getContext("2d")!;
      const drawImage = context.drawImage;
      context.drawImage = (image: CanvasImageSource, ...bounds: number[]) => {
        Reflect.apply(drawImage, context, [image, ...bounds]);
        if (!(image instanceof HTMLImageElement)) return;
        const name = decodeURIComponent(new URL(image.src).pathname.split("/").at(-1)!);
        if (name === "타코_기본.png" || name === "타코_1단변신_0.png") element.dataset.drawnPlate = name;
      };
    });
    await page.keyboard.down("ArrowUp");
    try {
      await expect(canvas).toHaveAttribute("data-drawn-plate", "타코_기본.png");
    } finally {
      await page.keyboard.up("ArrowUp");
    }
    await saveShot(page, testInfo, "cottonX-dual-idle");
    await page.evaluate(() => {
      const { vehicle } = (window as any).__kartDebug.game;
      vehicle.physics.runtime.committedGauge = vehicle.tuning.driftMaxGauge;
    });
    await expect.poll(async () => (await snapshot()).n2oCharges).toBeGreaterThan(0);
    await page.keyboard.down("ArrowUp");
    await page.keyboard.down("Control");
    try {
      await expect.poll(async () => (await snapshot()).boostKind).toBe("nitro");
      await expect(canvas).toHaveAttribute("data-drawn-plate", "타코_1단변신_0.png");
      await saveShot(page, testInfo, "cottonX-dual-boost");
    } finally {
      await page.keyboard.up("Control");
      await page.keyboard.up("ArrowUp");
    }
    await expect.poll(async () => (await snapshot()).boostKind, { timeout: 15_000 }).toBe("none");
    await expect(canvas).toHaveAttribute("data-drawn-plate", "타코_기본.png");

    const oldCanvas = await canvas.elementHandle();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "菜单，返回练习房" }).click();
    await expect(page.locator('[data-screen="room"]')).toBeVisible();
    await expect(instrument).toHaveCount(0);
    expect(await oldCanvas!.evaluate(element => [element.isConnected, element.width, element.height])).toEqual([false, 0, 0]);
  } finally {
    await page.close();
  }
});
