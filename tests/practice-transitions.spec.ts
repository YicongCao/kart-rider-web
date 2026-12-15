import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

let server: ViteDevServer;
function baseUrl() { return server.resolvedUrls!.local[0]; }

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction((phase) => (window as any).kartGame.snapshot().phase === phase, phase);
}

async function openRoom(page: Page) {
  await page.goto(baseUrl());
  await page.getByRole("button", { name: "单人计时赛" }).click();
}

async function chooseTrack(page: Page, track: string) {
  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill(track);
  await page.locator(`[data-track-id="${track}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
}

test.beforeAll(async () => {
  server = await startIsolatedViteServer("practice-transitions", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await server?.close();
});

test("slow launch keeps the room, ignores repeated F5 and stale work, and retries a failed selection", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  let releaseOriginal = () => {};
  const originalResponse = new Promise<void>(resolve => { releaseOriginal = resolve; });
  const seen = { village: 0, village_R03: 0 };
  try {
    await page.route("**/assets/tracks/village/route.json", async route => {
      seen.village++;
      await originalResponse;
      await route.continue();
    });
    await page.route("**/assets/tracks/village_R03/route.json", async route => {
      seen.village_R03++;
      if (seen.village_R03 === 1) await route.fulfill({ status: 503 });
      else await route.continue();
    });
    await openRoom(page);
    const menu = page.locator("#menu-root");
    const room = page.locator('[data-screen="room"]');
    const start = room.locator('[data-menu-action="start"]');
    const progressPanel = page.getByRole("region", { name: "准备比赛" });
    const progress = page.getByRole("progressbar", { name: "赛道和车辆加载进度" });
    await start.focus();
    const firstRoom = await room.elementHandle();
    const firstStart = await start.elementHandle();
    await page.keyboard.press("F5");
    await expect.poll(() => seen.village).toBe(1);
    await expect(menu).toHaveJSProperty("inert", true);
    await expect(room).toBeVisible();
    expect(await firstRoom!.evaluate(element => element.isConnected)).toBe(true);
    await expect(progressPanel).toBeFocused();
    await expect(progressPanel).toHaveCSS("opacity", "1");
    await expect(progress).toHaveJSProperty("max", 100);
    await expect.poll(() => progress.evaluate((element: HTMLProgressElement) => element.value)).toBeGreaterThan(0);
    await expect(progress.getAttribute("value")).resolves.not.toBe("100");
    await testInfo.attach("room-during-slow-load", { body: await page.screenshot(), contentType: "image/png" });
    await page.keyboard.press("F5");
    await page.keyboard.press("F5");
    expect(seen.village).toBe(1);

    await page.keyboard.press("Escape");
    await expect(menu).toHaveJSProperty("inert", false);
    await expect(start).toBeFocused();
    expect(await firstStart!.evaluate(element => element === document.activeElement)).toBe(true);
    await expect(progressPanel).toBeHidden();
    await chooseTrack(page, "village_R03");
    await start.click();
    await expect(room).toBeVisible();
    releaseOriginal();
    const error = page.getByRole("alert");
    const retry = page.getByRole("button", { name: "重试" });
    await expect(error).toHaveText("赛道数据读取失败");
    await expect(retry).toBeFocused();
    await expect(menu).toHaveJSProperty("inert", false);
    await expect(room).toBeVisible();
    expect(seen).toEqual({ village: 1, village_R03: 1 });
    await testInfo.attach("room-with-retry", { body: await page.screenshot(), contentType: "image/png" });

    await page.keyboard.press("Enter");
    await waitForPhase(page, "countdown");
    await expect(room).toBeHidden();
    await expect(progressPanel).toBeHidden();
    await expect(retry).toBeHidden();
    await expect(menu).toHaveJSProperty("inert", false);
    expect(await page.evaluate(() => {
      const { world } = (window as any).__kartDebug;
      return { track: world.track.id, totalLaps: (window as any).kartGame.snapshot().totalLaps };
    })).toEqual({ track: "village_R03", totalLaps: 1 });
    await expect(page.locator("[data-grid-card]")).toHaveAttribute("src", /village_R03\/card\.png$/);
    expect(seen).toEqual({ village: 1, village_R03: 2 });
  } finally {
    releaseOriginal();
    await page.close();
  }
});

for (const scenario of [
  { viewport: { width: 1024, height: 768 }, touch: false },
  { viewport: { width: 844, height: 390 }, touch: true },
]) {
  const { viewport, touch } = scenario;
  test(`pause menu resumes, restarts and returns to the room at ${viewport.width}×${viewport.height}`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport, hasTouch: touch });
    try {
      let routeRequests = 0;
      page.on("request", request => {
        if (request.url().endsWith("/tracks/village/route.json")) routeRequests++;
      });
      await openRoom(page);
      const menu = page.locator("#menu-root");
      const room = page.locator('[data-screen="room"]');
      const kartId = touch ? "cotton6" : "shefferV1";
      const speedChannel = touch ? "kr-retro-l3" : "cn-s7";
      await room.locator('[data-room-hud-era="late"]').click();
      if (touch) {
        await room.getByRole("combobox", { name: "速度频道" }).tap();
        await page.getByRole("listbox", { name: "速度频道" }).locator(`[data-option-value="${speedChannel}"]`).tap();
      }
      await room.locator('[data-menu-action="karts"]').first().click();
      await page.locator("[data-kart-search]").fill(kartId);
      await page.locator(`[data-kart-id="${kartId}"]`).click();
      await page.locator('[data-menu-action="apply"]').click();
      const start = room.locator('[data-menu-action="start"]');
      const pause = page.getByRole("button", { name: "暂停", exact: true });
      const dialog = page.getByRole("dialog", { name: "菜单", exact: true });
      const resume = dialog.getByRole("button", { name: "继续比赛" });
      const restart = dialog.getByRole("button", { name: "重新开始" });
      const quit = dialog.getByRole("button", { name: "菜单，返回练习房" });
      const pauseGame = () => touch ? pause.tap() : page.keyboard.press("Escape");
      const map = page.locator("[data-race-map]");
      const mapToggle = map.locator('[data-hud-action="map"]');
      const mute = page.locator('[data-hud-action="mute"]');
      const hud = page.locator(".race-hud");
      if (touch) await start.tap();
      else await start.click();
      await waitForPhase(page, "racing");
      await expect(hud).toHaveAttribute("data-instrument", touch ? "retro" : "v1");
      await expect(hud.locator("[data-item-slot]:visible")).toHaveCount(touch ? 2 : 3);
      await page.keyboard.down("ArrowUp");
      await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 7);
      await page.keyboard.up("ArrowUp");
      await pauseGame();
      await expect(dialog).toBeVisible();
      await expect(resume).toBeFocused();
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(mute).toHaveAttribute("aria-label", "静音");
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(mute).toHaveAttribute("aria-label", "静音");
      await page.keyboard.press("Alt+m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(mute).toHaveAttribute("aria-label", "开启声音");
      await page.keyboard.press("F5");
      await expect(dialog).toBeVisible();
      await expect(resume).toBeFocused();
      expect(await dialog.boundingBox()).toEqual({
        x: (viewport.width - 230) / 2, y: (viewport.height - 160) / 2, width: 230, height: 160,
      });
      await expect(dialog).toHaveCSS("border-width", "0px");
      const sliced = await dialog.evaluate(element => getComputedStyle(element, "::before").borderImageSlice);
      expect(sliced).toBe("41 18 13 fill");
      const paused = await page.evaluate(() => (window as any).kartGame.snapshot());
      await expect.poll(() => page.evaluate(() => (window as any).kartGame.snapshot().time)).toBe(paused.time);
      if (!touch) {
        await page.keyboard.press("Tab");
        await expect(restart).toBeFocused();
        await restart.hover();
        await expect(restart.locator('[data-state="2"]')).toHaveCSS("visibility", "visible");
        const box = (await restart.boundingBox())!;
        await page.mouse.move(box.x + 20, box.y + 12);
        await page.mouse.down();
        await expect(restart.locator('[data-state="3"]')).toHaveCSS("visibility", "visible");
        await page.mouse.move(20, 20);
        await page.mouse.up();
        await page.keyboard.press("Shift+Tab");
        await expect(resume).toBeFocused();
      }
      await testInfo.attach(`practice-pause-${viewport.width}`, { body: await page.screenshot(), contentType: "image/png" });
      if (touch) await resume.tap();
      else await page.keyboard.press("Escape");
      await waitForPhase(page, "racing");
      await expect(dialog).toBeHidden();
      await expect(mapToggle).toHaveAttribute("aria-keyshortcuts", "M");
      await expect(mute).toHaveAttribute("aria-keyshortcuts", "Alt+M");
      await page.keyboard.press("Shift+m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await map.evaluate(element => element.setAttribute("inert", ""));
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await map.evaluate(element => element.removeAttribute("inert"));
      await page.keyboard.down("m");
      await page.keyboard.down("m");
      await page.keyboard.up("m");
      await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
      await expect(mute).toHaveAccessibleName("开启声音");
      if (touch) {
        await mapToggle.tap();
        await mute.tap();
      } else {
        await mapToggle.click();
        await mute.click();
      }
      await expect(map).toHaveAttribute("data-map-anchor", "inner-left");
      await expect(mute).toHaveAccessibleName("静音");

      await pauseGame();
      if (touch) await restart.tap();
      else {
        await page.keyboard.press("Tab");
        await expect(restart).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await waitForPhase(page, "countdown");
      await expect(hud).toHaveAttribute("data-instrument", touch ? "retro" : "v1");
      await expect(hud.locator("[data-item-slot]:visible")).toHaveCount(touch ? 2 : 3);
      await expect(mapToggle).toBeDisabled();
      await page.keyboard.press("F5");
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(mute).toHaveAttribute("aria-label", "静音");
      expect(await page.evaluate(() => (window as any).kartGame.snapshot())).toMatchObject({
        track: paused.track, kart: kartId, speedChannel, time: 0, lap: 0, totalLaps: 2,
      });
      expect(routeRequests).toBe(1);
      await expect(dialog).toBeHidden();
      await waitForPhase(page, "racing");
      await pauseGame();
      if (touch) await quit.tap();
      else await quit.click();
      await expect(room).toBeVisible();
      await expect(start).toBeFocused();
      await expect(dialog).toBeHidden();
      await expect(menu).toHaveJSProperty("inert", false);
      await page.keyboard.press("m");
      await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
      await expect(mute).toHaveAttribute("aria-label", "静音");
      await page.keyboard.press("F5");
      await waitForPhase(page, "countdown");
      await expect(page.locator("[data-loading]")).toBeHidden();
      await expect(page.locator(".touch-controls")).toHaveJSProperty("inert", false);
      expect(routeRequests).toBe(1);
    } finally {
      await page.close();
    }
  });
}
