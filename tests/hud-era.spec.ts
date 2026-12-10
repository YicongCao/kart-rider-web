import { existsSync } from "node:fs";
import type { Locator, Page } from "playwright";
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

const eraKey = "kart-rider-remake.menu-hud-era.v1";
const hudLateUrl = (asset: string) => `/assets/ui/gf3044/hud-late/${asset}`;
const hudEarlyUrl = (asset: string) => `/assets/ui/gf3044/hud-early/${asset}`;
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
  signal === "开始" ? [222, 68] as const : [169, 77] as const;

let server: ViteDevServer;
const baseUrl = () => server.resolvedUrls!.local[0];

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await startIsolatedViteServer("hud-era", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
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

async function chooseTrack(page: Page, id: string) {
  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill(id);
  await page.locator(`[data-track-id="${id}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
}

async function positionOnLap(page: Page, progress: number, time?: number) {
  await page.evaluate(({ progress, time }) => {
    const { game, world: { route, collision } } = (window as any).__kartDebug;
    const index = route.points.findIndex((point: { s: number }) => point.s >= progress * route.length);
    const { p: [x, height, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, height, z);
    if (y === null) throw new Error(`Missing road at ${progress} on ${route.length} m test route`);
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]));
    if (time !== undefined) game.vehicle.elapsedSeconds = time;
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

async function armCalloutTiming(page: Page) {
  await page.evaluate(() => {
    const callout = document.querySelector("[data-race-callout]") as HTMLElement | null;
    if (!callout) throw new Error("missing race callout");
    (window as any).__calloutTiming = { shown: 0, hidden: 0 };
    const observer = new MutationObserver(() => {
      const timing = (window as any).__calloutTiming;
      if (!callout.hidden && !timing.shown) timing.shown = performance.now();
      if (callout.hidden && timing.shown) {
        timing.hidden = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(callout, { attributes: true, attributeFilter: ["hidden"] });
  });
}

async function calloutVisibleMs(page: Page) {
  return page.evaluate(() => {
    const timing = (window as any).__calloutTiming;
    return timing.hidden - timing.shown;
  });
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

async function opaqueBounds(page: Page, src: string) {
  return page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("missing 2d context");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let left = canvas.width;
    let top = canvas.height;
    let right = 0;
    let bottom = 0;
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        if (data[(y * canvas.width + x) * 4 + 3] === 0) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
    }
    return { width: canvas.width, height: canvas.height, left, top, right, bottom };
  }, src);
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

test("early START asset has no transparent padding", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  await page.goto(baseUrl());
  expect(await opaqueBounds(page, "/assets/ui/countdown/start.png")).toEqual({
    width: 222,
    height: 68,
    left: 0,
    top: 0,
    right: 222,
    bottom: 68,
  });
});

test("early era renders the reference HUD and early countdown art", async ({ browser }) => {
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
  await expect(hud).toHaveAttribute("data-hud-era", "early-ref");
  expect(await hud.getAttribute("data-texture-state")).toBeNull();
  expect(await backgroundImage(page.locator(".race-place"))).toContain(hudEarlyUrl("rank_ordinals.png"));
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain(hudEarlyUrl("n2o_solo.png"));
  expect(await backgroundImage(page.locator(".race-tacho-plate"))).toContain(hudEarlyUrl("gauge.png"));
  await page.evaluate(() => (window as any).__kartDebug.game.hud.setStandings(2, 8));
  const place = page.locator(".race-place");
  await expect(place).toHaveAttribute("aria-label", "第 2 名，共 8 位车手");
  await expect(place).toHaveAttribute("data-standing-position", "2");
  expect(await place.evaluate((element) => element.style.getPropertyValue("--place-rank"))).toBe("68");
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
  await armCalloutTiming(page);
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
  const callout = page.locator("[data-race-callout]");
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
  await expect(callout).toBeHidden({ timeout: 2000 });
  const visibleMs = await calloutVisibleMs(page);
  expect(visibleMs).toBeGreaterThanOrEqual(800);
  expect(visibleMs).toBeLessThanOrEqual(1400);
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

test("a missing early reference asset falls back to the classic early HUD", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await page.route("**/assets/ui/gf3044/hud-early/gauge.png", (route) => route.abort());
  await openRoom(page);
  await startRace(page);
  const hud = page.locator(".race-hud");
  expect(await hud.getAttribute("data-hud-era")).toBeNull();
  expect(await hud.getAttribute("data-texture-state")).toBeNull();
  expect(await backgroundImage(page.locator(".race-place"), "::before")).toContain("/assets/ui/gf3044/hud/big_num.png");
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain("/assets/ui/gf3044/hud/n2o_solo.png");
  await expect(page.locator("[data-lap]")).toHaveText("1");
  await waitForRacing(page);
  await showCountdown(page, "2");
  const countdown = page.locator('[data-countdown-layer] img[data-signal="2"]');
  await expect(countdown).toBeVisible();
  await expectNaturalSize(countdown, 169, 77);
  expect(await countdown.getAttribute("src")).toBe("/assets/ui/countdown/2.png");
});

test("early reference HUD replaces the retro dial without changing channel", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await openRoom(page);
  await page.getByRole("combobox", { name: "速度频道" }).click();
  await page.getByRole("listbox", { name: "速度频道" }).locator('[data-option-value="kr-retro-l3"]').click();
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-instrument", "retro");
  await expect(hud).toHaveAttribute("data-hud-era", "early-ref");
  await expect(page.locator(".race-tacho-dial")).toBeHidden();
  await expect(page.locator(".race-kart-skin")).toBeHidden();
  await expect(page.locator(".race-tacho-plate")).toBeVisible();
  expect(await backgroundImage(page.locator(".race-tacho-plate"))).toContain(hudEarlyUrl("gauge.png"));
  await expect(page.locator("[data-era-needle]")).toBeVisible();
  await expect(page.locator("[data-tacho-needle]")).toBeHidden();
});

for (const viewport of [
  { width: 960, height: 720, touch: false },
  { width: 1024, height: 768, touch: false },
  { width: 844, height: 390, touch: true },
] as const) {
  test(`normal practice entry shows the real early countdown and last-lap callout at ${viewport.width}×${viewport.height}`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport, hasTouch: viewport.touch });
    await openRoom(page);
    await chooseTrack(page, "village");
    await expect(page.locator('[data-room-hud-era="early"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator('[data-menu-action="start"]').click();
    await waitForPhase(page, "countdown");
    const hud = page.locator(".race-hud");
    await expect(hud).toHaveAttribute("data-hud-era", "early-ref");
    await expect(page.locator("[data-lap]")).toHaveText("0");
    await expect(page.locator("[data-total-laps]")).toHaveText("2");

    const three = page.locator('[data-countdown-layer] img[data-signal="3"]');
    await expect(three).toBeVisible();
    await expectNaturalSize(three, 169, 77);
    expect(await three.getAttribute("src")).toBe("/assets/ui/countdown/3.png");
    const two = page.locator('[data-countdown-layer] img[data-signal="2"]');
    await expect(two).toBeVisible();
    const countdownLayer = page.locator("[data-countdown-layer]");
    const twoBox = await countdownLayer.boundingBox();
    expect((twoBox!.y + twoBox!.height / 2) / viewport.height).toBeCloseTo(0.505, 2);
    await expect(page.locator("[data-lap]")).toHaveText("0");
    await expect(page.locator("[data-total-laps]")).toHaveText("2");
    await expect(page.locator("[data-speed]")).toHaveText("000");
    await expect(page.locator("[data-nitro-shell]")).toHaveAttribute("aria-valuenow", "0");
    await expect(page.locator("[data-grid-preview]")).toBeHidden();
    const start = page.locator('[data-countdown-layer] img[data-signal="开始"]');
    await expect(start).toBeVisible({ timeout: 10_000 });
    await expectNaturalSize(start, 222, 68);
    expect(await start.getAttribute("src")).toBe("/assets/ui/countdown/start.png");
    const startBox = await countdownLayer.boundingBox();
    expect(startBox!.width / viewport.width).toBeCloseTo(0.565, 2);
    expect((startBox!.y + startBox!.height / 2) / viewport.height).toBeCloseTo(0.507, 2);
    expect(startBox!.width / startBox!.height).toBeCloseTo(542 / 78, 1);
    const tachoBox = await page.locator(".race-tacho-plate").boundingBox();
    expect(tachoBox).not.toBeNull();
    const overlapWidth = Math.max(0,
      Math.min(startBox!.x + startBox!.width, tachoBox!.x + tachoBox!.width)
      - Math.max(startBox!.x, tachoBox!.x));
    const overlapHeight = Math.max(0,
      Math.min(startBox!.y + startBox!.height, tachoBox!.y + tachoBox!.height)
      - Math.max(startBox!.y, tachoBox!.y));
    expect(overlapWidth * overlapHeight).toBe(0);
    if (viewport.touch) {
      const pedalsBox = await page.locator(".touch-pedals").boundingBox();
      expect(pedalsBox).not.toBeNull();
      const pedalOverlapWidth = Math.max(0,
        Math.min(tachoBox!.x + tachoBox!.width, pedalsBox!.x + pedalsBox!.width)
        - Math.max(tachoBox!.x, pedalsBox!.x));
      const pedalOverlapHeight = Math.max(0,
        Math.min(tachoBox!.y + tachoBox!.height, pedalsBox!.y + pedalsBox!.height)
        - Math.max(tachoBox!.y, pedalsBox!.y));
      expect(pedalOverlapWidth * pedalOverlapHeight).toBe(0);
    }

    await waitForRacing(page);
    await expect(page.locator("[data-lap]")).toHaveText("1");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().time > 1.35);
    await armCalloutTiming(page);
    await crossLine(page, 53);
    await expect(page.locator("[data-lap]")).toHaveText("2");
    const callout = page.locator("[data-race-callout]");
    await expect(callout).toHaveAttribute("data-kind", "last-lap");
    await expect(page.locator("[data-race-notice]")).toBeHidden();
    const lastLap = callout.locator("img.race-callout-art");
    await expect(lastLap).toBeVisible();
    await expectNaturalSize(lastLap, 1284, 179);
    expect(await lastLap.getAttribute("src")).toBe("/assets/ui/race/callouts/slices/finallap.png");
    await expectInsideViewport(lastLap, viewport.width, viewport.height);
    const lastLapBox = await callout.boundingBox();
    expect(lastLapBox!.width / viewport.width).toBeCloseTo(0.45, 2);
    expect((lastLapBox!.y + lastLapBox!.height / 2) / viewport.height).toBeCloseTo(0.3, 2);
    await testInfo.attach(`natural-last-lap-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await expect(callout).toBeHidden({ timeout: 3000 });
    const visibleMs = await calloutVisibleMs(page);
    expect(visibleMs).toBeGreaterThanOrEqual(800);
    expect(visibleMs).toBeLessThanOrEqual(1400);

    await crossLine(page, 106);
    await expect(page.locator("[data-finish-stage]")).toBeVisible({ timeout: 5000 });
    const finishCallout = page.locator('[data-race-callout][data-kind="finish"]');
    await expect(finishCallout.locator("img.race-callout-art")).toBeVisible();
    const finishBox = await finishCallout.boundingBox();
    expect(finishBox!.width / viewport.width).toBeCloseTo(0.396, 2);
    expect((finishBox!.y + finishBox!.height / 2) / viewport.height).toBeCloseTo(0.309, 2);
    await expectInsideViewport(finishCallout, viewport.width, viewport.height);
  });
}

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
  await armCalloutTiming(page);
  await page.evaluate(() => (window as any).__kartDebug.game.hud.showFinalLap());
  const callout = page.locator("[data-race-callout]");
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
  await expect(callout).toBeHidden({ timeout: 2000 });
  const lateMs = await calloutVisibleMs(page);
  expect(lateMs).toBeGreaterThanOrEqual(550);
  expect(lateMs).toBeLessThanOrEqual(1000);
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
