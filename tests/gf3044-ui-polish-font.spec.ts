import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { CDPSession, Page } from "playwright";
import { expect, test } from "playwright/test";

// Production-build acceptance for the pause-window bitmap font fix.
// Serves dist/ as built by `npm run build` and, through the Chromium CDP
// CSS.getPlatformFontsForNode query, asserts that every 12 px text node in
// the pause dialog, the room record card and the race HUD paints only the
// bundled GF3044 face, with no PingFang/宋体/system font fallback.

const dist = resolve("dist");
const shotDir = process.env.GF3044_PAUSE_FONT_SHOT_DIR ?? "/tmp/gf3044-ui-polish-font-shots";
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
  ".ogg": "audio/ogg",
};

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path): path is string => !!path && existsSync(path));

let server: Server;
let baseUrl: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  if (!existsSync(join(dist, "index.html"))) {
    throw new Error("dist/index.html missing; run `npm run build` before this spec");
  }
  server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    const file = join(dist, pathname === "/" ? "/index.html" : pathname);
    try {
      if ((await stat(file)).isFile()) {
        response.writeHead(200, { "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream" });
        response.end(await readFile(file));
        return;
      }
    } catch {
      // fall through to 404
    }
    response.writeHead(404, { "Content-Type": "text/plain" });
    response.end("missing");
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("static server failed to listen");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
});

async function openRoom(page: Page, touch: boolean) {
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
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-font", "");
  await expect(page.locator("html")).toHaveAttribute("data-bitmap-ui-bold-font", "");
  await expect(page.locator('.trial-records [data-room-record="time"]')).toHaveText("01′46″41");
}

async function paintedFamilies(inspect: CDPSession, selector: string) {
  const { root } = await inspect.send("DOM.getDocument");
  const { nodeId } = await inspect.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await inspect.send("CSS.getPlatformFontsForNode", { nodeId });
  return fonts.map((font: { familyName: string }) => font.familyName);
}

async function expectBitmapPainted(page: Page, inspect: CDPSession, selector: string, label: string) {
  const states = await page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        text: (element.textContent ?? "").trim(),
        painted: rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden",
      };
    }));
  const { root } = await inspect.send("DOM.getDocument");
  const { nodeIds } = await inspect.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector });
  expect(nodeIds.length).toBe(states.length);
  for (let index = 0; index < nodeIds.length; index++) {
    if (!states[index].text || !states[index].painted) continue;
    const { fonts } = await inspect.send("CSS.getPlatformFontsForNode", { nodeId: nodeIds[index] });
    const families = fonts.map((font: { familyName: string }) => font.familyName);
    const context = `${label} #${index} (${states[index].text})`;
    expect(families, context).toContain("GF3044 CN Small");
    expect(families.some((family) => /pingfang|songti|simsun|heiti|serif/i.test(family)), context).toBe(false);
  }
}

async function saveShot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: join(shotDir, `${name}.png`), clip });
}

