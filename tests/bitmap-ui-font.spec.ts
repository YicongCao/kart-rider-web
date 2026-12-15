import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const fixture = resolve("tests/fixtures/ui-bitmap-sample.woff2");
const fontFiles = ["ui-bitmap-12.woff2", "ui-bitmap-12-bold.woff2"];
const driver = ".race-driver > span";
const record = '.trial-records [data-room-record="time"]';
const bundledFonts = "**/assets/ui/gf3044/fonts/*.woff2";
const recordCount = ".trial-records dl > div:nth-child(4) dd";
const hitCount = "[data-hit-count]";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

let server: ViteDevServer;
let url: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await startIsolatedViteServer("bitmap-ui-font", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = server.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  server?.httpServer?.closeAllConnections();
  await server?.close();
});

async function openRoom(page: Page, touch = false) {
  await page.addInitScript(() => {
    localStorage.setItem("kart-rider-remake.menu-track.v1", "village_I04");
    localStorage.setItem("kart-rider-remake.menu-kart.v1", "cotton6");
    localStorage.setItem("kart-rider-remake.records.v2", JSON.stringify({
      "3/village_I04": {
        bestTime: 106410, bestLap: 40520, runs: 3,
        bestRun: { laps: 3, kartId: "cotton6", collisionCount: 4, nitroCount: 2 },
      },
    }));
  });
  await page.goto(url);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.locator(record).first()).toHaveText("01′46″41");
}

