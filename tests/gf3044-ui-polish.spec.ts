import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

let server: ViteDevServer;
let baseUrl: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await createServer({
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  await server.listen();
  baseUrl = server.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  server?.httpServer?.closeAllConnections();
  await server?.close();
});

async function saveShot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  const dir = process.env.GF3044_UI_POLISH_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), clip });
}

async function expectVerticallyCentered(container: Locator, heading: Locator) {
  const [containerBox, headingBox] = await Promise.all([
    container.evaluate((element) => element.getBoundingClientRect().toJSON()),
    heading.evaluate((element) => element.getBoundingClientRect().toJSON()),
  ]);
  expect(Math.round(containerBox.height)).toBe(41);
  const topGap = headingBox.top - containerBox.top;
  const bottomGap = containerBox.bottom - headingBox.bottom;
  expect(Math.abs(topGap - bottomGap)).toBeLessThanOrEqual(1);
}

for (const viewport of [
  { width: 1024, height: 768, mobile: false },
  { width: 1280, height: 720, mobile: false },
  { width: 390, height: 844, mobile: true },
]) {
  test(`title vertical centering and custom toolbar chrome at ${viewport.width}×${viewport.height}`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.mobile,
      isMobile: viewport.mobile,
    });
    try {
      await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-screen="home"]')).toBeVisible();
      await expect(page.locator("select")).toHaveCount(0);
      if (viewport.width === 1024) {
        expect(await page.locator('[data-menu-action="room"]').boundingBox()).toMatchObject({
          x: 157, y: 204, width: 335, height: 78,
        });
      }
      await saveShot(page, `home-${viewport.width}x${viewport.height}`);

      const roomEntry = page.locator('[data-menu-action="room"]');
      if (viewport.mobile) await roomEntry.tap();
      else await roomEntry.click();

      const header = page.locator('[data-screen="room"] .trial-header');
      const roomTitle = header.locator("h1");
      await expect(roomTitle).toHaveText("练习计时赛");
      await expectVerticallyCentered(header, roomTitle);
      await expect(page.locator("select")).toHaveCount(0);

      const overflow = await page.locator(".trial-menu").evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
      expect(overflow.scrollWidth).toBe(overflow.clientWidth);
      await saveShot(page, `room-${viewport.width}x${viewport.height}`);

      // Open speed combobox to inspect expanded dropdown styling and viewport fit
      const speedTrigger = page.getByRole("combobox", { name: "速度频道" });
      if (viewport.mobile) await speedTrigger.tap();
      else await speedTrigger.click();
      const speedList = page.getByRole("listbox", { name: "速度频道" });
      await expect(speedList).toBeVisible();
      const listBox = (await speedList.boundingBox())!;
      expect(listBox.x).toBeGreaterThanOrEqual(0);
      expect(listBox.x + listBox.width).toBeLessThanOrEqual(viewport.width);
      expect(listBox.y + listBox.height).toBeLessThanOrEqual(viewport.height);
      await saveShot(page, `room-combobox-open-${viewport.width}x${viewport.height}`);
      await page.keyboard.press("Escape");
      await expect(speedList).toBeHidden();

      // Open equipment picker and verify 41px header vertical centering & custom filter comboboxes
      const kartsBtn = page.locator('[data-menu-action="karts"]');
      if (viewport.mobile) await kartsBtn.tap();
      else await kartsBtn.click();
      const equipDialog = page.getByRole("dialog", { name: "我的物品" });
      await expect(equipDialog).toBeVisible();
      await expect(equipDialog.locator("select")).toHaveCount(0);
      await expectVerticallyCentered(
        equipDialog.locator(".trial-picker-header"),
        equipDialog.locator(".trial-picker-header h2"),
      );
      await saveShot(page, `equipment-${viewport.width}x${viewport.height}`);
    } finally {
      await page.close();
    }
  });
}

