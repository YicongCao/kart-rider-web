import { existsSync } from "node:fs";
import type { Locator, Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

const eraKey = "kart-rider-remake.menu-hud-era.v1";
const hudLateUrl = (asset: string) => `/assets/ui/gf3044/hud-late/${asset}`;
const lateAssets = [
  "big_num.png", "st.png", "diagonal.png", "small_num.png", "digit_rank_basic.png",
  "rank_self_bg.png", "rank_strip_line.png", "rank_slot_frame.png", "rank_slot_fill.png",
  "laptime_line.png", "laptime_time.png", "laptime_best.png", "time_num.png",
  "tacho.png", "tacho_light.png", "speed_num.png",
  "n2o_solo.png", "n2o_solo_bar.png", "n2o_solo_full.png", "n2o_solo_marker.png",
  "countdown/3.png", "countdown/2.png", "countdown/1.png", "countdown/start.png",
  "callouts/finallap.png", "callouts/finish.png", "callouts/newrecord.png",
];
const countdownFile = (signal: "3" | "2" | "1" | "开始") => signal === "开始" ? "start.png" : `${signal}.png`;
const earlyCountdownSize = (signal: "3" | "2" | "1" | "开始") =>
  signal === "开始" ? [260, 77] as const : [169, 77] as const;

let server: ViteDevServer;
const baseUrl = () => server.resolvedUrls!.local[0];

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await createServer({
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  await server.listen();
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await server?.close();
});

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction((phase) => (window as any).kartGame.snapshot().phase === phase, phase);
}

async function openRoom(page: Page) {
  await page.goto(baseUrl());
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function pickEra(page: Page, era: "early" | "late") {
  await page.locator(`[data-room-hud-era="${era}"]`).click();
  await expect(page.locator(`[data-room-hud-era="${era}"]`)).toHaveAttribute("aria-pressed", "true");
}

async function startRace(page: Page) {
  await page.keyboard.press("F5");
  await waitForPhase(page, "countdown");
}

async function waitForRacing(page: Page) {
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing", null, {
    timeout: 20_000,
  });
}

async function showCountdown(page: Page, signal: "3" | "2" | "1" | "开始") {
  await page.evaluate((signal) => (window as any).__kartDebug.game.hud.showCountdown(signal), signal);
}

async function imageInfo(locator: Locator) {
  return locator.evaluate((img: HTMLImageElement) => ({
    src: img.getAttribute("src"),
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    attrWidth: img.getAttribute("width"),
    attrHeight: img.getAttribute("height"),
  }));
}

async function expectNaturalSize(locator: Locator, width: number, height: number) {
  await expect.poll(() => locator.evaluate((img: HTMLImageElement) => [
    img.naturalWidth, img.naturalHeight,
  ])).toEqual([width, height]);
}

async function expectInsideViewport(locator: Locator, width: number, height: number) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-0.5);
  expect(box!.y).toBeGreaterThanOrEqual(-0.5);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height + 0.5);
}

function backgroundImage(locator: Locator, pseudo?: string) {
  return locator.evaluate((element, pseudo) =>
    getComputedStyle(element, (pseudo || undefined) as string | undefined).backgroundImage, pseudo);
}

test("HUD 风格 defaults to early and persists late across reloads", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const early = page.locator('[data-room-hud-era="early"]');
  const late = page.locator('[data-room-hud-era="late"]');
  await openRoom(page);
  await expect(early).toHaveAttribute("aria-pressed", "true");
  await expect(late).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate((eraKey) => localStorage.getItem(eraKey), eraKey)).toBeNull();
  await late.click();
  await expect(late).toHaveAttribute("aria-pressed", "true");
  await expect(early).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate((eraKey) => localStorage.getItem(eraKey), eraKey)).toBe("late");
  await page.reload();
  await expect(page.locator('[data-room-hud-era="late"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-room-hud-era="early"]').click();
  expect(await page.evaluate((eraKey) => localStorage.getItem(eraKey), eraKey)).toBe("early");
});

