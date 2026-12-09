import { existsSync, writeFileSync } from "node:fs";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

let browser: Browser;
let vite: ViteDevServer;
let url: string;

test.beforeAll(async () => {
  vite = await createServer({
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  await vite.listen();
  url = vite.resolvedUrls!.local[0];
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((path) => path && existsSync(path));
  browser = await chromium.launch({ executablePath, args: ["--ignore-gpu-blocklist"] });
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  try {
    await browser?.close();
  } finally {
    await vite?.close();
  }
});

const portraitSlot = ".inventory-card-portrait";
const card = (dialog: Locator, type: "kart" | "character", id: string) =>
  dialog.locator(`[data-${type}-id="${id}"]`);

async function openRoom(page: Page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator('[data-menu-action="room"]').click();
  await expect(page.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
}

async function readPortrait(button: Locator) {
  const slot = button.locator(portraitSlot);
  await expect(slot).toHaveAttribute("data-portrait-state", "ready");
  return slot.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    let hash = 0;
    for (let offset = 0; offset < pixels.length; offset += 4) {
      if (pixels[offset + 3]) painted++;
      for (let channel = 0; channel < 4; channel++) {
        hash = Math.imul(31, hash) + pixels[offset + channel] | 0;
      }
    }
    return { painted, hash };
  });
}

test("F04/F05 render single vehicles and standing riders with independent draft preview", async ({}, info) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openRoom(page);
    const opener = page.locator('[data-menu-action="karts"]');
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    const searchKart = dialog.getByRole("searchbox", { name: "搜索车辆" });
    await expect(dialog.locator("[data-kart-id]")).toHaveCount(9);
    await searchKart.fill("棉花糖 SR");
    const cotton = card(dialog, "kart", "cotton6");
    const cottonPixels = await readPortrait(cotton);
    expect(cottonPixels.painted).toBeGreaterThan(1000);
    await searchKart.press("ArrowDown");
    await expect(cotton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(cotton).toHaveAttribute("aria-pressed", "true");
    await expect(cotton).toBeFocused();
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath("cotton6-desktop.png") });

    await searchKart.fill("shefferV1");
    const sheffer = card(dialog, "kart", "shefferV1");
    const shefferPixels = await readPortrait(sheffer);
    expect(shefferPixels.painted).toBeGreaterThan(1000);
    expect(shefferPixels.hash).not.toBe(cottonPixels.hash);
    await sheffer.click();
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await expect(dialog.locator("[data-current-kart-name]")).toHaveText("刀锋 V1");
    await page.screenshot({ path: info.outputPath("shefferV1-desktop.png") });

    await dialog.getByRole("button", { name: "角色", exact: true }).click();
    const searchRider = dialog.getByRole("searchbox", { name: "搜索车手" });
    const hashes = new Set<number>();
    for (const id of ["dao", "bazzi", "dizni", "bongyeom"]) {
      await searchRider.fill(id);
      const button = card(dialog, "character", id);
      const { painted, hash } = await readPortrait(button);
      expect(painted).toBeGreaterThan(1000);
      hashes.add(hash);
      await page.screenshot({ path: info.outputPath(`${id}-desktop.png`) });
    }
    expect(hashes.size).toBe(4);
    const bongyeom = card(dialog, "character", "bongyeom");
    const standing = await readPortrait(bongyeom);
    await bongyeom.focus();
    await page.keyboard.press("Enter");
    await expect(bongyeom).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await readPortrait(bongyeom)).hash).not.toBe(standing.hash);
    await expect(bongyeom).toBeFocused();
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await expect(dialog.locator("[data-current-character-name]")).toContainText("凤炎");
    await page.screenshot({ path: info.outputPath("bongyeom-equipped-desktop.png") });
    await dialog.getByRole("button", { name: "卡丁车", exact: true }).click();
    await expect(sheffer).toHaveAttribute("aria-pressed", "true");
    expect(await readPortrait(sheffer)).toEqual(shefferPixels);
    await page.keyboard.press("F5");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.locator("[data-current-character-name]")).toHaveText("皮蛋");
    await expect(page.locator("[data-current-kart-name]")).toContainText("C1");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("only requests visible page models and discards a page that finishes after navigation", async ({}, info) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const requestedModels: string[] = [];
  const requestedRiders: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    const id = /^\/assets\/karts\/([^/]+)\/kart\.gltf$/.exec(pathname)?.[1];
    if (id && id !== "cotton1") requestedModels.push(id);
    const rider = /^\/assets\/characters\/([^/]+)\/character\.gltf$/.exec(pathname)?.[1];
    if (rider && rider !== "dao") requestedRiders.push(rider);
  });
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    const canvases = new WeakSet<HTMLCanvasElement>();
    const counts = { created: 0, lost: 0 };
    Object.defineProperty(window, "portraitTestContexts", { value: counts });
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      const context = Reflect.apply(getContext, this, [type, ...args]);
      if (context && (type === "webgl2" || type === "webgl") && !canvases.has(this)) {
        canvases.add(this);
        counts.created++;
        this.addEventListener("webglcontextlost", () => { counts.lost++; });
      }
      return context;
    } as typeof getContext;
  });
  const contexts = () => page.evaluate(() => ({ ...(window as Window & {
    portraitTestContexts: { created: number; lost: number };
  }).portraitTestContexts }));
  try {
    await openRoom(page);
    expect(requestedModels).toEqual([]);
    expect(requestedRiders).toEqual([]);
    const roomContexts = await contexts();
    const opener = page.locator('[data-menu-action="karts"]');
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    const cards = dialog.locator("[data-kart-id]");
    const ids = () => cards.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-kart-id")));
    const first = await ids();
    expect(first).toHaveLength(9);
    await expect(dialog.locator(`${portraitSlot}[data-portrait-state="ready"]`)).toHaveCount(9);
    expect(requestedModels.every((id) => first.includes(id))).toBe(true);
    expect((await contexts()).created).toBe(roomContexts.created + 1);

    let release = () => {};
    let entered = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const intercepted = new Promise<void>((resolve) => { entered = resolve; });
    await page.route("**/assets/karts/*/kart.gltf", async (route) => {
      if (first.includes(new URL(route.request().url()).pathname.split("/")[3])) {
        await route.continue();
        return;
      }
      entered();
      await gate;
      await route.continue();
    });
    await dialog.getByRole("button", { name: "下一页" }).click();
    const second = await ids();
    expect(second).toHaveLength(9);
    expect(second.some((id) => first.includes(id))).toBe(false);
    await intercepted;
    await dialog.getByRole("button", { name: "上一页" }).click();
    expect(await ids()).toEqual(first);
    release();
    await expect(dialog.locator(`${portraitSlot}[data-portrait-state="ready"]`)).toHaveCount(9);
    expect(requestedModels.every((id) => first.includes(id) || second.includes(id))).toBe(true);
    expect(new Set(requestedModels.filter((id) => second.includes(id))).size).toBeLessThanOrEqual(2);

    await dialog.getByRole("button", { name: "关闭" }).click();
    await expect(page.locator(portraitSlot)).toHaveCount(0);
    await expect.poll(async () => (await contexts()).lost).toBe(roomContexts.lost + 1);
    const beforeReopen = requestedModels.length;
    await expect(opener).toBeFocused();
    await opener.click();
    expect(await ids()).toEqual(first);
    await expect(dialog.locator(`${portraitSlot}[data-portrait-state="ready"]`)).toHaveCount(9);
    expect(requestedModels.slice(beforeReopen).every((id) => first.includes(id))).toBe(true);
    expect((await contexts()).created).toBe(roomContexts.created + 2);
    expect(requestedRiders).toEqual([]);
    await dialog.getByRole("button", { name: "角色", exact: true }).click();
    const riderPage = await dialog.locator("[data-character-id]").evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("data-character-id")));
    await expect(dialog.locator(`${portraitSlot}[data-portrait-state="ready"]`)).toHaveCount(9);
    expect(riderPage).toHaveLength(9);
    expect(requestedRiders.every((id) => riderPage.includes(id))).toBe(true);
    expect((await contexts()).created).toBe(roomContexts.created + 2);
    await page.screenshot({ path: info.outputPath("rider-page-desktop.png") });
    writeFileSync(info.outputPath("foreground-asset-requests.json"), JSON.stringify({
      first, second, riderPage, requestedModels, requestedRiders, roomContexts, inventoryContexts: await contexts(),
    }, null, 2));
  } finally {
    await page.close();
  }
});

