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
const hudLateUrl = (asset: string) => `/assets/ui/gf3044/hud/${asset}`;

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
  await page.getByRole("button", { name: "单人计时赛" }).click();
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

function opaquePixels(portrait: Locator) {
  return portrait.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data
      .filter((value, index) => index % 4 === 3 && value > 0).length);
}

test("HUD 风格 defaults to late and preserves explicit preferences across reloads", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const early = page.locator('[data-room-hud-era="early"]');
  const late = page.locator('[data-room-hud-era="late"]');
  await openRoom(page);
  await expect(early).toHaveAttribute("aria-pressed", "false");
  await expect(late).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate((eraKey) => localStorage.getItem(eraKey), eraKey)).toBeNull();
  await early.click();
  expect(await page.evaluate(key => localStorage.getItem(key), eraKey)).toBe("early");
  await page.reload();
  await expect(early).toHaveAttribute("aria-pressed", "true");
  await expect(late).toHaveAttribute("aria-pressed", "false");
  await late.click();
  await expect(late).toHaveAttribute("aria-pressed", "true");
  await expect(early).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate((eraKey) => localStorage.getItem(eraKey), eraKey)).toBe("late");
  await page.reload();
  await expect(late).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(key => localStorage.setItem(key, "invalid"), eraKey);
  await page.reload();
  await expect(late).toHaveAttribute("aria-pressed", "true");
});

test("early era uses the selected rider, analog dial and compact timing on the default channel", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const lateRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/assets/ui/gf3044/hud-late/")) lateRequests.push(request.url());
  });
  await openRoom(page);
  await pickEra(page, "early");
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-instrument", "retro");
  await expect(hud).toHaveAttribute("data-hud-era", "early");
  expect(await hud.getAttribute("data-texture-state")).toBeNull();
  expect(await backgroundImage(page.locator(".race-place"))).toContain("hud-early/rank_ordinals.png");
  expect(await backgroundImage(page.locator(".race-clock").last())).toContain("hud-early/best_label.png");
  await expect(page.locator("[data-tacho-needle]")).toBeVisible();
  await expect(page.locator("[data-speed]")).toHaveText("000");
  await expect(page.locator("[data-lap]")).toHaveText("0");
  await expect(page.locator("[data-race-time]")).toHaveText("0:00:00");
  await expect(page.locator('[data-signal="开始"]')).toHaveAttribute("src", /hud-early\/grid\/start\.png/);
  await expect(page.locator('[data-signal="2"]')).toHaveAttribute("src", /hud-early\/grid\/2\.png/);
  const portrait = page.locator(".race-portrait");
  await expect(portrait).toBeVisible();
  const opaque = await opaquePixels(portrait);
  expect(opaque).toBeGreaterThan(1000);
  expect(opaque).toBeLessThan(160 * 160);
  await waitForPhase(page, "racing");
  await expect(page.locator("[data-lap]")).toHaveText("1");
  await page.evaluate(() => {
    const hud = (window as any).__kartDebug.game.hud;
    hud.setLap(2, 2);
    hud.setBestLap(53760);
    hud.noticeLap(1, 53760, true);
  });
  await expect(page.locator("[data-best-lap]")).toHaveText("0:53:76");
  await expect(page.locator("[data-race-notice] .is-best strong")).toHaveText("0:53:76");
  expect(await backgroundImage(page.locator(".race-notice-line > span"))).toContain("hud-early/best_label.png");
  await expect(page.locator(".race-callout-art")).toHaveAttribute("src", /hud-early\/finallap\.png/);
  await expect(page.locator(".race-callout-art")).toBeVisible();
  expect(lateRequests).toEqual([]);
  await page.keyboard.press("Escape");
  await page.locator('[data-modal-action="quit"]').click();
  await pickEra(page, "late");
  await startRace(page);
  await expect(hud).toHaveAttribute("data-hud-era", "late");
  await expect(portrait).toBeHidden();
  await expect(page.locator("[data-race-notice]")).not.toHaveAttribute("aria-label");
  await expect(page.locator("[data-race-notice]")).toBeEmpty();
  await expect(page.locator("[data-best-lap]")).toHaveText("00:00:00");
  await expect(page.locator("[data-lap] i")).toHaveCSS("background-size", "430px 52px");
  await expect(page.locator('[data-signal="开始"]')).toHaveAttribute("src", "/assets/ui/countdown/start.png");
  await expect(page.locator('[data-signal="2"]')).toHaveAttribute("src", "/assets/ui/countdown/2.png");
  await page.evaluate(() => {
    const hud = (window as any).__kartDebug.game.hud;
    hud.setLap(2, 3);
    hud.noticeLap(1, 53760, true);
  });
  await expect(page.locator(".race-callout-art")).toHaveAttribute("src", hudLateUrl("2lap.png"));
  await expect(page.locator(".race-notice-line strong")).toHaveText("00:53:76");
  expect(await backgroundImage(page.locator(".race-notice-line > span"))).toContain(hudLateUrl("laptime_best.png"));
  const centers = await page.locator(".race-notice-line > *").evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return box.y + box.height / 2;
  }));
  expect(centers[0]).toBeCloseTo(centers[1], 0);
  await page.evaluate(() => (window as any).__kartDebug.game.hud.noticeLap(2, 60560, false));
  await expect(page.locator(".race-notice-line > span")).toHaveText("2");
  await expect(page.locator(".race-notice-line strong")).toHaveText("01:00:56");
  await expect(page.locator(".race-callout-art")).toHaveAttribute("src", "/assets/ui/race/callouts/slices/finallap.png");
});