test("early era keeps the existing asset paths in race", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const lateRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/assets/ui/gf3044/hud-late/")) lateRequests.push(request.url());
  });
  await openRoom(page);
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-instrument", "classic");
  expect(await hud.getAttribute("data-hud-era")).toBeNull();
  expect(await hud.getAttribute("data-texture-state")).toBeNull();
  expect(await backgroundImage(page.locator(".race-place"), "::before")).toContain("/assets/ui/gf3044/hud/big_num.png");
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain("/assets/ui/gf3044/hud/n2o_solo.png");
  await waitForRacing(page);
  for (const signal of ["3", "2", "1", "开始"] as const) {
    await showCountdown(page, signal);
    const image = page.locator(`[data-countdown-layer] img[data-signal="${signal}"]`);
    await expect(image).toBeVisible();
    const [width, height] = earlyCountdownSize(signal);
    await expectNaturalSize(image, width, height);
    expect(await imageInfo(image)).toEqual({
      src: `/assets/ui/countdown/${countdownFile(signal)}`,
      naturalWidth: width,
      naturalHeight: height,
      attrWidth: String(width),
      attrHeight: String(height),
    });
    await expectInsideViewport(image, 1024, 768);
  }
  await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
  const finalLap = page.locator("[data-race-callout] img.race-callout-art");
  await expect(finalLap).toBeVisible();
  await expectNaturalSize(finalLap, 1284, 179);
  expect(await imageInfo(finalLap)).toEqual({
    src: "/assets/ui/race/callouts/slices/finallap.png",
    naturalWidth: 1284,
    naturalHeight: 179,
    attrWidth: "1284",
    attrHeight: "179",
  });
  await expectInsideViewport(finalLap, 1024, 768);
  await page.evaluate(() => (window as any).__kartDebug.game.hud.hideRaceCallout());
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinish());
  const finish = page.locator("[data-race-callout] img.race-callout-art");
  await expect(finish).toBeVisible();
  await expectNaturalSize(finish, 825, 185);
  expect(await imageInfo(finish)).toMatchObject({
    src: "/assets/ui/race/callouts/slices/finish.png",
    naturalWidth: 825,
    naturalHeight: 185,
    attrWidth: "825",
    attrHeight: "185",
  });
  const newRecord = page.locator("[data-finish-newrecord] img");
  await expectNaturalSize(newRecord, 194, 70);
  expect(await imageInfo(newRecord)).toMatchObject({
    src: "/assets/ui/race/callouts/slices/newrecord.png",
    attrWidth: "192",
    attrHeight: "70",
  });
  expect(lateRequests).toEqual([]);
});

