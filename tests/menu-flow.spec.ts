import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

const trackKey = "kart-rider-remake.menu-track.v1";
const kartKey = "kart-rider-remake.menu-kart.v1";
const characterKey = "kart-rider-remake.menu-character.v1";
const channelKey = "kart-rider-remake.menu-channel.v1";
const recordsKey = "kart-rider-remake.records.v1";
const practiceRecordsKey = "kart-rider-remake.records.v2";
const dao = { id: "dao", name: "dao", displayName: "皮蛋", status: "exported", modelUrl: "/assets/characters/dao/dao.gltf" };
const alternate = { ...dao, id: "test-rider", displayName: "测试车手" };

let vite: ViteDevServer;
let browser: Browser;
let url: string;

test.beforeAll(async () => {
  vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: 0, hmr: false } });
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
  await browser?.close();
  await vite?.close();
});

function action(page: Page, name: string) {
  return page.locator(`[data-menu-action="${name}"]`);
}

async function openRoom(page: Page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await action(page, "room").click();
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function injectCharacters(page: Page) {
  await page.evaluate(({ dao, alternate }) => {
    const { menu } = (window as any).__kartDebug.game;
    menu.setCharacters([dao, alternate, { ...alternate, id: "unavailable", status: "assets_only" }]);
  }, { dao, alternate });
}

test("equipment drafts share a preview and commit together with keyboard focus restored", async () => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await openRoom(page);
    await injectCharacters(page);
    await page.evaluate(() => {
      const { menu } = (window as any).__kartDebug.game;
      const notifications: unknown[] = [];
      (window as any).characterNotifications = notifications;
      menu.actions.onSelectCharacter = (id: string) => {
        notifications.push([id, menu.getSelectedKartId(), menu.getSelectedCharacterId()]);
      };
    });
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    const equipped = page.locator("[data-screen=room]");
    const openInventory = action(page, "karts");
    await openInventory.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("searchbox", { name: "搜索车辆" })).toBeFocused();
    await expect(dialog.locator("[data-kart-count]")).toHaveText("1424 / 1424");
    const rows = dialog.locator("[data-kart-id]");
    await expect(rows).toHaveCount(9);
    await expect(rows.locator("> .inventory-card-portrait[aria-hidden=true] + strong")).toHaveCount(9);
    const portrait = rows.first().locator(".inventory-card-portrait");
    await expect(portrait).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(portrait).toHaveCSS("pointer-events", "none");
    const portraitBox = (await portrait.boundingBox())!;
    expect(portraitBox.width / portraitBox.height).toBeCloseTo(1.36);
    const inventoryLayout = await dialog.evaluate((element) => {
      const preview = element.querySelector("[data-draft-preview]")!.getBoundingClientRect();
      const catalog = element.querySelector(".trial-inventory-catalog")!.getBoundingClientRect();
      const items = Array.from(element.querySelectorAll("[data-kart-id]"), (item) => item.getBoundingClientRect());
      return {
        previewLeft: preview.right < catalog.left,
        columns: new Set(items.map((item) => item.x)).size,
        rows: new Set(items.map((item) => item.y)).size,
      };
    });
    expect(inventoryLayout).toEqual({ previewLeft: true, columns: 3, rows: 3 });
    const first = await rows.first().getAttribute("data-kart-id");
    await dialog.getByRole("button", { name: "下一页" }).click();
    await expect(rows.first()).not.toHaveAttribute("data-kart-id", first!);
    await dialog.getByRole("button", { name: "上一页" }).click();
    await expect(rows.first()).toHaveAttribute("data-kart-id", first!);
    const search = dialog.getByRole("searchbox", { name: "搜索车辆" });
    await search.fill("unavailable-vehicle-id");
    await expect(dialog.getByRole("button", { name: "确定" })).toBeDisabled();
    await search.fill("cotton6");
    await search.press("ArrowDown");
    await expect(dialog.locator("[data-kart-id=cotton6]")).toBeFocused();
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "角色", exact: true }).click();
    await expect(dialog.locator("[data-character-id=unavailable]")).toHaveCount(0);
    await expect(dialog.locator("[data-character-id=test-rider] > .inventory-card-portrait[aria-hidden=true] + strong")).toBeVisible();
    await dialog.locator("[data-character-id=test-rider]").click();
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await expect(dialog.locator("[data-current-kart-name]")).toContainText("棉花糖SR");
    await expect(dialog.locator("[data-current-character-name]")).toHaveText("测试车手");
    expect(await page.evaluate(({ kartKey, characterKey }) => [
      localStorage.getItem(kartKey), localStorage.getItem(characterKey), (window as any).characterNotifications,
    ], { kartKey, characterKey })).toEqual([null, null, []]);
    await page.keyboard.press("F5");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(openInventory).toBeFocused();
    await expect(equipped.locator("[data-current-kart-name]")).toContainText("C1");
    await expect(equipped.locator("[data-current-character-name]")).toHaveText("皮蛋");

    await openInventory.click();
    await search.fill("棉花糖 SR");
    await dialog.locator("[data-kart-id=cotton6]").click();
    await dialog.getByRole("button", { name: "角色", exact: true }).click();
    await dialog.locator("[data-character-id=test-rider]").click();
    await dialog.getByRole("button", { name: "确定" }).press("Enter");
    await expect(openInventory).toBeFocused();
    await expect(equipped.locator("[data-current-character-name]")).toHaveText("测试车手");
    expect(await page.evaluate(({ kartKey, characterKey }) => [
      localStorage.getItem(kartKey), localStorage.getItem(characterKey), (window as any).characterNotifications,
    ], { kartKey, characterKey })).toEqual(["cotton6", "test-rider", [["test-rider", "cotton6", "test-rider"]]]);
    await page.reload();
    await action(page, "room").click();
    await injectCharacters(page);
    await expect(equipped.locator("[data-current-kart-name]")).toContainText("棉花糖SR");
    await expect(equipped.locator("[data-current-character-name]")).toHaveText("测试车手");
  } finally {
    await page.close();
  }
});