for (const era of ["early", "late"] as const) {
  test(`${era} lap and split share one exit, leaving the best clock intact`, async ({ browser }) => {
    test.setTimeout(60_000);
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    await openRoom(page);
    await pickEra(page, era);
    await startRace(page);
    await waitForPhase(page, "racing");
    const cue = page.locator("[data-race-callout]");
    const notice = page.locator("[data-race-notice]");
    const best = page.locator("[data-best-lap]");
    for (const lap of [1, 2]) {
      const checks = await page.evaluate(lap => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setLap(lap + 1, 3);
        const time = lap === 1 ? 50630 : 49860;
        hud.setBestLap(time);
        hud.noticeLap(lap, time, true);
        const parent = document.querySelector("[data-race-callout]")!;
        const animations = parent.getAnimations({ subtree: true });
        const art = parent.querySelector<HTMLImageElement>(".race-callout-art")!;
        const line = parent.querySelector(".race-notice-line.is-best")!;
        return {
          readyAtInsertion: art.complete && art.naturalWidth > 0,
          duration: animations.map(animation => animation.effect!.getTiming().duration),
          shared: (animations[0].effect as KeyframeEffect).target === parent,
          gap: line.getBoundingClientRect().top - art.getBoundingClientRect().bottom,
          label: parent.querySelector("[data-race-callout-label]")!.textContent,
          digits: line.querySelector("strong")!.textContent,
        };
      }, lap);
      const clock = (era === "late" ? "0" : "") + (lap === 1 ? "0:50:63" : "0:49:86");
      expect(checks).toMatchObject({
        readyAtInsertion: true,
        duration: [1100], shared: true, label: lap === 1 ? "第二圈" : "最后一圈", digits: clock,
      });
      expect(checks.gap).toBeGreaterThan(0);
      await expect(cue).toBeVisible();
      await expect(notice).toBeVisible();
      await expect(cue).toBeHidden({ timeout: 2200 });
      await expect(notice).toBeHidden();
      await expect(notice).toBeEmpty();
      await expect(best).toHaveText(clock);
      await expect(best).toBeVisible();
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      const hud = (window as any).__kartDebug.game.hud;
      hud.noticeLap(1, 52000, true);
      hud.noticeLap(2, 54450, false);
    });
    await expect(cue).toHaveAttribute("data-kind", "last-lap");
    await expect(cue.locator(".race-notice-line > span")).toHaveText("2");
    await expect(cue.locator("strong")).toHaveText(era === "early" ? "0:54:45" : "00:54:45");
    expect(await cue.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0);
    await expect(cue).toBeHidden({ timeout: 2200 });
    await expect(notice).toBeEmpty();
  });
}

test("default late era preserves the original classic instruments and skips both alternative sheets", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const requested: string[] = [];
  page.on("request", (request) => {
    if (/\/gf3044\/hud-(early|late)\//.test(request.url())) requested.push(new URL(request.url()).pathname);
  });
  await openRoom(page);
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-hud-era", "late");
  expect(await hud.getAttribute("data-texture-state")).toBeNull();
  await expect(hud).toHaveAttribute("data-instrument", "classic");
  expect(requested).toEqual([]);
  expect(await backgroundImage(page.locator(".race-place"), "::before")).toContain(hudLateUrl("big_num.png"));
  expect(await backgroundImage(page.locator(".race-driver"))).toContain(hudLateUrl("rank_self_bg.png"));
  expect(await backgroundImage(page.locator(".race-clock").first())).toContain(hudLateUrl("laptime_time.png"));
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain(hudLateUrl("n2o_solo.png"));
  expect(await backgroundImage(page.locator(".race-tacho-plate"))).toContain(hudLateUrl("tacho.png"));
});