for (const viewport of [
  { width: 1024, height: 768, touch: false },
  { width: 844, height: 390, touch: true },
]) {
  test(`pause dialog, room card and late HUD paint GF3044 bitmap fonts at ${viewport.width}×${viewport.height}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.touch,
      hasTouch: viewport.touch,
    });
    const inspect = await page.context().newCDPSession(page);
    try {
      await inspect.send("DOM.enable");
      await inspect.send("CSS.enable");
      await openRoom(page, viewport.touch);

      // Room record card and settings: every painted label/value must come
      // from the bundled face alone.
      await expect(page.locator(".practice-record-values h2")).toHaveText("目前记录");
      expect(await paintedFamilies(inspect, ".practice-record-values h2")).toEqual(["GF3044 CN Small"]);
      for (const selector of [
        ".practice-record-values dt",
        ".practice-record-values dd",
        ".practice-setting span, .practice-setting strong, .practice-setting button",
        ".practice-hud-era > span",
        '[data-room-hud-era="early"]',
        '[data-room-hud-era="late"]',
      ]) {
        await expectBitmapPainted(page, inspect, selector, `room ${selector}`);
      }
      await expect(page.locator(".project-intro h2")).toHaveText("项目简介");
      const introTitleFonts = await paintedFamilies(inspect, ".project-intro h2");
      expect(introTitleFonts).toEqual(["GF3044 CN Small"]);
      expect(await paintedFamilies(inspect, ".project-intro li")).toContain("GF3044 CN Small");
      await saveShot(page, `room-card-${viewport.width}x${viewport.height}`);

      // Start the race, then check the 12 px HUD text nodes.
      await page.locator('[data-room-hud-era="late"]').click();
      if (viewport.touch) await page.locator('[data-menu-action="start"]').tap();
      else await page.keyboard.press("F5");
      await page.waitForFunction(() => {
        const state = (window as any).kartGame?.snapshot();
        return state?.phase === "racing" && state.time > 1.45;
      });
      await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
      await expect(page.locator(".race-driver > span")).toHaveText("车手");
      await expect(page.locator("[data-hit-count]")).toHaveText("0 次");
      for (const selector of [
        ".race-driver > span",
        "[data-hit-count]",
        "[data-boost-count]",
        ".race-item-tip:not([hidden]) span, .race-item-tip:not([hidden]) small",
      ]) {
        await expectBitmapPainted(page, inspect, selector, `HUD ${selector}`);
      }
      expect(await paintedFamilies(inspect, ".race-driver > span")).toEqual(["GF3044 CN Small"]);
      expect(await paintedFamilies(inspect, "[data-hit-count]")).toEqual(["GF3044 CN Small"]);
      await saveShot(page, `race-hud-${viewport.width}x${viewport.height}`);

      // Open the pause dialog: the title and both labels must paint entirely
      // from the bitmap face; a single PingFang/Songti fallback fails the test.
      if (viewport.touch) await page.locator('[data-hud-action="pause"]').tap();
      else await page.keyboard.press("Escape");
      const pause = page.getByRole("dialog", { name: "菜单", exact: true });
      await expect(pause).toBeVisible();
      await expect(pause.locator("h2")).toHaveCSS("font-family", /BitmapUi12Bold/);
      await expect(pause.locator(".practice-pause-restart span")).toHaveCSS("font-family", /BitmapUi12Bold/);
      await expect(pause.locator(".practice-pause-quit span")).toHaveCSS("font-family", /BitmapUi12Bold/);
      await page.evaluate(() => document.fonts.ready);
      expect(await paintedFamilies(inspect, ".practice-pause h2")).toEqual(["GF3044 CN Small"]);
      expect(await paintedFamilies(inspect, ".practice-pause-restart span")).toEqual(["GF3044 CN Small"]);
      expect(await paintedFamilies(inspect, ".practice-pause-quit span")).toEqual(["GF3044 CN Small"]);
      for (const selector of [".practice-pause h2", ".practice-pause-button span"]) {
        await expectBitmapPainted(page, inspect, selector, `pause ${selector}`);
      }
      const pauseBox = (await pause.boundingBox())!;
      await saveShot(page, `pause-dialog-${viewport.width}x${viewport.height}`, {
        x: Math.max(0, Math.floor(pauseBox.x - 16)),
        y: Math.max(0, Math.floor(pauseBox.y - 16)),
        width: Math.ceil(pauseBox.width + 32),
        height: Math.ceil(pauseBox.height + 32),
      });
    } finally {
      await page.close();
    }
  });
}

for (const viewport of [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
]) {
  test(`room HUD era labels paint GF3044 bitmap fonts at ${viewport.width}×${viewport.height}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({
      viewport,
      isMobile: true,
      hasTouch: true,
    });
    const inspect = await page.context().newCDPSession(page);
    try {
      await inspect.send("DOM.enable");
      await inspect.send("CSS.enable");
      await openRoom(page, true);
      await page.evaluate(() => document.fonts.ready);

      await expect(page.locator(".practice-hud-era > span")).toHaveText("HUD 风格");
      await expect(page.locator('[data-room-hud-era="early"]')).toHaveText("早期");
      await expect(page.locator('[data-room-hud-era="late"]')).toHaveText("后期");

      await page.locator(".practice-hud-era").scrollIntoViewIfNeeded();
      for (const selector of [
        ".practice-hud-era > span",
        '[data-room-hud-era="early"]',
        '[data-room-hud-era="late"]',
      ]) {
        await expect(page.locator(selector)).toBeInViewport();
        expect(await paintedFamilies(inspect, selector)).toEqual(["GF3044 CN Small"]);
      }
      for (const selector of [".practice-setting span", ".practice-setting strong", ".practice-setting button"]) {
        await expectBitmapPainted(page, inspect, selector, `room settings ${selector}`);
      }
      await saveShot(page, `room-hud-era-${viewport.width}x${viewport.height}`);
      expect(await paintedFamilies(inspect, ".practice-engine > span")).toEqual(["GF3044 CN Small"]);
      await page.getByRole("combobox", { name: "物理内核" }).tap();
      const optionText = ".practice-engine .gf-combobox-option-text";
      await expect(page.locator(optionText)).toHaveText(["TS", "WASM", "KartSim"]);
      await expectBitmapPainted(page, inspect, optionText, "physics engine options");
    } finally {
      await page.close();
    }
  });
}
