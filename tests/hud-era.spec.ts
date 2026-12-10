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
];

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

test("late era stays inside an 844×390 touch viewport", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  await openRoom(page);
  await pickEra(page, "late");
  await startRace(page);
  await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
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
});