test("390px touch selection, filters and cancellation survive a portrait resource failure", async ({}, info) => {
  test.setTimeout(45_000);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
  });
  try {
    await openRoom(page);
    const opener = page.locator('[data-menu-action="karts"]');
    await opener.tap();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    const grid = dialog.locator(".trial-inventory-grid");
    await expect(grid).toHaveCSS("grid-template-columns", /^\S+ \S+ \S+$/);
    await expect(dialog.getByRole("button", { name: "确定" })).toBeInViewport();
    await page.route("**/assets/characters/inventory/*.glb", (route) => route.abort());
    const karts = dialog.getByRole("searchbox", { name: "搜索车辆" });
    await karts.fill("cotton6");
    await dialog.getByRole("combobox", { name: "按分级筛选" }).selectOption("6");
    const cotton = card(dialog, "kart", "cotton6");
    expect((await readPortrait(cotton)).painted).toBeGreaterThan(1000);
    await cotton.tap();
    await expect(cotton).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath("cotton6-touch-390.png") });
    await dialog.getByRole("button", { name: "角色", exact: true }).tap();
    await dialog.getByRole("searchbox", { name: "搜索车手" }).fill("bongyeom");
    const bongyeom = card(dialog, "character", "bongyeom");
    await expect(bongyeom.locator(portraitSlot)).toHaveAttribute("data-portrait-state", "unavailable");
    await expect(bongyeom).toContainText("凤炎");
    await bongyeom.tap();
    await expect(bongyeom).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await dialog.getByRole("button", { name: "取消" }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.locator("[data-current-character-name]")).toHaveText("皮蛋");
  } finally {
    await page.close();
  }
});