test("track paging, speed, F5, real race restart and return keep the room selection", async () => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openRoom(page);
    const trackPicker = page.getByRole("dialog", { name: "选择赛道" });
    await action(page, "tracks").click();
    const themes = trackPicker.getByRole("navigation", { name: "赛道主题" });
    await themes.getByRole("button", { name: "全部赛道", exact: true }).click();
    await expect(trackPicker.locator("[data-track-count]")).toHaveText("184 / 184");
    const grid = trackPicker.locator("[data-picker-results]");
    const firstGroup = grid.locator(".trial-track-page").first().locator("[data-track-id]");
    await expect(firstGroup).toHaveCount(10);
    await expect(firstGroup.last()).toBeInViewport({ ratio: 1 });
    const trackLayout = await firstGroup.evaluateAll((items) => {
      const rects = items.map((item) => item.getBoundingClientRect());
      return {
        columns: new Set(rects.map((rect) => rect.x)).size,
        rows: new Set(rects.map((rect) => rect.y)).size,
      };
    });
    expect(trackLayout).toEqual({ columns: 5, rows: 2 });
    await trackPicker.getByRole("button", { name: "下一页" }).click();
    await expect(trackPicker.locator("[data-page-label]")).toHaveText("2 / 19");
    await expect(firstGroup.first()).not.toBeInViewport();
    await grid.hover();
    await page.mouse.wheel(0, -500);
    await expect(trackPicker.locator("[data-page-label]")).toHaveText("1 / 19");
    await expect(firstGroup.first()).toBeInViewport({ ratio: 1 });
    await themes.getByRole("button", { name: "森林", exact: true }).click();
    const search = trackPicker.getByRole("searchbox");
    await search.fill("VILLAGE_I04");
    const canal = trackPicker.locator("[data-track-id=village_I04]");
    await expect(canal).toBeVisible();
    await expect(trackPicker.getByRole("button", { name: "确认" })).toBeDisabled();
    await canal.click();
    await trackPicker.getByRole("button", { name: "取消" }).click();
    await expect(action(page, "tracks")).toBeFocused();
    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇高速公路/);
    await action(page, "tracks").click();
    await search.fill("城镇 运河");
    await canal.click();
    await trackPicker.getByRole("button", { name: "确认" }).click();
    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇 运河/);

    await action(page, "karts").click();
    const inventory = page.getByRole("dialog", { name: "我的物品" });
    await inventory.getByRole("searchbox", { name: "搜索车辆" }).fill("cotton6");
    await inventory.locator("[data-kart-id=cotton6]").click();
    await inventory.getByRole("button", { name: "确定" }).click();
    const speed = page.getByLabel("速度频道");
    await speed.selectOption("cn-s4");
    await expect(speed).toBeFocused();
    await expect(speed.locator('optgroup[label="复古设置"] option')).toHaveAttribute("value", "kr-retro-l3");

    // Game owns loading, running, pause and restart. The test only reads its state.
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    expect(await page.evaluate(() => (window as any).kartGame.snapshot())).toMatchObject({
      track: "village_I04", kart: "cotton6", speedChannel: "cn-s4",
    });
    await page.keyboard.down("ArrowUp");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 5);
    await page.keyboard.up("ArrowUp");
    await page.keyboard.press("Escape");
    const pause = page.locator("[data-pause-overlay]");
    await pause.locator('[data-modal-action="restart"]').click();
    await page.waitForFunction(() => ["countdown", "racing"].includes((window as any).kartGame.snapshot().phase));
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await page.keyboard.press("Escape");
    await pause.locator('[data-modal-action="quit"]').click();
    await expect(page.locator("[data-screen=room] :focus")).toHaveCount(1);
    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇 运河/);
    await expect(speed).toHaveValue("cn-s4");
    await expect(page.locator("[data-current-kart-name]")).toContainText("棉花糖SR");
    await page.keyboard.press("Escape");
    await expect(action(page, "room")).toBeFocused();
    expect(await page.evaluate(({ trackKey, channelKey }) => [localStorage.getItem(trackKey), localStorage.getItem(channelKey)],
      { trackKey, channelKey })).toEqual(["village_I04", "cn-s4"]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("narrow menu renders saved best-run counters and isolates records by speed", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await page.addInitScript(({ trackKey, recordsKey, practiceRecordsKey }) => {
      localStorage.setItem(trackKey, "village_I04");
      const records = {
        village_I04: {
          bestTime: 106_410,
          bestLap: 31_020,
          runs: 3,
          bestRun: { laps: 3, kartId: "shefferV1", collisionCount: 0, nitroCount: 0 },
        },
        "cn-s4/village_I04": { bestTime: 128_340, bestLap: 40_000, runs: 1 },
        "kr-retro-l3/village_I04": { bestTime: 134_560, bestLap: 43_000, runs: 1 },
      };
      localStorage.setItem(recordsKey, JSON.stringify(records));
      localStorage.setItem(practiceRecordsKey, JSON.stringify(
        Object.fromEntries(Object.entries(records).map(([key, record]) => [`3/${key}`, record])),
      ));
    }, { trackKey, recordsKey, practiceRecordsKey });
    await openRoom(page);
    const record = page.locator(".trial-records");
    await expect(record.getByText("01′46″41")).toBeVisible();
    await expect(record.getByText("刀锋 V1")).toBeVisible();
    await expect(record.getByText("0", { exact: true })).toHaveCount(2);
    await expect(record.getByText("00′31″02")).toHaveCount(0);
    await page.getByLabel("速度频道").selectOption("cn-s4");
    await expect(record.getByText("02′08″34")).toBeVisible();
    await expect(record.getByText("—", { exact: true })).toHaveCount(3);
    await page.getByLabel("速度频道").selectOption("kr-retro-l3");
    await expect(record.getByText("02′14″56")).toBeVisible();
    await expect(record.getByText("韩服复古 L3 · 个人赛")).toBeVisible();
    await page.getByLabel("速度频道").selectOption("cn-s7");
    await expect(record.getByText("01′46″41")).toBeVisible();

    for (const name of ["start", "tracks", "karts"]) {
      await expect(action(page, name)).toBeInViewport({ ratio: 1 });
    }
    await action(page, "tracks").tap();
    const trackPicker = page.getByRole("dialog", { name: "选择赛道" });
    await expect(trackPicker.getByRole("button", { name: "确认" })).toBeInViewport();
    await trackPicker.getByRole("searchbox").fill("城镇 运河");
    await trackPicker.locator("[data-track-id=village_I04]").tap();
    await trackPicker.getByRole("button", { name: "确认" }).tap();
    await expect(action(page, "tracks")).toBeFocused();

    await action(page, "karts").tap();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    await expect(dialog.getByRole("button", { name: "确定" })).toBeInViewport();
    await dialog.getByRole("searchbox", { name: "搜索车辆" }).fill("cotton6");
    const kart = dialog.locator("[data-kart-id=cotton6]");
    const card = (await kart.boundingBox())!;
    const portrait = (await kart.locator(".inventory-card-portrait").boundingBox())!;
    expect(portrait.width / portrait.height).toBeCloseTo(1.36);
    await kart.tap({ position: {
      x: portrait.x - card.x + portrait.width / 2,
      y: portrait.y - card.y + portrait.height / 2,
    } });
    await expect(kart).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "取消" }).tap();
    await expect(action(page, "karts")).toBeFocused();
    const frame = await page.locator(".trial-menu").evaluate((element) => ({ scroll: element.scrollWidth, width: element.clientWidth }));
    expect(frame.scroll).toBe(frame.width);
  } finally {
    await page.close();
  }
});