// loaded: local override serves the font. bundled: only the repository copy
// exists. bad-file: both sources answer HTML. absent: neither source exists.
async function configureFont(page: Page, state: "loaded" | "bundled" | "bad-file" | "absent") {
  await page.route("**/local-assets/race-assets.json", (route) => route.fulfill({
    json: state === "loaded" || state === "bad-file" ? fontFiles : [],
  }));
  await page.route("**/local-assets/*.woff2", (route) => state === "loaded"
    ? route.fulfill({ path: fixture, contentType: "font/woff2" })
    : route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" }));
  await page.route(bundledFonts, (route) => {
    if (state === "bundled") return route.fulfill({ path: fixture, contentType: "font/woff2" });
    if (state === "bad-file") return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" });
    return route.fulfill({ status: 404, contentType: "text/plain", body: "missing" });
  });
}

async function saveShot(page: Page, name: string) {
  const output = process.env.UI_BITMAP_SCREENSHOT_DIR;
  if (!output) return;
  mkdirSync(output, { recursive: true });
  await page.screenshot({ path: join(output, `${name}.png`) });
}

for (const viewport of [
  { width: 1024, height: 768, mobile: false },
  { width: 844, height: 390, mobile: true },
]) {
  test(`room and late HUD render the supplied bitmap face at ${viewport.width}×${viewport.height}`, async ({ browser }) => {
    test.setTimeout(90_000);
    const { width, mobile } = viewport;
    const page = await browser.newPage({
      viewport: { width, height: viewport.height },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const inspect = await page.context().newCDPSession(page);
    try {
      await configureFont(page, "loaded");
      await openRoom(page, mobile);
      await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-font", "");
      await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-bold-font", "");
      await inspect.send("DOM.enable");
      await inspect.send("CSS.enable");
      const { root } = await inspect.send("DOM.getDocument");
      const paintedFonts = async (selector: string) => {
        const { nodeId } = await inspect.send("DOM.querySelector", { nodeId: root.nodeId, selector });
        const { fonts } = await inspect.send("CSS.getPlatformFontsForNode", { nodeId });
        return fonts.map((font) => font.familyName);
      };

      await expect(page.locator(record).first()).toHaveCSS("font-family", /BitmapUi12Bold/);
      await expect(page.locator(record).first()).toHaveCSS("font-size", "12px");
      // The sample face has no prime/double-prime glyphs, so the time falls back
      // for those two marks; the digit-only counter must paint entirely from it.
      expect(await paintedFonts(record)).toContain("Bitmap UI");
      await expect(page.locator(recordCount)).toHaveText("4");
      expect(await paintedFonts(recordCount)).toEqual(["Bitmap UI"]);
      await saveShot(page, `room-${width}`);

      await page.locator('[data-room-hud-era="late"]').click();
      if (mobile) await page.locator('[data-menu-action="start"]').tap();
      else await page.keyboard.press("F5");
      await page.waitForFunction(() => {
        const state = (window as any).kartGame?.snapshot();
        return state?.phase === "racing" && state.time > 1.35;
      });
      await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
      await expect(page.locator(driver)).toHaveText("车手");
      expect(await paintedFonts(driver)).toEqual(["Bitmap UI"]);
      await expect(page.locator("[data-hit-count]")).toHaveText("0 次");
      await expect(page.locator("[data-race-stats]")).toHaveCSS("font-family", /BitmapUi12Bold/);
      await expect(page.locator(driver)).toHaveCSS("font-size", mobile ? "10px" : "12px");
      await page.evaluate(() => document.fonts.ready);
      const counterFonts = await paintedFonts(hitCount);
      expect(counterFonts).toContain("Bitmap UI");
      expect(counterFonts.some((family) => family !== "Bitmap UI")).toBe(true);
      await saveShot(page, `race-${width}`);

      if (mobile) {
        const toggle = page.getByRole("button", { name: "移动小地图" });
        await expect(toggle).toBeInViewport();
        await toggle.tap();
        await expect(page.locator("[data-race-map]")).toHaveAttribute("data-map-anchor", "inner-right");
      }
    } finally {
      await page.close();
    }
  });
}

test("missing or invalid font files keep the original HTML text visible", async ({ browser }) => {
  for (const state of ["absent", "bad-file"] as const) {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const fontRequests = new Set<string>();
    page.on("response", (response) => {
      if (response.url().endsWith(".woff2")) fontRequests.add(new URL(response.url()).pathname);
    });
    try {
      await configureFont(page, state);
      await openRoom(page);
      await expect.poll(() => [...fontRequests].sort()).toEqual(
        state === "bad-file"
          ? [
            "/assets/ui/gf3044/fonts/ui-bitmap-12-bold.woff2",
            "/assets/ui/gf3044/fonts/ui-bitmap-12.woff2",
            "/local-assets/ui-bitmap-12-bold.woff2",
            "/local-assets/ui-bitmap-12.woff2",
          ]
          : [
            "/assets/ui/gf3044/fonts/ui-bitmap-12-bold.woff2",
            "/assets/ui/gf3044/fonts/ui-bitmap-12.woff2",
          ],
      );
      await expect(page.locator(record).first()).toBeVisible();
      await expect(page.locator(record).first()).not.toHaveCSS("font-family", /BitmapUi12/);
      await expect(page.locator("html")).not.toHaveAttribute("data-bitmap-ui-font", "");
      await expect(page.locator("html")).not.toHaveAttribute("data-bitmap-ui-bold-font", "");
    } finally {
      await page.close();
    }
  }
});

test("the repository font loads when no local override is installed", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const fontRequests = new Set<string>();
  page.on("response", (response) => {
    if (response.url().endsWith(".woff2")) fontRequests.add(new URL(response.url()).pathname);
  });
  try {
    await configureFont(page, "bundled");
    await openRoom(page);
    await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-font", "");
    await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-bold-font", "");
    await expect(page.locator(record)).toHaveCSS("font-family", /BitmapUi12Bold/);
    expect([...fontRequests].every((path) => path.startsWith("/assets/ui/gf3044/fonts/"))).toBe(true);
  } finally {
    await page.close();
  }
});

test("the published CN bitmap fonts render race labels and records without a local installation", async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await openRoom(page);
    const inspect = await page.context().newCDPSession(page);
    await inspect.send("DOM.enable");
    await inspect.send("CSS.enable");
    const family = async (selector: string) => {
      const { root } = await inspect.send("DOM.getDocument");
      const { nodeId } = await inspect.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      return (await inspect.send("CSS.getPlatformFontsForNode", { nodeId })).fonts.map(font => font.familyName);
    };
    await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-bold-font", "");
    expect(await family(record)).toEqual(["GF3044 CN Small"]);
    await page.locator('[data-room-hud-era="late"]').click();
    await page.keyboard.press("F5");
    await expect(page.locator(hitCount)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
    await page.evaluate(() => document.fonts.ready);
    expect(await family(driver)).toEqual(["GF3044 CN Small"]);
    expect(await family(hitCount)).toEqual(["GF3044 CN Small"]);
    await saveShot(page, "native-small-text");
  } finally {
    await page.close();
  }
});