test("changing riders and switching back to early replaces the late V1 instrument", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  await openRoom(page);
  const hud = page.locator(".race-hud");
  const portrait = page.locator(".race-portrait");
  const returnToRoom = async () => {
    await waitForPhase(page, "racing");
    await page.keyboard.press("Escape");
    await page.locator('[data-modal-action="quit"]').click();
  };
  await pickEra(page, "early");
  await startRace(page);
  const firstRider = await portrait.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await returnToRoom();
  await page.locator('[data-screen="room"] [data-menu-action="karts"]').first().click();
  const inventory = page.getByRole("dialog", { name: "我的物品" });
  await inventory.getByRole("searchbox", { name: "搜索车辆" }).fill("shefferV1");
  await inventory.locator("[data-kart-id=shefferV1]").click();
  await inventory.getByRole("button", { name: "角色", exact: true }).click();
  await inventory.getByRole("searchbox", { name: "搜索车手" }).fill("bongyeom");
  await inventory.locator("[data-character-id=bongyeom]").click();
  await inventory.getByRole("button", { name: "确定" }).click();
  await pickEra(page, "late");
  await startRace(page);
  await expect(hud).toHaveAttribute("data-instrument", "v1");
  await expect(portrait).toBeHidden();
  await returnToRoom();
  await pickEra(page, "early");
  await startRace(page);
  await expect(hud).toHaveAttribute("data-hud-era", "early");
  await expect(hud).toHaveAttribute("data-instrument", "retro");
  await expect(page.locator("[data-tacho-needle]")).toBeVisible();
  await expect(page.locator("[data-item-slot]:visible")).toHaveCount(3);
  await expect(portrait).toBeVisible();
  expect(await opaquePixels(portrait)).toBeGreaterThan(1000);
  expect(await portrait.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toBe(firstRider);
});

test("missing early lap art falls back to the complete late HUD and preserves the preference", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await page.route("**/assets/ui/gf3044/hud-early/2lap.png", (route) => route.abort());
  await openRoom(page);
  await pickEra(page, "early");
  await startRace(page);
  const hud = page.locator(".race-hud");
  await expect(hud).toHaveAttribute("data-texture-state", "missing");
  await expect(hud).toHaveAttribute("data-hud-era", "late");
  await expect(hud).toHaveAttribute("data-instrument", "classic");
  await expect(page.locator('[data-signal="开始"]')).toHaveAttribute("src", "/assets/ui/countdown/start.png");
  expect(await page.evaluate(key => localStorage.getItem(key), eraKey)).toBe("early");
  expect(await backgroundImage(page.locator(".race-place"), "::before")).toContain("/assets/ui/gf3044/hud/big_num.png");
  expect(await backgroundImage(page.locator(".race-nitro"))).toContain("/assets/ui/gf3044/hud/n2o_solo.png");
  expect(await backgroundImage(page.locator(".race-clock").first())).toContain("/assets/ui/gf3044/hud/laptime_time.png");
});

test("early and late eras differ in key selectors and screenshots", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const earlyPage = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await openRoom(earlyPage);
  await pickEra(earlyPage, "early");
  await startRace(earlyPage);
  await expect(earlyPage.locator(".race-hud")).toHaveAttribute("data-instrument", "retro");
  const earlyDigit = await earlyPage.locator(".race-place").evaluate((element) => {
    const box = getComputedStyle(element);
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
  expect(lateDigit).toEqual({ width: "43px", height: "52px" });
  expect(earlyDigit).not.toEqual(lateDigit);
  expect(earlyStanding.height).not.toBe(lateStanding.height);
  expect(lateStanding.height).toBe(87);
  expect(lapCellSize).toBe("430px 52px");
});

for (const [era, width, height] of [["late", 844, 390], ["early", 844, 390], ["early", 667, 375]] as const) {
  test(`${era} era stays inside a ${width}×${height} touch viewport`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
    await openRoom(page);
    await pickEra(page, era);
    await startRace(page);
    await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", era);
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
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.bottom).toBeLessThanOrEqual(height);
    }
    if (era === "early") {
      const dial = await page.locator(".race-tacho").boundingBox();
      const pedal = await page.locator(".touch-pedals").boundingBox();
      const map = await page.locator(".race-map-window").boundingBox();
      expect(dial!.y + dial!.height).toBeLessThan(pedal!.y);
      expect(map!.y + map!.height).toBeLessThan(dial!.y);
      const gauge = await page.evaluate(() => {
        const hud = (window as any).__kartDebug.game.hud;
        hud.setGauge(.9, 0);
        const icon = document.querySelector(".race-nitro > span")!;
        const rail = document.querySelector(".race-charge-rail")!.getBoundingClientRect();
        const fill = document.querySelector(".race-nitro-fill")!.getBoundingClientRect();
        return {
          source: getComputedStyle(icon).backgroundImage,
          portion: fill.width / rail.width,
          gap: icon.getBoundingClientRect().left - rail.right,
          visible: icon.getBoundingClientRect().bottom <= innerHeight,
        };
      });
      expect(gauge.source).toContain(hudLateUrl("item6.png"));
      expect(gauge.portion).toBeCloseTo(.9, 2);
      expect(Math.abs(gauge.gap)).toBeLessThan(2);
      expect(gauge.visible).toBe(true);
    }
  });
}