test("practice uses the native CN controls and the selected track's offline objectives", async () => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await page.goto(url);
    const entry = action(page, "room");
    await expect(entry).toHaveCSS("background-image", /practice\/entry-1\.png/);
    expect(await entry.boundingBox()).toMatchObject({ x: 157, y: 204, width: 335, height: 78 });
    await entry.hover();
    await expect(entry).toHaveCSS("background-image", /practice\/entry-2\.png/);
    await page.mouse.down();
    await expect(entry).toHaveCSS("background-image", /practice\/entry-3\.png/);
    await page.mouse.up();
    const room = page.locator(".trial-room");
    await expect(room).toBeVisible();
    expect(await room.locator(".trial-stage").boundingBox()).toEqual({ x: 42, y: 126, width: 940, height: 349 });
    expect(await action(page, "start").boundingBox()).toEqual({ x: 787, y: 480, width: 196, height: 64 });
    await expect(room.locator(".practice-objectives li")).toHaveCount(3);
    await expect(room.getByText("【安全】撞击次数50次以内")).toBeVisible();
    await action(page, "tracks").click();
    const dialog = page.getByRole("dialog", { name: "选择赛道" });
    await expect(dialog).toHaveCSS("background-image", /tracks\/panel\.png/);
    await dialog.getByRole("searchbox").fill("village_I04");
    await dialog.locator("[data-track-id=village_I04]").click();
    await dialog.getByRole("button", { name: "确认" }).click();
    await expect(room.getByText("【安全】撞击次数40次以内")).toBeVisible();
    await expect(room.locator(".mission-count")).toHaveText(["0 / 1", "0 / 5", "0 / 3"]);
    await room.getByRole("button", { name: "无限", exact: true }).click();
    await expect(page.getByLabel("速度频道")).toHaveValue("cn-s4");
  } finally {
    await page.close();
  }
});