test("late era loads the whole hud-late group and stamps the HUD root", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const requested: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/assets/ui/gf3044/hud-late/")) requested.push(new URL(request.url()).pathname);
  });
  await openRoom(page);
  await pickEra(page, "late");
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-hud-era", "late");
  expect(await hud.getAttribute("data-texture-state")).toBeNull();
  for (const asset of lateAssets) {
    await expect.poll(() => requested.includes(hudLateUrl(asset))).toBe(true);
  }
  expect(await backgroundImage(page.locator(".race-place"), "::before")).toContain(hudLateUrl("big_num.png"));
  expect(await backgroundImage(page.locator(".race-driver"))).toContain(hudLateUrl("rank_self_bg.png"));
  expect(await backgroundImage(page.locator(".race-clock").first())).toContain(hudLateUrl("laptime_time.png"));
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain(hudLateUrl("n2o_solo.png"));
  expect(await backgroundImage(page.locator(".race-tacho-plate"))).toContain(hudLateUrl("tacho.png"));
  await waitForRacing(page);
  for (const signal of ["3", "2", "1", "开始"] as const) {
    await showCountdown(page, signal);
    const image = page.locator(`[data-countdown-layer] img[data-signal="${signal}"]`);
    await expect(image).toBeVisible();
    await expectNaturalSize(image, 250, 98);
    expect(await imageInfo(image)).toEqual({
      src: hudLateUrl(`countdown/${countdownFile(signal)}`),
      naturalWidth: 250,
      naturalHeight: 98,
      attrWidth: "250",
      attrHeight: "98",
    });
    await expectInsideViewport(image, 1024, 768);
  }
  await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
  const finalLap = page.locator("[data-race-callout] img.race-callout-art");
  await expect(finalLap).toBeVisible();
  await expectNaturalSize(finalLap, 363, 95);
  expect(await imageInfo(finalLap)).toEqual({
    src: hudLateUrl("callouts/finallap.png"),
    naturalWidth: 363,
    naturalHeight: 95,
    attrWidth: "363",
    attrHeight: "95",
  });
  await expectInsideViewport(finalLap, 1024, 768);
  await page.evaluate(() => (window as any).__kartDebug.game.hud.hideRaceCallout());
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinish());
  const finish = page.locator("[data-race-callout] img.race-callout-art");
  await expect(finish).toBeVisible();
  await expectNaturalSize(finish, 210, 110);
  expect(await imageInfo(finish)).toEqual({
    src: hudLateUrl("callouts/finish.png"),
    naturalWidth: 210,
    naturalHeight: 110,
    attrWidth: "210",
    attrHeight: "110",
  });
  await expectInsideViewport(finish, 1024, 768);
  await page.evaluate((result) => (window as any).__kartDebug.game.hud.showFinishTimes(result), {
    totalTime: 106_410,
    bestTime: 106_410,
    collisionCount: 0,
    nitroCount: 0,
    isRecord: true,
  });
  const newRecord = page.locator("[data-finish-newrecord] img");
  await expect(newRecord).toBeVisible();
  await expectNaturalSize(newRecord, 297, 109);
  expect(await imageInfo(newRecord)).toEqual({
    src: hudLateUrl("callouts/newrecord.png"),
    naturalWidth: 297,
    naturalHeight: 109,
    attrWidth: "297",
    attrHeight: "109",
  });
  await expectInsideViewport(newRecord, 1024, 768);
});

test("a missing hud-late asset falls back to the early group", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await page.route("**/assets/ui/gf3044/hud-late/big_num.png", (route) => route.abort());
  await openRoom(page);
  await pickEra(page, "late");
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-texture-state", "missing");
  expect(await hud.getAttribute("data-hud-era")).toBeNull();
  expect(await backgroundImage(page.locator(".race-place"), "::before")).toContain("/assets/ui/gf3044/hud/big_num.png");
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain("/assets/ui/gf3044/hud/n2o_solo.png");
  expect(await backgroundImage(page.locator(".race-clock").first())).toContain("/assets/ui/gf3044/hud/laptime_time.png");
  await waitForRacing(page);
  await showCountdown(page, "2");
  const countdown = page.locator('[data-countdown-layer] img[data-signal="2"]');
  await expect(countdown).toBeVisible();
  await expectNaturalSize(countdown, 169, 77);
  expect(await countdown.getAttribute("src")).toBe("/assets/ui/countdown/2.png");
  await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
  const finalLap = page.locator("[data-race-callout] img.race-callout-art");
  await expect(finalLap).toBeVisible();
  await expectNaturalSize(finalLap, 1284, 179);
  expect(await finalLap.getAttribute("src")).toBe("/assets/ui/race/callouts/slices/finallap.png");
});

test("a missing late callout falls back countdown and HUD to early", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await page.route("**/assets/ui/gf3044/hud-late/callouts/finallap.png", (route) => route.abort());
  await openRoom(page);
  await pickEra(page, "late");
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-texture-state", "missing");
  expect(await hud.getAttribute("data-hud-era")).toBeNull();
  await waitForRacing(page);
  await showCountdown(page, "3");
  const countdown = page.locator('[data-countdown-layer] img[data-signal="3"]');
  await expect(countdown).toBeVisible();
  await expectNaturalSize(countdown, 169, 77);
  expect(await countdown.getAttribute("src")).toBe("/assets/ui/countdown/3.png");
  await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
  const finalLap = page.locator("[data-race-callout] img.race-callout-art");
  await expect(finalLap).toBeVisible();
  await expectNaturalSize(finalLap, 1284, 179);
  expect(await finalLap.getAttribute("src")).toBe("/assets/ui/race/callouts/slices/finallap.png");
});