test("GF3044 comboboxes, mute/fullscreen tools, and equipment filters work via keyboard and pointer", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.locator('[data-menu-action="room"]').click();

    const speed = page.getByRole("combobox", { name: "速度频道" });
    await expect(speed).toHaveAttribute("aria-haspopup", "listbox");
    await expect(speed).toHaveAttribute("aria-expanded", "false");
    const listId = await speed.getAttribute("aria-controls");
    expect(listId).toBeTruthy();
    const listbox = page.locator(`#${listId}`);
    await expect(listbox).toBeHidden();

    // Caret texture states: opening while hovering must show the active arrow
    // even with the pointer still over the trigger; closing restores the hover
    // texture and leaving the trigger restores normal.
    await expect(page.locator("#menu-root")).toHaveClass(/has-gf-polish-assets/);
    const speedCaret = speed.locator(".gf-combobox-caret");
    await speed.hover();
    await expect(speedCaret).toHaveCSS("background-image", /combo-inner-dropdown-hover/);
    await speed.click();
    await expect(speed).toHaveAttribute("aria-expanded", "true");
    await expect(speedCaret).toHaveCSS("background-image", /combo-inner-dropdown-active/);
    await page.keyboard.press("Escape");
    await expect(speed).toHaveAttribute("aria-expanded", "false");
    await expect(speedCaret).toHaveCSS("background-image", /combo-inner-dropdown-hover/);
    await page.mouse.move(5, 5);
    await expect(speedCaret).toHaveCSS("background-image", /combo-inner-dropdown-normal/);

    // Listen for bubbling change event on root
    await page.evaluate(() => {
      (window as any).__speedChanges = [];
      document.addEventListener("change", (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.matches("[data-speed-channel]")) {
          (window as any).__speedChanges.push(target.getAttribute("data-value"));
        }
      });
    });

    // Keyboard open, ArrowDown, End, Home, Enter selection, focus restoration
    await speed.focus();
    await page.keyboard.press("ArrowDown");
    await expect(speed).toHaveAttribute("aria-expanded", "true");
    await expect(listbox).toBeVisible();
    const initialActive = await speed.getAttribute("aria-activedescendant");
    expect(initialActive).toBeTruthy();
    await expect(page.locator(`#${initialActive}`)).toHaveAttribute("data-option-value", "cn-s7");

    await page.keyboard.press("End");
    const endActive = await speed.getAttribute("aria-activedescendant");
    await expect(page.locator(`#${endActive}`)).toHaveAttribute("data-option-value", "kr-retro-l3");

    await page.keyboard.press("Home");
    const homeActive = await speed.getAttribute("aria-activedescendant");
    await expect(page.locator(`#${homeActive}`)).toHaveAttribute("data-option-value", "cn-s7");

    await page.keyboard.press("ArrowDown");
    const secondActive = await speed.getAttribute("aria-activedescendant");
    await expect(page.locator(`#${secondActive}`)).toHaveAttribute("data-option-value", "cn-s4");

    await page.keyboard.press("Enter");
    await expect(listbox).toBeHidden();
    await expect(speed).toHaveAttribute("aria-expanded", "false");
    await expect(speed).toHaveAttribute("data-value", "cn-s4");
    await expect(speed).toContainText("无限");
    await expect(speed).toBeFocused();
    expect(await page.evaluate(() => (window as any).__speedChanges)).toEqual(["cn-s4"]);

    // Escape closes open listbox and restores focus WITHOUT leaving room
    await page.keyboard.press("Space");
    await expect(listbox).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(listbox).toBeHidden();
    await expect(page.locator('[data-screen="room"]')).toBeVisible();
    await expect(speed).toBeFocused();

    // Outside click closes open listbox
    await speed.click();
    await expect(listbox).toBeVisible();
    await page.locator(".trial-stage").click({ position: { x: 40, y: 40 } });
    await expect(listbox).toBeHidden();

    // Click option commits kr-retro-l3
    await speed.click();
    await expect(listbox.getByRole("separator", { name: "复古设置" })).toBeVisible();
    await listbox.locator('[data-option-value="kr-retro-l3"]').click();
    await expect(speed).toHaveAttribute("data-value", "kr-retro-l3");
    await expect(speed).toContainText("韩服复古 L3");
    await expect(speed).toBeFocused();

    // Mute button toggles icon, aria-pressed, data-state, and label
    const mute = page.locator('[data-menu-action="mute"]');
    await expect(mute).toHaveAttribute("aria-pressed", "false");
    await expect(mute).toHaveAttribute("data-state", "unmuted");
    const iconBefore = await mute.locator("svg").innerHTML();
    await mute.click();
    await expect(mute).toHaveAttribute("aria-pressed", "true");
    await expect(mute).toHaveAttribute("data-state", "muted");
    await expect(mute).toHaveAccessibleName("开启声音");
    expect(await mute.locator("svg").innerHTML()).not.toBe(iconBefore);
    await mute.click();
    await expect(mute).toHaveAttribute("aria-pressed", "false");

    // Fullscreen button is clickable and reflects fullscreen state changes
    const fullscreen = page.locator('[data-menu-action="fullscreen"]');
    await expect(fullscreen).toHaveAccessibleName("全屏");
    await expect(fullscreen).toHaveAttribute("aria-pressed", "false");
    await expect(fullscreen).toHaveAttribute("data-state", "windowed");
    const fsIconBefore = await fullscreen.locator("svg").innerHTML();
    await page.evaluate(() => {
      let fakeFull: Element | null = null;
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        get: () => fakeFull,
      });
      document.documentElement.requestFullscreen = async () => {
        fakeFull = document.documentElement;
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      document.exitFullscreen = async () => {
        fakeFull = null;
        document.dispatchEvent(new Event("fullscreenchange"));
      };
    });
    await fullscreen.click();
    await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
    await expect(fullscreen).toHaveAttribute("data-state", "fullscreen");
    await expect(fullscreen).toHaveAccessibleName("退出全屏");
    expect(await fullscreen.locator("svg").innerHTML()).not.toBe(fsIconBefore);
    await fullscreen.click();
    await expect(fullscreen).toHaveAttribute("aria-pressed", "false");

    // Equipment picker grade & type custom comboboxes + custom-framed searchbox
    await page.locator('[data-menu-action="karts"]').click();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("select")).toHaveCount(0);

    const search = dialog.getByRole("searchbox", { name: "搜索车辆" });
    await expect(search).toHaveCSS("appearance", "none");
    await expect(dialog.locator(".gf-search-field input[data-kart-search]")).toHaveCount(1);

    const grade = dialog.getByRole("combobox", { name: "按分级筛选" });
    const type = dialog.getByRole("combobox", { name: "按类型筛选" });
    const totalCount = await dialog.locator("[data-kart-count]").textContent();

    // Escape closes grade listbox WITHOUT closing dialog
    await grade.focus();
    await page.keyboard.press("Space");
    const gradeList = dialog.getByRole("listbox", { name: "按分级筛选" });
    await expect(gradeList).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(gradeList).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(grade).toBeFocused();

    // Filter by grade 6 via click, then by type via keyboard
    await grade.click();
    await gradeList.locator('[data-option-value="6"]').click();
    await expect(grade).toHaveAttribute("data-value", "6");
    const gradeFiltered = await dialog.locator("[data-kart-count]").textContent();
    expect(gradeFiltered).not.toBe(totalCount);

    await type.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(type).not.toHaveAttribute("data-value", "all");
    const typeFiltered = await dialog.locator("[data-kart-count]").textContent();
    expect(typeFiltered).not.toBe(totalCount);

    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("race HUD defaults minimap to outer-right, drops BGP watermark, and renders pause dialog in BitmapUi12Bold", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const bgpRequests: string[] = [];
  page.on("request", (request) => {
    if (/bgp_0[12]\.png/i.test(request.url())) bgpRequests.push(request.url());
  });
  try {
    await page.addInitScript(() => {
      localStorage.setItem("kart-rider-remake.menu-track.v1", "village");
      localStorage.setItem("kart-rider-remake.menu-kart.v1", "cotton6");
    });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.locator('[data-menu-action="room"]').click();
    await page.keyboard.press("F5");

    const map = page.locator("[data-race-map]");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
    await page.keyboard.press("m");
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");

    await page.waitForFunction(() => {
      const state = (window as any).kartGame.snapshot();
      return state.phase === "racing" && state.time > 1.45;
    });
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
    await expect(page.locator("[data-grid-preview]")).toBeHidden();

    // Verify no BGP watermark in classic tachometer plate and digits remain in place
    const tacho = page.locator("[data-tacho]");
    await expect(tacho).toBeVisible();
    const plateBg = await tacho.locator(".race-tacho-plate").evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(plateBg).toContain("tacho.png");
    expect(plateBg).not.toMatch(/bgp_/i);
    expect(bgpRequests).toEqual([]);

    const digitBox = (await page.locator("[data-speed] i").first().boundingBox())!;
    expect([digitBox.x, digitBox.y, digitBox.width, digitBox.height]).toEqual([854, 680, 38, 44]);
    await expect(page.locator("[data-speed-scale] i")).toHaveCount(19);
    const tachoBox = (await tacho.boundingBox())!;
    await saveShot(page, "hud-race-1024x768");
    await saveShot(page, "tacho-zoom-1024x768", {
      x: Math.max(0, Math.floor(tachoBox.x - 16)),
      y: Math.max(0, Math.floor(tachoBox.y - 16)),
      width: Math.min(1024 - Math.max(0, Math.floor(tachoBox.x - 16)), Math.ceil(tachoBox.width + 24)),
      height: Math.min(768 - Math.max(0, Math.floor(tachoBox.y - 16)), Math.ceil(tachoBox.height + 24)),
    });

    // Cycle M three times back to outer-right
    await page.keyboard.press("m");
    await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
    await page.keyboard.press("m");
    await expect(map).toHaveAttribute("data-map-anchor", "inner-left");
    await page.keyboard.press("m");
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");

    // Open pause dialog: M must not move map, bitmap font must be active on title & buttons
    await page.keyboard.press("Escape");
    const pauseDialog = page.getByRole("dialog", { name: "菜单", exact: true });
    await expect(pauseDialog).toBeVisible();
    await page.keyboard.press("m");
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");

    const fontLoaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return document.fonts.check("12px BitmapUi12Bold");
    });
    expect(fontLoaded).toBe(true);

    const pauseTitle = pauseDialog.locator("h2");
    const restartLabel = pauseDialog.locator(".practice-pause-restart span");
    const quitLabel = pauseDialog.locator(".practice-pause-quit span");
    for (const locator of [pauseTitle, restartLabel, quitLabel]) {
      await expect(locator).toHaveCSS("font-family", /BitmapUi12Bold/);
      await expect(locator).not.toHaveCSS("font-family", /SimSun|Songti|(?<!sans-)serif/i);
    }

    const inspect = await page.context().newCDPSession(page);
    await inspect.send("DOM.enable");
    await inspect.send("CSS.enable");
    const paintedFamily = async (selector: string) => {
      const { root } = await inspect.send("DOM.getDocument");
      const { nodeId } = await inspect.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      const { fonts } = await inspect.send("CSS.getPlatformFontsForNode", { nodeId });
      return fonts.map((font) => font.familyName);
    };
    // Confirm real BitmapUi12Bold ("GF3044 CN Small") paints glyphs present in the bundled subset ("新", "开").
    expect(await paintedFamily(".practice-pause-restart span")).toContain("GF3044 CN Small");

    // Verify no SimSun / Songti / serif leak across the entire visible DOM
    const serifLeaks = await page.evaluate(() => {
      const leaks: string[] = [];
      for (const element of document.querySelectorAll<HTMLElement>("*")) {
        const style = getComputedStyle(element);
        if (style.display === "none") continue;
        if (/simsun|songti/i.test(style.fontFamily) || /(^|,)\s*serif\b/i.test(style.fontFamily)) {
          leaks.push(`${element.tagName}.${element.className}: ${style.fontFamily}`);
        }
      }
      return leaks;
    });
    expect(serifLeaks).toEqual([]);

    const pauseBox = (await pauseDialog.boundingBox())!;
    await saveShot(page, "pause-dialog-1024x768", {
      x: Math.max(0, Math.floor(pauseBox.x - 16)),
      y: Math.max(0, Math.floor(pauseBox.y - 16)),
      width: Math.ceil(pauseBox.width + 32),
      height: Math.ceil(pauseBox.height + 32),
    });

    // Restart resets minimap to outer-right even after moving to inner-left
    await pauseDialog.getByRole("button", { name: "继续比赛" }).click();
    await page.keyboard.press("m");
    await expect(map).toHaveAttribute("data-map-anchor", "inner-right");
    await page.keyboard.press("Escape");
    await pauseDialog.getByRole("button", { name: "重新开始" }).click();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
  } finally {
    await page.close();
  }
});

test("narrow 390×844 race keeps default outer-right minimap strictly inside viewport", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await page.addInitScript(() => {
      localStorage.setItem("kart-rider-remake.menu-track.v1", "village");
      localStorage.setItem("kart-rider-remake.menu-kart.v1", "cotton6");
    });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.locator('[data-menu-action="room"]').tap();
    await page.locator('[data-menu-action="start"]').tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");

    const map = page.locator("[data-race-map]");
    await expect(map).toHaveAttribute("data-map-anchor", "outer-right");
    const box = (await map.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    await saveShot(page, "hud-race-390x844");
  } finally {
    await page.close();
  }
});
