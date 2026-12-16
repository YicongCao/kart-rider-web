import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { PRACTICE_RECORDS_KEY, practiceLapRule } from "../src/game/practice-records";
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

const LEGACY_KEY = "kart-rider-remake.records.v1";
const startSelector = '[data-menu-action="start"]';

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction((phase) => (window as any).kartGame.snapshot().phase === phase, phase);
}

async function chooseTrack(page: Page, id: string) {
  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill(id);
  await page.locator(`[data-track-id="${id}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
}

// Move along the actual collision-backed route while the production Game loop
// handles the gates, clock, records and room transition.
async function positionOnLap(page: Page, progress: number, time?: number) {
  await page.evaluate(({ progress, time }) => {
    const { game, world: { route, collision } } = (window as any).__kartDebug;
    const index = route.points.findIndex((point: { s: number }) => point.s >= progress * route.length);
    const { p: [x, height, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, height, z);
    if (y === null) throw new Error(`Missing road at ${progress} on ${route.length} m test route`);
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]));
    if (time !== undefined) game.vehicle.elapsedMs = time * 1000;
  }, { progress, time });
  await page.waitForFunction((progress) => {
    const { game, world: { route } } = (window as any).__kartDebug;
    return Math.abs(game.previousProgress / route.length - progress) < .012;
  }, progress);
}

async function crossLine(page: Page, seconds: number) {
  await positionOnLap(page, .48);
  await positionOnLap(page, .96);
  await positionOnLap(page, .02, seconds);
}

function timeText(ms: number) {
  const totalHundredths = Math.floor(ms / 10);
  return [Math.floor(totalHundredths / 6000), Math.floor(totalHundredths / 100) % 60, totalHundredths % 100]
    .map(part => String(part).padStart(2, "0")).join(":");
}

function roomTime(ms: number) {
  const [minutes, seconds, hundredths] = timeText(ms).split(":");
  return `${minutes}′${seconds}″${hundredths}`;
}

test("room starts use GF3044 lap counts and return with the correct PB and vehicle statistics", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await startIsolatedViteServer("race-feedback", { logLevel: "silent" });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
    const scenarios = [
      { viewport: { width: 1024, height: 768 }, id: "village_I04", laps: 3, touch: false },
      { viewport: { width: 1270, height: 720 }, id: "village", laps: 2, touch: false },
      { viewport: { width: 844, height: 390 }, id: "village_R03", laps: 1, touch: true },
    ];
    for (const { viewport, id, laps, touch } of scenarios) {
      const page = await browser.newPage({ viewport, hasTouch: touch, reducedMotion: touch ? "reduce" : "no-preference" });
      page.setDefaultTimeout(15_000);
      const channel = laps === 2 ? "kr-retro-l3" : "cn-s7";
      const roomKey = laps === 2 ? `${channel}/${id}` : id;
      const recordKey = `${laps}/${roomKey}`;
      const legacy = { bestTime: 10_000, bestLap: 1_000, runs: 2 };
      const legacyRecords = { [roomKey]: legacy, "cn-s4/village": { bestTime: 12_000, bestLap: 3_000, runs: 1 } };
      await page.addInitScript(({ legacyKey, storageKey, legacyRecords }) => {
        if (!localStorage.getItem(legacyKey)) localStorage.setItem(legacyKey, JSON.stringify(legacyRecords));
        const originalPlay = HTMLMediaElement.prototype.play;
        const setItem = Storage.prototype.setItem;
        (window as any).playedSounds = [];
        (window as any).recordWrites = 0;
        HTMLMediaElement.prototype.play = function () {
          (window as any).playedSounds.push(new URL(this.src, location.href).pathname);
          return originalPlay.call(this);
        };
        Storage.prototype.setItem = function (key, value) {
          if (key === storageKey) (window as any).recordWrites++;
          return setItem.call(this, key, value);
        };
      }, { legacyKey: LEGACY_KEY, storageKey: PRACTICE_RECORDS_KEY, legacyRecords });

      await page.goto(vite.resolvedUrls!.local[0]);
      await page.getByRole("button", { name: "单人计时赛" }).click();
      await page.locator('[data-room-hud-era="early"]').click();
      if (id !== "village") await chooseTrack(page, id);
      if (channel !== "cn-s7") {
        await page.getByRole("combobox", { name: "速度频道" }).click();
        await page.getByRole("listbox", { name: "速度频道" }).locator(`[data-option-value="${channel}"]`).click();
      }
      await page.locator('[data-screen="room"] [data-menu-action="karts"]').first().click();
      await page.locator("[data-kart-search]").fill("cotton6");
      await page.locator('[data-kart-id="cotton6"]').click();
      await page.locator('[data-menu-action="apply"]').click();
      const room = page.locator('[data-screen="room"]');
      const roomRecord = room.locator('[data-room-record="time"]');
      await expect(roomRecord).toHaveText(laps === 2 ? roomTime(legacy.bestTime) : "—");
      if (id === "village_I04") {
        await page.evaluate(() => {
          const audio = (window as any).__kartDebug.game.audio;
          const sfx = audio.sfx.bind(audio);
          (window as any).raceSfxCalls = [];
          audio.sfx = (name: string) => {
            (window as any).raceSfxCalls.push(name);
            return sfx(name);
          };
        });
      }
      const start = page.locator(startSelector);
      if (touch) await start.tap();
      else await page.keyboard.press("F5");
      await waitForPhase(page, "countdown");
      const snapshot = () => page.evaluate(() => (window as any).kartGame.snapshot());
      await expect(room).toBeHidden();
      await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "early");
      await expect(page.locator("[data-lap]")).toHaveText("0");
      await expect(page.locator("[data-total-laps]")).toHaveText(String(laps));
      expect(await snapshot()).toMatchObject({
        track: id, kart: "cotton6", speedChannel: channel, lap: 0, time: 0, totalLaps: laps, nativeLaps: laps,
      });
      if (channel === "kr-retro-l3") {
        const motor = await page.evaluate(() => (window as any).__kartDebug.game.audio.engine.src);
        expect(new URL(motor).pathname).toBe("/assets/audio/cotton6/motor.ogg");
        await expect(page.locator(".race-hud")).toHaveAttribute("data-instrument", "retro");
      }
      await waitForPhase(page, "racing");
      if (id === "village_I04") {
        const calls: string[] = await page.evaluate(() => (window as any).raceSfxCalls);
        expect(calls).toEqual(["click", "countdown", "countdown", "countdown", "countGo"]);
      }
      await expect(page.locator("[data-lap]")).toHaveText("1");
      const callout = page.locator("[data-race-callout]");
      const activeSlot = page.locator('[data-item-slot="0"]');
      const ready = page.locator("[data-nitro-ready]");

      if (channel === "kr-retro-l3") {
        const needle = page.locator("[data-tacho-needle]");
        await expect(needle).toBeVisible({ timeout: 15000 });
        await expect(needle).toHaveAttribute("transform", "rotate(-180.0 80 80)");
        await page.keyboard.down("ArrowUp");
        await expect(needle).not.toHaveAttribute("transform", "rotate(-180.0 80 80)");
        await page.keyboard.up("ArrowUp");
        await testInfo.attach("1270x720-kr-retro-l3", { body: await page.screenshot(), contentType: "image/png" });
      }
      if (laps === 1) {
        // Back over the line from the grid, then drive forward over it again.
        await positionOnLap(page, .96);
        await positionOnLap(page, .02);
        expect(await snapshot()).toMatchObject({ phase: "racing", lap: 0 });
        await expect(callout).toBeHidden();
      }
      if (laps === 3) {
        await page.waitForFunction(() => (window as any).kartGame.snapshot().time > 1.35);
        // Charge once. The Control press consumes N2O through the normal input loop.
        await page.evaluate(() => {
          const vehicle = (window as any).__kartDebug.game.vehicle;
          vehicle.physics.runtime.committedGauge = vehicle.tuning.driftMaxGauge;
        });
        await expect(ready).toBeVisible();
        await expect(ready).toHaveRole("status");
        await expect(activeSlot).toHaveAttribute("aria-label", "氮气已就绪");
        const icon = await activeSlot.evaluate(element => getComputedStyle(element, "::after").backgroundImage);
        expect(icon).toContain("gf3044/hud/item6.png");
        const slotBounds = (await activeSlot.boundingBox())!;
        expect(slotBounds.x).toBeGreaterThanOrEqual(0);
        expect(slotBounds.x + slotBounds.width).toBeLessThan(viewport.width);
        await page.keyboard.down("ArrowUp");
        await page.keyboard.down("Control");
        await page.waitForFunction(() => (window as any).kartGame.snapshot().nitroCount === 1);
        await page.keyboard.up("Control");
        await page.keyboard.up("ArrowUp");
        await expect(ready).toBeHidden();
        await page.evaluate(() => { (window as any).__kartDebug.game.vehicle.physics.runtime.resultCrashCount = 17; });
      }

      const lapEndTimes = laps === 3 ? [35, 76, 106.41] : laps === 2 ? [44, 91] : [53];
      for (const [index, seconds] of lapEndTimes.entries()) {
        await crossLine(page, seconds);
        if (index + 1 === laps) break;
        await expect(page.locator("[data-lap]")).toHaveText(String(index + 2));
        await expect(page.locator("[data-best-lap]")).toHaveText(/^0:[34]\d:/);
        const notice = page.locator("[data-race-notice]");
        await expect(notice).toBeVisible();
        await expect(notice.locator(".is-best")).toHaveCount(index === 0 ? 1 : 0);
        await expect(notice.locator("strong")).toHaveText(index === 0 && laps === 3 ? /^0:35:/ : /^0:4\d:/);
        const lastLap = index + 2 === laps;
        await expect(callout).toHaveAttribute("data-kind", lastLap ? "last-lap" : "second-lap");
        await expect(callout.locator("img")).toHaveAttribute("src",
          lastLap ? /hud-early\/finallap\.png/ : /hud-early\/2lap\.png/);
      }
      await waitForPhase(page, "finished");
      await expect(callout).toHaveAttribute("data-kind", "finish");
      await expect(page.locator("[data-race-notice]")).toBeEmpty();
      const finishArt = callout.locator(".race-callout-art");
      await expect(finishArt).toHaveAttribute("src", /hud-early\/finish\.png/);
      const finishLayout = await finishArt.evaluate((image: HTMLImageElement) => ({
        width: image.offsetWidth,
        top: image.parentElement!.offsetTop,
      }));
      expect(finishLayout.width).toBe(Math.round(Math.min(viewport.width * 0.41, viewport.height * 0.55)));
      expect(finishLayout.top).toBe(Math.round(viewport.height * 0.3));
      await expect(page.locator("[data-tacho]")).toBeHidden();
      const finishPose = await snapshot();
      const isRecord = laps !== 2;
      const result = page.locator("[data-finish-times]");
      await expect(result).toBeVisible();
      await expect(result).toBeFocused();
      await page.keyboard.press("F5");
      await expect(result).toBeFocused();
      await expect(room).toBeHidden();
      await expect(result).toHaveAttribute("data-record", String(isRecord));
      await expect(result.locator("[data-finish-total]")).toHaveAttribute("data-value", timeText(finishPose.time * 1000));
      await expect(result.locator("[data-finish-best]")).toHaveAttribute("data-value", isRecord ? timeText(finishPose.time * 1000) : "00:10:00");
      await expect(result.locator("[data-finish-crash]")).toHaveAttribute("data-value", laps === 3 ? "17" : "0");
      await expect(result.locator("[data-finish-boost]")).toHaveAttribute("data-value", laps === 3 ? "1" : "0");
      if (isRecord) await expect(result.locator("[data-finish-newrecord]")).toBeVisible();
      else await expect(result.locator("[data-finish-newrecord]")).toBeHidden();
      expect(await snapshot()).toMatchObject({ time: finishPose.time, x: finishPose.x, z: finishPose.z, lap: laps });
      await testInfo.attach(`${id}-timing-${viewport.width}`, { body: await page.screenshot(), contentType: "image/png" });
      await expect(room).toBeVisible({ timeout: 15000 });
      await expect(start).toBeFocused();
      await expect(result).toBeHidden();
      await expect(page.locator("[data-finish-newrecord]")).toBeHidden();
      expect(await page.evaluate(() => (document.querySelector("#menu-root") as HTMLElement).inert)).toBe(false);

      const records = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), PRACTICE_RECORDS_KEY);
      const saved = (await records())[recordKey];
      expect(saved.runs).toBe(isRecord ? 1 : 3);
      expect(saved.bestTime).toBeCloseTo(isRecord ? finishPose.time * 1000 : legacy.bestTime, 4);
      if (isRecord) {
        expect(saved.bestLap).toBeCloseTo(laps === 3 ? 30_410 : finishPose.time * 1000, -2);
        expect(saved.bestRun).toEqual({ laps, kartId: "cotton6", collisionCount: laps === 3 ? 17 : 0, nitroCount: laps === 3 ? 1 : 0 });
        expect((await records())[`2/${roomKey}`]).toEqual(legacy);
      } else {
        expect(saved.bestLap).toBe(legacy.bestLap);
        expect(saved.bestRun).toBeUndefined();
      }
      expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), LEGACY_KEY)).toEqual(legacyRecords);
      await expect(roomRecord).toHaveText(roomTime(saved.bestTime));
      const paths: string[] = await page.evaluate(() => (window as any).playedSounds);
      expect(paths.filter(path => path === "/assets/audio/final-lap.flac")).toHaveLength(laps === 1 ? 0 : 1);
      expect(paths.filter(path => path === "/assets/audio/race-finish.flac")).toHaveLength(1);
      expect(await page.evaluate(() => (window as any).recordWrites)).toBe(1);

      await page.keyboard.press("F5");
      await waitForPhase(page, "countdown");
      await expect(page.locator("[data-lap]")).toHaveText("0");
      await expect(page.locator("[data-total-laps]")).toHaveText(String(laps));
      await expect(page.locator("[data-finish-stage]")).toBeHidden();
      await expect(activeSlot).toHaveAttribute("aria-label", "空道具栏");
      expect(await snapshot()).toMatchObject({ track: id, kart: "cotton6", speedChannel: channel, nitroCount: 0 });
      await expect(page.locator(".race-hud")).toHaveAttribute("data-instrument", "retro");
      if (laps === 3) {
        // A slower run can still improve the independent lap record. Its finish
        // counters are visible while the earlier total-time PB retains its details.
        await waitForPhase(page, "racing");
        await page.evaluate(() => { (window as any).__kartDebug.game.vehicle.physics.runtime.resultCrashCount = 3; });
        // KartSim stores the grid position as f32, just behind the seam on village_I04.
        // Sample the first straight before jumping to the middle of the first lap.
        await positionOnLap(page, .02);
        for (const seconds of [55, 110, 128.34]) await crossLine(page, seconds);
        await waitForPhase(page, "finished");
        await expect(result).toBeVisible();
        await expect(result).toHaveAttribute("data-record", "false");
        await expect(result.locator("[data-finish-newrecord]")).toBeHidden();
        await expect(result.locator("[data-finish-best]")).toHaveAttribute("data-value", timeText(saved.bestTime));
        await expect(result.locator("[data-finish-crash]")).toHaveAttribute("data-value", "3");
        await expect(result.locator("[data-finish-boost]")).toHaveAttribute("data-value", "0");
        await expect(room).toBeVisible({ timeout: 15000 });
        const after = (await records())[recordKey];
        expect(after).toMatchObject({ runs: 2, bestTime: saved.bestTime, bestRun: saved.bestRun });
        expect(after.bestLap).toBeCloseTo(18_340, -2);
        await page.reload();
        await expect(roomRecord).toHaveText(roomTime(saved.bestTime));
      }
      await page.close();
    }
    expect(practiceLapRule("factory_R01")).toEqual({ laps: 1, native: 1 });
    expect(practiceLapRule("mine_S03")).toEqual({ laps: 2, native: null });
  } finally {
    await browser?.close();
    await vite.close();
  }
});