test("early and late eras differ in key selectors and screenshots", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const earlyPage = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await openRoom(earlyPage);
  await startRace(earlyPage);
  await expect(earlyPage.locator(".race-hud")).toHaveAttribute("data-instrument", "classic");
  const earlyDigit = await earlyPage.locator(".race-place").evaluate((element) => {
    const box = getComputedStyle(element, "::before");
    return { width: box.width, height: box.height };
  });
  const earlyStanding = await earlyPage.locator(".race-standing").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { height: rect.height };
  });
  await testInfo.attach("era-early", { body: await earlyPage.screenshot(), contentType: "image/png" });
  await earlyPage.close();

  const latePage = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await openRoom(latePage);
  await pickEra(latePage, "late");
  await startRace(latePage);
  await expect(latePage.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
  const lateDigit = await latePage.locator(".race-place").evaluate((element) => {
    const box = getComputedStyle(element, "::before");
    return { width: box.width, height: box.height };
  });
  const lateStanding = await latePage.locator(".race-standing").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { height: rect.height };
  });
  const lapCellSize = await latePage.locator("[data-lap] i").first().evaluate((element) => {
    const box = getComputedStyle(element);
    return box.backgroundSize;
  });
  await testInfo.attach("era-late", { body: await latePage.screenshot(), contentType: "image/png" });
  expect(lateDigit).toEqual({ width: "64px", height: "80px" });
  expect(earlyDigit).not.toEqual(lateDigit);
  expect(earlyStanding.height).not.toBe(lateStanding.height);
  expect(lateStanding.height).toBe(130);
  expect(lapCellSize).toBe("512px 160px");
});

for (const era of ["early", "late"] as const) {
  test(`${era} countdown and callouts stay inside an 844×390 landscape viewport`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
    await openRoom(page);
    if (era === "late") await pickEra(page, "late");
    await startRace(page);
    if (era === "late") {
      await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
    }
    const boxes = await page.evaluate(() => {
      const selectors = [".race-slots", ".race-standing", ".race-score", ".race-instruments", ".race-tacho"];
      return selectors.map((selector) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return { selector, x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom };
      });
    });
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(844);
      expect(box.bottom).toBeLessThanOrEqual(390);
    }

    await waitForRacing(page);
    for (const signal of ["3", "2", "1", "开始"] as const) {
      await showCountdown(page, signal);
      const image = page.locator(`[data-countdown-layer] img[data-signal="${signal}"]`);
      await expect(image).toBeVisible();
      const [width, height] = era === "late" ? [250, 98] as const : earlyCountdownSize(signal);
      await expectNaturalSize(image, width, height);
      const src = era === "late"
        ? hudLateUrl(`countdown/${countdownFile(signal)}`)
        : `/assets/ui/countdown/${countdownFile(signal)}`;
      expect(await image.getAttribute("src")).toBe(src);
      await expectInsideViewport(image, 844, 390);
    }
    await page.evaluate(() => (window as any).__kartDebug.game.hud.hideCountdown());

    await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
    const finalLap = page.locator("[data-race-callout] img.race-callout-art");
    await expect(finalLap).toBeVisible();
    await expectNaturalSize(finalLap, era === "late" ? 363 : 1284, era === "late" ? 95 : 179);
    await expectInsideViewport(finalLap, 844, 390);
    await page.evaluate(() => (window as any).__kartDebug.game.hud.hideRaceCallout());

    await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinish());
    const finish = page.locator("[data-race-callout] img.race-callout-art");
    await expect(finish).toBeVisible();
    await expectNaturalSize(finish, era === "late" ? 210 : 825, era === "late" ? 110 : 185);
    await expectInsideViewport(finish, 844, 390);

    await page.evaluate((result) => (window as any).__kartDebug.game.hud.showFinishTimes(result), {
      totalTime: 106_410,
      bestTime: 106_410,
      collisionCount: 0,
      nitroCount: 0,
      isRecord: true,
    });
    const newRecord = page.locator("[data-finish-newrecord] img");
    await expect(newRecord).toBeVisible();
    await expectNaturalSize(newRecord, era === "late" ? 297 : 194, era === "late" ? 109 : 70);
    await expectInsideViewport(newRecord, 844, 390);
  });
}
